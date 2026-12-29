// Runs one Blackjack 21 table in the browser: CPU seats, dealer pacing, saving and progression. The rules are in
// shared/blackjack21; this file only decides WHEN actions happen.
import { useSyncExternalStore } from 'react';
import { type Action21, type Bj21Rules, type Level21, type State21, type View21, DEFAULT_BJ21_RULES, apply21, chooseBet21, chooseMove21, createTable, legalOptions, toView21 } from '@shared/blackjack21';
import { type Outcome21, OPPONENTS, START_CHIPS, bj21Outcome, bj21Stage } from '@shared/progress';
import { cryptoRng } from '@shared/rng';
import { getProfile, record, recordStage, refillChips } from './profile';
import { isReduced } from './prefs';
import { playSfx, vibrate } from './sound';
import { readStore, removeStore, writeStore } from './storage';
import { toast } from './store';
import { reportMatch } from './telemetry';

export const ME = 'me';
const KEY = 'cj.bj21';
const SAVE_V = 1;

export interface Config21 {
  mode: 'free' | 'career';
  venue: number;
  stage: number;
  companions: number;
  level: Level21;
}
interface Session {
  v: number;
  id: string;
  cfg: Config21;
  names: Record<string, string>;
  lastBet: number;
  state: State21;
}
export interface Snapshot21 {
  cfg: Config21;
  names: Record<string, string>;
  lastBet: number;
  view: View21;
  outcome: Outcome21;
}

let session: Session | null = null;
let snap: Snapshot21 | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const subs = new Set<() => void>();

function publish(): void {
  snap = session && { cfg: session.cfg, names: session.names, lastBet: session.lastBet, view: toView21(session.state), outcome: outcome(session) };
  for (const s of subs) s();
}
function outcome(s: Session): Outcome21 {
  if (s.cfg.mode !== 'career' || s.state.phase !== 'settled') return 'playing';
  return bj21Outcome(bj21Stage(s.cfg.venue, s.cfg.stage), s.state.round, me(s.state).chips);
}
const me = (s: State21) => s.seats.find((x) => x.id === ME)!;

export const atTable21 = (): boolean => session !== null && location.pathname === '/blackjack-21';

export const useTable21 = (): Snapshot21 | null =>
  useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => snap,
    () => snap,
  );

function save(): void {
  if (session) writeStore(KEY, JSON.stringify(session));
  else removeStore(KEY);
}

function apply(a: Action21): boolean {
  if (!session) return false;
  const r = apply21(session.state, a, cryptoRng);
  if (!r.ok) {
    toast(r.reason);
    return false;
  }
  const before = session.state;
  session = { ...session, state: r.state };
  if (r.state.phase === 'settled' && before.phase !== 'settled') settled(session);
  save();
  publish();
  schedule();
  return true;
}

function settled(s: Session): void {
  const seat = me(s.state);
  if (!seat.hands.length) return;
  const n = (...k: string[]) => seat.hands.filter((h) => k.includes(h.result!)).length;
  const won = n('win', 'blackjack');
  reportMatch('bj21', `${s.id}:${s.state.round}`);
  record({
    game: 'bj21',
    id: `${s.id}:${s.state.round}`,
    at: new Date(),
    won,
    lost: n('lose', 'bust'),
    pushed: n('push'),
    blackjacks: n('blackjack'),
    ...(s.cfg.mode === 'free' ? { chips: seat.chips } : {}),
  });
  const net = seat.hands.reduce((t, h) => t + h.payout - h.bet, 0);
  playSfx(n('blackjack') ? 'blackjack' : net > 0 ? 'win' : net < 0 ? 'rake' : 'pop');
  if (net > 0) vibrate([40, 30, 40]);
  if (outcome(s) === 'won') recordStage('bj21', s.cfg.venue, s.cfg.stage, `${s.id}:stage`);
}

/** CPU turns and dealer steps, one at a time so they can be followed. */
function schedule(): void {
  clearTimeout(timer);
  const st = session?.state;
  if (!st) return;
  const quick = isReduced();
  if (st.phase === 'dealer') {
    timer = setTimeout(() => {
      playSfx(session?.state.revealed === false ? 'flip' : 'flick');
      apply({ type: 'dealerStep' });
    }, quick ? 350 : 750);
  } else if (st.phase === 'playing' && st.seats[st.turnSeat].id !== ME) {
    timer = setTimeout(() => {
      const s = session?.state;
      if (!s || s.phase !== 'playing') return;
      const seat = s.seats[s.turnSeat];
      apply({ type: chooseMove21(seat.hands[s.turnHand].cards, s.dealer[0].rank, legalOptions(s, seat.id), session!.cfg.level, cryptoRng), seatId: seat.id });
    }, quick ? 300 : 700);
  }
}

export function rulesFor(cfg: Config21): Bj21Rules {
  if (cfg.mode === 'free') return DEFAULT_BJ21_RULES;
  const s = bj21Stage(cfg.venue, cfg.stage);
  return { ...DEFAULT_BJ21_RULES, minBet: s.minBet, maxBet: s.maxBet };
}

export function start21(cfg: Config21): void {
  const rules = rulesFor(cfg);
  if (cfg.mode === 'free') refillChips(rules.minBet);
  const mine = { id: ME, chips: cfg.mode === 'free' ? getProfile().chips : bj21Stage(cfg.venue, cfg.stage).startChips };
  const cpus = Array.from({ length: Math.min(4, cfg.companions) }, (_, i) => ({ id: `cpu${i}`, chips: START_CHIPS }));
  const names: Record<string, string> = {};
  cpus.forEach((c, i) => (names[c.id] = OPPONENTS[(cfg.venue + cfg.stage + i * 5) % OPPONENTS.length]));
  // You sit in the middle of the table.
  const at = Math.ceil(cpus.length / 2);
  session = { v: SAVE_V, id: `${Date.now().toString(36)}${Math.floor(cryptoRng() * 1e6).toString(36)}`, cfg, names, lastBet: rules.minBet * 5, state: createTable([...cpus.slice(0, at), mine, ...cpus.slice(at)], cryptoRng, rules) };
  save();
  publish();
}

/** Bring back a table after a reload. */
export function resume21(): boolean {
  if (session) return true;
  try {
    const s = JSON.parse(readStore(KEY) ?? 'null') as Session | null;
    if (!s || s.v !== SAVE_V || !s.state?.seats?.some((x) => x.id === ME) || !Array.isArray(s.state.shoe)) return false;
    session = s;
    publish();
    schedule();
    return true;
  } catch {
    removeStore(KEY);
    return false;
  }
}

export function deal21(amount: number): void {
  if (!session || session.state.phase !== 'betting') return;
  if (!apply({ type: 'bet', seatId: ME, amount })) return;
  session = { ...session, lastBet: amount };
  for (const x of session.state.seats) if (x.id !== ME) apply({ type: 'bet', seatId: x.id, amount: chooseBet21(x.chips, session.state.rules, cryptoRng) });
  playSfx('deal');
  apply({ type: 'deal' });
}

export function act21(type: 'hit' | 'stand' | 'double' | 'split'): void {
  if (apply({ type, seatId: ME })) playSfx(type === 'stand' ? 'pop' : 'flick');
}

export function next21(): void {
  if (!session) return;
  // CPU players buy back in, and so do you at the free table: the chips are only pretend.
  if (session.cfg.mode === 'free') refillChips(session.state.rules.minBet);
  const min = session.state.rules.minBet;
  const seats = session.state.seats.map((x) => (x.chips >= min ? x : x.id !== ME || session!.cfg.mode === 'free' ? { ...x, chips: START_CHIPS } : x));
  session = { ...session, state: { ...session.state, seats } };
  apply({ type: 'nextRound' });
}

/** Leaving with a hand on the table forfeits its stake. */
export function leave21(): void {
  clearTimeout(timer);
  const s = session;
  if (s && s.cfg.mode === 'free' && (s.state.phase === 'playing' || s.state.phase === 'dealer')) {
    const seat = me(s.state);
    record({ game: 'bj21', id: `${s.id}:${s.state.round}`, at: new Date(), won: 0, lost: seat.hands.length, pushed: 0, blackjacks: 0, chips: seat.chips });
  }
  session = null;
  save();
  publish();
}
