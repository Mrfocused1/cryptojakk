// Single connection + state module. React reads it through useApp()/useSel(); components call the exported actions.
import { useSyncExternalStore } from 'react';
import type { Card, HouseRules, MatchOptions, PlayerAction, PlayerView, Suit } from '@shared/engine';
import {
  type Avatar,
  type ClientMessage,
  type ErrorCode,
  type HistoryEntry,
  MAX_BOTS_AI_MODE,
  PROTOCOL_VERSION,
  type RoomSnapshot,
  type ServerMessage,
  normalizeRoomCode,
} from '@shared/protocol';
import { SILENT_ERRORS, friendlyError } from './describe';
import { LocalGame } from '@shared/local';
import { type RoomSave, isCompatibleSave } from '@shared/room';
import { cancelFx, planEvents } from './fx';
import { type Identity, getToken, loadIdentity, randomGuest, saveIdentity } from './identity';
import { navigate } from './router';
import { readStore, removeStore, writeStore } from './storage';
import { playSfx, vibrate } from './sound';
import { record, recordStage } from './profile';
import type { BotLevel } from '@shared/ai';
import { uk7Stage } from '@shared/progress';

/** 'unavailable': the multiplayer server could not be reached at all (never opened a connection this page load). */
export type ConnStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'taken' | 'unavailable';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Flight {
  id: number;
  card: Card | null; // null = card back
  from: Rect;
  to: Rect;
  delay: number;
  dur: number;
  rot: number;
  /** card's angle in the hand fan (deg). When set the flight pivots about its centre starting from this angle. */
  rot0?: number;
}
/** The right hand carrying a played card: rises into the grip, goes with the card, lets go and drops away. */
export interface Reach {
  id: number;
  variant: string;
  from: Rect; // card box where it sat in the fan
  to: Rect; // card box on the discard pile
  rot0: number;
  rot: number;
  /** rise before the card moves, the carry (= the card's flight), then the withdrawal */
  lead: number;
  dur: number;
}
export interface Callout {
  id: number;
  text: string;
  kind: 'info' | 'danger' | 'good' | 'red' | 'black';
}
export interface Toast {
  id: number;
  text: string;
}
export interface JoinError {
  code: ErrorCode;
  message: string;
}
/** The server's turn clock for the player to move. Remaining time = deadline - serverNow(). */
export interface ClientTimer {
  playerId: string;
  deadline: number;
  seconds: number;
}

export interface AppState {
  identity: Identity | null;
  conn: ConnStatus;
  online: boolean;
  playerId: string | null;
  room: RoomSnapshot | null;
  view: PlayerView | null;
  joinError: JoinError | null;
  joining: boolean;
  toast: Toast | null;
  // presentation (cosmetic only)
  feed: { id: number; text: string } | null;
  callout: Callout | null;
  topOverride: Card | null;
  /** Active suit matching `topOverride` while a play is still animating (the view already holds the final suit). */
  suitOverride: Suit | null;
  freshDelay: Record<string, number>;
  flights: Flight[];
  reaches: Reach[];
  dealKey: number;
  dealing: boolean;
  rematchRequested: boolean;
  timer: ClientTimer | null;
  /** Server move history of the current hand (null until first requested). */
  history: HistoryEntry[] | null;
  /** The server refused our protocol version: the page is out of date. */
  unsupported: boolean;
  /** A saved friends room is being resumed and its state has not arrived yet. */
  resuming: boolean;
  /** The solo game on screen is this World Tour stage. */
  career: { venue: number; stage: number } | null;
}

let state: AppState = {
  identity: loadIdentity(),
  conn: 'idle',
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  playerId: null,
  room: null,
  view: null,
  joinError: null,
  joining: false,
  toast: null,
  feed: null,
  callout: null,
  topOverride: null,
  suitOverride: null,
  freshDelay: {},
  flights: [],
  reaches: [],
  dealKey: 0,
  dealing: false,
  rematchRequested: false,
  timer: null,
  history: null,
  unsupported: false,
  resuming: false,
  career: null,
};

const listeners = new Set<() => void>();
export function getState(): AppState {
  return state;
}
export function patch(p: Partial<AppState>): void {
  state = { ...state, ...p };
  for (const l of listeners) l();
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function useApp(): AppState {
  return useSyncExternalStore(subscribe, getState, getState);
}
export function useSel<T>(sel: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state), () => sel(state));
}

// ------------------------------------------------------------------ server clock

/** serverTime - clientReceiveTime, measured once per connection from the first timer we receive. */
let clockOffset: number | null = null;
/** Best estimate of the server's clock now. */
export function serverNow(): number {
  return Date.now() + (clockOffset ?? 0);
}

// ------------------------------------------------------------------ toast

let toastId = 0;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(text: string): void {
  const id = ++toastId;
  patch({ toast: { id, text } });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (state.toast?.id === id) patch({ toast: null });
  }, 2600);
}

// ------------------------------------------------------------------ connection

let ws: WebSocket | null = null;
let attempt = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let openTimer: ReturnType<typeof setTimeout> | undefined;
let wantConnect = false;
let welcomed = false;
let everWelcomed = false;
const readyQueue: Array<() => void> = [];
let reqCounter = 0;

/**
 * How long the very first connection may take before multiplayer is declared unavailable. A free-tier host can need 30+ s to
 * wake from sleep, so we keep retrying quietly (the loading screen is what the player sees) and only then give up.
 */
export const FIRST_CONNECT_TIMEOUT_MS = 45000;
/** A single socket attempt is abandoned after this long and a fresh one is opened (a sleeping proxy may never answer). */
const ATTEMPT_TIMEOUT_MS = 10000;
/** Pause before retrying an attempt that failed fast (connection refused / 502 while the server boots). */
const RETRY_GAP_MS = 2000;
/** When the current run of first-connection attempts began (null = no run in progress). */
let firstRunStart: number | null = null;
const FRIENDS_ROOM_KEY = 'cj.friendsRoom';
const LOCAL_SAVE_KEY = 'cj.local';
const LOCAL_SAVE_MAX_AGE_MS = 12 * 3600 * 1000;

/** Multiplayer endpoint: VITE_WS_URL (e.g. wss://game.example.com/ws) or same-origin /ws. */
export function wsUrl(): string {
  const configured = (import.meta.env.VITE_WS_URL as string | undefined)?.trim();
  if (configured) return configured;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.host}/ws`;
}

// A solo game runs in the browser (shared/local.ts) and never touches the network.
let local: LocalGame | null = null;

function sendRaw(msg: ClientMessage): boolean {
  if (local) {
    local.handle(msg);
    return true;
  }
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify(msg));
  return true;
}

export function send(msg: ClientMessage): boolean {
  if (!local && !welcomed) return false;
  return sendRaw(msg);
}

function sendHello(): void {
  const id = state.identity;
  if (!id) return;
  sendRaw({ type: 'hello', protocol: PROTOCOL_VERSION, sessionToken: getToken(), name: id.name, avatar: id.avatar });
}

export function connect(): void {
  if (!state.identity) return;
  wantConnect = true;
  clearTimeout(reconnectTimer);
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  patch({ conn: everWelcomed ? 'reconnecting' : 'connecting' });
  if (!everWelcomed && firstRunStart === null) firstRunStart = Date.now();
  let sock: WebSocket;
  try {
    sock = new WebSocket(wsUrl());
  } catch {
    if (everWelcomed) scheduleReconnect();
    else failFirstAttempt();
    return;
  }
  ws = sock;
  let opened = false;
  clearTimeout(openTimer);
  if (!everWelcomed) {
    const left = FIRST_CONNECT_TIMEOUT_MS - (Date.now() - (firstRunStart as number));
    openTimer = setTimeout(() => {
      if (ws === sock && !opened) {
        ws = null;
        sock.onclose = null;
        sock.close();
        failFirstAttempt();
      }
    }, Math.max(0, Math.min(ATTEMPT_TIMEOUT_MS, left)));
  }
  sock.onopen = () => {
    opened = true;
    clearTimeout(openTimer);
    if (ws === sock) sendHello();
  };
  sock.onmessage = (ev) => {
    if (ws !== sock) return;
    let msg: ServerMessage;
    try {
      msg = JSON.parse(String(ev.data)) as ServerMessage;
    } catch {
      return;
    }
    handle(msg);
  };
  sock.onclose = (ev) => {
    if (ws !== sock) return;
    ws = null;
    welcomed = false;
    clearTimeout(openTimer);
    if (!opened && !everWelcomed) {
      failFirstAttempt();
      return;
    }
    if (ev.code === 4000) {
      wantConnect = false;
      patch({ conn: 'taken' });
      return;
    }
    scheduleReconnect();
  };
  sock.onerror = () => {
    /* close follows */
  };
}

/** A first-connection attempt failed: retry quietly until the overall patience runs out, then declare it unavailable. */
function failFirstAttempt(): void {
  const spent = firstRunStart === null ? FIRST_CONNECT_TIMEOUT_MS : Date.now() - firstRunStart;
  if (!wantConnect || spent + RETRY_GAP_MS >= FIRST_CONNECT_TIMEOUT_MS) {
    markUnavailable();
    return;
  }
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connect, RETRY_GAP_MS);
}

/** Never reached the server: stop retrying and let the friends screens explain it. */
function markUnavailable(): void {
  firstRunStart = null;
  wantConnect = false;
  clearTimeout(reconnectTimer);
  readyQueue.length = 0;
  patch({ conn: 'unavailable', joining: false, resuming: false });
}

/** Called by the friends screens: open the socket if it is not open. */
export function ensureMultiplayer(): void {
  if (local || !state.identity || state.conn === 'unavailable') return;
  connect();
}

/** "Retry" on the offline state. */
export function retryMultiplayer(): void {
  attempt = 0;
  everWelcomed = false;
  firstRunStart = null;
  connect();
}

function scheduleReconnect(): void {
  if (!wantConnect) return;
  patch({ conn: everWelcomed ? 'reconnecting' : 'connecting' });
  const delay = Math.min(5000, 500 * 2 ** attempt);
  attempt++;
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connect, delay);
}

/** "Use here" after another tab took the seat. */
export function takeOver(): void {
  attempt = 0;
  connect();
}

function whenReady(fn: () => void): void {
  if (welcomed) fn();
  else {
    readyQueue.push(fn);
    if (state.conn === 'unavailable') retryMultiplayer();
    else connect();
  }
}

/** Drop the socket (when a solo game starts) so nothing multiplayer is left running. */
function disconnect(): void {
  wantConnect = false;
  clearTimeout(reconnectTimer);
  clearTimeout(openTimer);
  readyQueue.length = 0;
  const sock = ws;
  ws = null;
  welcomed = false;
  if (sock) {
    sock.onclose = null;
    sock.close();
  }
  firstRunStart = null;
  patch({ conn: 'idle', resuming: false });
}

/** The player gave up waiting ("Play vs CPU instead"): stop everything multiplayer. */
export function cancelConnect(): void {
  if (!local) disconnect();
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    patch({ online: true });
    if (!local && wantConnect && !ws) {
      attempt = 0;
      connect();
    }
  });
  window.addEventListener('offline', () => patch({ online: false }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !wantConnect) return;
    if (!ws || ws.readyState > WebSocket.OPEN) {
      attempt = 0;
      connect();
    } else if (welcomed) sendRaw({ type: 'requestState' });
  });
}

// ------------------------------------------------------------------ incoming

function clearGame(): void {
  cancelFx();
  patch({ view: null, flights: [], reaches: [], feed: null, callout: null, topOverride: null, suitOverride: null, freshDelay: {}, dealing: false, timer: null, history: null });
}

function leaveRoomLocally(): void {
  removeStore(FRIENDS_ROOM_KEY);
  clearLocal();
  clearGame();
  patch({ room: null, rematchRequested: false });
  const toTour = state.career !== null;
  patch({ career: null });
  navigate(toTour ? '/career' : '/', { replace: true });
}

function handle(msg: ServerMessage): void {
  switch (msg.type) {
    case 'welcome': {
      welcomed = true;
      everWelcomed = true;
      attempt = 0;
      firstRunStart = null;
      clockOffset = null;
      const hadRoom = state.room !== null;
      patch({ conn: 'open', playerId: msg.playerId, ...(msg.resumed ? {} : { resuming: false }) });
      if (msg.resumed) {
        readyQueue.length = 0;
        const wantCode = /^\/r\/([^/]+)/i.exec(location.pathname)?.[1];
        const norm = wantCode ? normalizeRoomCode(wantCode) : null;
        if (norm && msg.roomCode && norm !== msg.roomCode) toast(`You are still in room ${msg.roomCode}. Leave it to join another.`);
      } else {
        removeStore(FRIENDS_ROOM_KEY);
        if (hadRoom) {
          leaveRoomLocally();
          toast('That game is no longer running');
        }
        const q = readyQueue.splice(0);
        for (const fn of q) fn();
      }
      return;
    }
    case 'roomState': {
      const room = msg.room;
      const was = state.room;
      patch({ room, joining: false, joinError: null, resuming: false });
      if (state.career && room.phase === 'finished' && was?.phase !== 'finished' && room.matchWinner === state.playerId) {
        recordStage('uk7', state.career.venue, state.career.stage, `uk7:${room.code}`);
      }
      if (room.mode === 'friends') writeStore(FRIENDS_ROOM_KEY, room.code);
      if (room.phase === 'lobby' || room.phase === 'rematch') {
        clearGame();
        if (room.phase === 'lobby' || room.phase === 'rematch') patch({ rematchRequested: false });
      }
      if (!was || was.code !== room.code) {
        navigate(room.mode === 'friends' ? `/r/${room.code}` : '/play', { replace: true });
      }
      return;
    }
    case 'state': {
      busyVersion = -1;
      const prev = state.view;
      // Capture DOM geometry for animations BEFORE the new view is rendered.
      const start = msg.resync ? null : planEvents(msg.events, prev, msg.view, state.room);
      patch({ view: msg.view, timer: readTimer(msg) });
      if (!msg.resync && msg.view.handOver && prev && !prev.handOver && !msg.view.spectator && state.room) {
        record({ game: 'uk7', id: `${state.room.code}:${state.room.handNumber}:${Date.now()}`, at: new Date(), won: msg.view.winner === msg.view.you });
      }
      if (historyWatch) send({ type: 'requestHistory' });
      if (start) {
        if (msg.view.version === 0) {
          patch({ dealKey: state.dealKey + 1, dealing: true });
          setTimeout(() => patch({ dealing: false }), 1700);
        }
        start();
      } else {
        cancelFx();
        patch({ topOverride: null, suitOverride: null, feed: null });
      }
      noteTurn(prev, msg.view, msg.resync);
      return;
    }
    case 'history':
      patch({ history: msg.entries });
      return;
    case 'error':
      handleError(msg.code, msg.message, msg.reqId);
      return;
    case 'left':
      leaveRoomLocally();
      return;
    case 'roomClosed':
      leaveRoomLocally();
      toast(msg.reason === 'expired' ? 'That room expired' : 'The room was closed');
      return;
    default:
      return; // pong + unknown types: ignore
  }
}

/** Turn clock of a `state` message. Ignored for solo games (they never run a timer). */
function readTimer(msg: Extract<ServerMessage, { type: 'state' }>): ClientTimer | null {
  const t = msg.timer;
  if (!t || local) return null;
  if (clockOffset === null) clockOffset = t.serverTime - Date.now();
  return { playerId: t.playerId, deadline: t.deadline, seconds: t.seconds };
}

let historyWatch = false;
/** The History panel is open: ask for the log now and again after every state. */
export function watchHistory(on: boolean): void {
  historyWatch = on;
  if (on) refreshHistory();
}
export function refreshHistory(): void {
  send({ type: 'requestHistory' });
}

function noteTurn(prev: PlayerView | null, view: PlayerView, resync: boolean): void {
  const mine = view.turn === view.you && !view.handOver;
  const wasMine = prev ? prev.turn === prev.you && !prev.handOver : false;
  if (mine && !wasMine && !resync) {
    vibrate(40);
    setTimeout(() => playSfx('turn'), 380);
  }
}

function handleError(code: ErrorCode, message: string, reqId?: string): void {
  busyVersion = -1;
  if (code === 'UNSUPPORTED_PROTOCOL') {
    wantConnect = false;
    clearTimeout(reconnectTimer);
    patch({ unsupported: true, joining: false });
    return;
  }
  if (SILENT_ERRORS.includes(code)) return; // normal races; the corrected state follows
  switch (code) {
    case 'ROOM_NOT_FOUND':
    case 'ROOM_FULL':
    case 'GAME_IN_PROGRESS':
      if (reqId === 'join' || state.joining) {
        patch({ joinError: { code, message }, joining: false });
        return;
      }
      toast(friendlyError(code, message));
      return;
    case 'ALREADY_IN_ROOM':
      sendRaw({ type: 'requestState' });
      return;
    default:
      toast(friendlyError(code, message));
  }
}

// ------------------------------------------------------------------ outgoing actions

let busyVersion = -1;
let busyTimer: ReturnType<typeof setTimeout> | undefined;

/** Send a game action against the current view version. Ignores double taps on the same version. */
export function act(action: PlayerAction): boolean {
  const view = state.view;
  if (!view || view.handOver || view.spectator) return false;
  if (busyVersion === view.version && action.type !== 'declareJakk') return false;
  const ok = send({ type: 'action', version: view.version, action, reqId: `a${++reqCounter}` });
  if (!ok) {
    toast('Reconnecting... try again in a moment');
    return false;
  }
  busyVersion = view.version;
  clearTimeout(busyTimer);
  busyTimer = setTimeout(() => (busyVersion = -1), 1500);
  return true;
}

function ensureIdentity(): Identity {
  if (!state.identity) {
    const id = randomGuest();
    saveIdentity(id);
    patch({ identity: id });
  }
  return state.identity as Identity;
}

export function setIdentity(id: Identity): void {
  saveIdentity(id);
  patch({ identity: id });
  if (welcomed) sendHello();
  else if (wantConnect || onMultiplayerRoute()) connect();
}

function onMultiplayerRoute(): boolean {
  return /^\/(friends|r\/)/i.test(location.pathname);
}

// ------------------------------------------------------------------ solo (client-side)

interface SoloSetup {
  level?: BotLevel;
  names?: string[];
  career?: { venue: number; stage: number } | null;
}

function newLocal(setup: SoloSetup = {}): LocalGame {
  disconnect();
  const id = ensureIdentity();
  local?.close();
  const game: LocalGame = new LocalGame({
    profile: { name: id.name, avatar: id.avatar },
    botLevel: setup.level,
    botNames: setup.names,
    // Deliver like a network would: asynchronously, in order.
    onMessage: (m) => {
      setTimeout(() => {
        if (local === game) handle(m);
      }, 0);
    },
    onPersist: (save) => {
      if (local !== game) return;
      if (save) writeStore(LOCAL_SAVE_KEY, JSON.stringify({ at: Date.now(), save, setup }));
      else removeStore(LOCAL_SAVE_KEY);
    },
  });
  local = game;
  patch({ playerId: game.playerId, conn: 'idle', career: setup.career ?? null });
  return game;
}

function clearLocal(): void {
  removeStore(LOCAL_SAVE_KEY);
  if (local) {
    const g = local;
    local = null;
    g.close();
  }
}

function startLocal(botCount: number, houseRules?: Partial<HouseRules>, options?: Partial<MatchOptions>, setup?: SoloSetup): void {
  newLocal(setup).handle({ type: 'createRoom', mode: 'ai', botCount, ...(houseRules ? { houseRules } : {}), ...(options ? { options } : {}) });
}

function loadLocalSave(): { save: RoomSave; setup: SoloSetup } | null {
  const raw = readStore(LOCAL_SAVE_KEY);
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as { at?: number; save?: RoomSave; setup?: SoloSetup };
    const sv = o.save;
    if (!sv || typeof o.at !== 'number' || Date.now() - o.at > LOCAL_SAVE_MAX_AGE_MS) throw new Error('stale');
    if (sv.mode !== 'ai' || !Array.isArray(sv.seats) || sv.seats.length < 2 || (sv.phase !== 'playing' && sv.phase !== 'handOver' && sv.phase !== 'finished') || !sv.state || !isCompatibleSave(sv)) throw new Error('bad');
    return { save: sv, setup: o.setup ?? {} };
  } catch {
    removeStore(LOCAL_SAVE_KEY);
    return null;
  }
}

export function playNow(): void {
  startLocal(1);
}

export function playAI(botCount: number, houseRules?: Partial<HouseRules>, options?: Partial<MatchOptions>, level?: BotLevel): void {
  startLocal(Math.max(1, Math.min(MAX_BOTS_AI_MODE, botCount)), houseRules, options, { level });
}

/** World Tour stage: fixed standard rules, named opponents. */
export function playCareer(venue: number, stage: number): void {
  const s = uk7Stage(venue, stage);
  clearGame();
  patch({ room: null });
  startLocal(s.opponents, undefined, { handsToWin: s.handsToWin }, { level: s.level, names: s.names, career: { venue, stage } });
}

export function createFriendsRoom(): void {
  patch({ joinError: null });
  whenReady(() => send({ type: 'createRoom', mode: 'friends' }));
}

export function joinCode(raw: string): void {
  const code = normalizeRoomCode(raw);
  if (!code) {
    patch({ joinError: { code: 'ROOM_NOT_FOUND', message: 'That code does not look right. Codes have 5 letters or numbers.' }, joining: false });
    return;
  }
  patch({ joinError: null, joining: true });
  whenReady(() => send({ type: 'joinRoom', code, reqId: 'join' }));
}

export function clearJoinError(): void {
  if (state.joinError || state.joining) patch({ joinError: null, joining: false });
}

export function leaveRoom(): void {
  if (!send({ type: 'leave' })) leaveRoomLocally();
}

export function setReady(ready: boolean): void {
  send({ type: 'setReady', ready });
}
export function addBot(): void {
  send({ type: 'addBot' });
}
export function removeBot(playerId: string): void {
  send({ type: 'removeBot', playerId });
}
export function startGame(): void {
  send({ type: 'startGame' });
}
export function setOptions(houseRules?: Partial<HouseRules>, options?: Partial<MatchOptions>): void {
  send({ type: 'setOptions', ...(houseRules ? { houseRules } : {}), ...(options ? { options } : {}), reqId: 'opts' });
}
export function nextHand(): void {
  send({ type: 'nextHand' });
}
export function rematch(): void {
  if (send({ type: 'rematch' })) patch({ rematchRequested: true });
}

export function boot(): void {
  if (!state.identity) return;
  const save = onMultiplayerRoute() ? null : loadLocalSave(); // an invite link wins over an old solo game
  if (save) {
    try {
      newLocal(save.setup).restore(save.save);
      return;
    } catch {
      // A save that cannot be rebuilt (corrupt, or from an incompatible version): drop it and start clean.
      clearLocal();
    }
  }
  // Multiplayer only when a friends flow is on screen or a friends room is waiting to be resumed.
  if (onMultiplayerRoute() || readStore(FRIENDS_ROOM_KEY)) {
    if (readStore(FRIENDS_ROOM_KEY)) patch({ resuming: true });
    connect();
  }
}

export type { Avatar };
