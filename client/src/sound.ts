// Sound effects through WebAudio. Muted flag is remembered in localStorage (default: sound on).
import { readStore, writeStore } from './storage';

const KEY = 'cj.muted';
let muted = readStore(KEY) === '1';
let ctx: AudioContext | null = null;
const muteListeners = new Set<() => void>();

function audio(): AudioContext | null {
  if (muted) return null;
  try {
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    load(ctx);
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** Call from a user gesture so mobile browsers allow audio later. */
export function unlockAudio(): void {
  const c = audio();
  if (c) load(c);
}

export function isMuted(): boolean {
  return muted;
}
export function setMuted(m: boolean): void {
  muted = m;
  writeStore(KEY, m ? '1' : '0');
  for (const l of muteListeners) l();
}
export function subscribeMuted(l: () => void): () => void {
  muteListeners.add(l);
  return () => muteListeners.delete(l);
}

// ------------------------------------------------------------------ recorded sounds
// Real cards and clay chips, recorded by Kenney (CC0, see docs/CREDITS.md). Several takes of each so that nothing ever
// repeats exactly: a take is never used twice running, and pitch and level drift a little.
const TAKES: Record<string, string[]> = {
  slide: ['slide-1', 'slide-2', 'slide-3', 'slide-4'],
  place: ['place-1', 'place-2', 'place-3'],
  chip: ['chip-1', 'chip-2', 'chip-3'],
  stack: ['stack-1', 'stack-2', 'stack-3'],
  rake: ['rake'],
  payout: ['payout'],
  shuffle: ['shuffle'],
  fan: ['fan'],
  muck: ['muck'],
};
const buffers = new Map<string, AudioBuffer>();
const lastTake: Record<string, number> = {};
let loading = false;

function load(c: AudioContext): void {
  if (loading) return;
  loading = true;
  for (const file of Object.values(TAKES).flat()) {
    fetch(`/sfx/${file}.mp3`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((b) => c.decodeAudioData(b))
      .then((b) => buffers.set(file, b))
      .catch(() => undefined); // audio is optional
  }
}

const VOLUME_KEY = 'cj.volume';
const savedVolume = Number(readStore(VOLUME_KEY) ?? '80');
let volume = Number.isFinite(savedVolume) ? Math.max(0, Math.min(100, savedVolume)) : 80;
export const getVolume = (): number => volume;
export function setVolume(v: number): void {
  volume = Math.max(0, Math.min(100, Math.round(v)));
  writeStore(VOLUME_KEY, String(volume));
}

function take(c: AudioContext, set: string, at = 0, gain = 1, rate = 1): void {
  const files = TAKES[set];
  let i = Math.floor(Math.random() * files.length);
  if (files.length > 1 && i === lastTake[set]) i = (i + 1) % files.length;
  lastTake[set] = i;
  const b = buffers.get(files[i]);
  if (!b) return;
  const src = c.createBufferSource();
  src.buffer = b;
  src.playbackRate.value = rate * (0.96 + Math.random() * 0.08);
  const g = c.createGain();
  g.gain.value = gain * (0.9 + Math.random() * 0.2) * (volume / 100) ** 1.5 * 1.6;
  src.connect(g).connect(c.destination);
  src.start(c.currentTime + at);
}

export type Sfx = 'flick' | 'draw' | 'alert' | 'turn' | 'win' | 'lose' | 'pop' | 'chip' | 'press' | 'shuffle' | 'deal' | 'flip' | 'blackjack' | 'rake' | 'fan';

export function playSfx(kind: Sfx): void {
  const c = audio();
  if (!c) return;
  try {
    switch (kind) {
      case 'flick': // a card pushed across the felt and set down
        take(c, 'slide', 0, 0.8);
        break;
      case 'draw':
        take(c, 'slide', 0, 0.7, 1.05);
        take(c, 'place', 0.16, 0.6);
        break;
      case 'deal':
        for (let i = 0; i < 4; i++) take(c, 'slide', i * 0.13, 0.65, 1 + i * 0.03);
        break;
      case 'flip':
        take(c, 'place', 0, 1);
        break;
      case 'shuffle':
        take(c, 'shuffle', 0, 0.8);
        break;
      case 'alert': // a pick-up: cards shoved your way
        take(c, 'muck', 0, 1);
        take(c, 'place', 0.22, 0.9, 0.85);
        break;
      case 'turn': // two taps of a chip on the rail
        take(c, 'chip', 0, 0.5, 0.9);
        take(c, 'chip', 0.12, 0.65, 0.9);
        break;
      case 'chip':
        take(c, 'chip', 0, 0.9);
        break;
      case 'press':
        take(c, 'chip', 0, 0.3, 1.25);
        break;
      case 'pop':
        take(c, 'place', 0, 0.7);
        break;
      case 'win': // chips counted out, each stack a little higher than the last
        for (let i = 0; i < 4; i++) take(c, 'stack', i * 0.13, 0.8, 1 + i * 0.09);
        take(c, 'payout', 0.6, 0.9);
        break;
      case 'blackjack':
        take(c, 'fan', 0, 0.8);
        for (let i = 0; i < 6; i++) take(c, 'stack', 0.3 + i * 0.1, 0.85, 1 + i * 0.08);
        take(c, 'payout', 0.95, 1);
        break;
      case 'lose':
        take(c, 'muck', 0, 0.7, 0.92);
        break;
      case 'fan':
        take(c, 'fan', 0, 0.8);
        break;
      case 'rake': // the dealer sweeps your chips away
        take(c, 'rake', 0, 0.8, 0.92);
        break;
    }
  } catch {
    /* audio is optional */
  }
}

/** Plaque buttons click like the chips they are made to look like. */
export function installPressSounds(): void {
  document.addEventListener('pointerdown', (e) => {
    const el = (e.target as Element | null)?.closest?.('.plaque, .rank-key, .seat-key');
    if (el && !(el as HTMLButtonElement).disabled) playSfx('press');
  });
}

export function vibrate(pattern: number | number[]): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* ignore */
  }
}

/** The logo intro's soundtrack, placed on its moments (seconds). Browsers only allow sound before the first tap on sites a
 *  visitor already plays often, so this is silent for most first visits. Returns a function that stops it. */
export function introSound(T: { fan: number; flip: number; close: number; launch: number; slam1: number; slam2: number; gild: number; spade: number; exit: number }): () => void {
  const c = audio();
  if (!c) return () => undefined;
  const start = c.currentTime;
  const ids: ReturnType<typeof setTimeout>[] = [];
  const at = (t: number, f: () => void) => ids.push(setTimeout(() => c.state === 'running' && !muted && f(), Math.max(0, (t - (c.currentTime - start)) * 1000)));
  const thud = (gain: number, from: number) => {
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.setValueAtTime(from, c.currentTime);
    o.frequency.exponentialRampToValueAtTime(34, c.currentTime + 0.22);
    g.gain.setValueAtTime(gain * (volume / 100) ** 1.5, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.5);
    o.connect(g).connect(c.destination);
    o.start();
    o.stop(c.currentTime + 0.55);
  };
  at(T.fan, () => take(c, 'fan', 0, 0.9, 0.85));
  at(T.flip, () => take(c, 'shuffle', 0, 0.8, 1.05));
  at(T.close, () => take(c, 'muck', 0, 0.8, 1.1));
  at(T.launch, () => take(c, 'slide', 0, 1, 0.75));
  at(T.slam1, () => (take(c, 'place', 0, 1.2, 0.8), thud(0.5, 110)));
  at(T.slam2, () => (take(c, 'place', 0, 1.4, 0.65), thud(0.9, 130)));
  for (let i = 0; i < 6; i++) at(T.gild + 0.1 + i * 0.1, () => take(c, 'chip', 0, 0.28, 1.1 + i * 0.09));
  at(T.spade, () => (take(c, 'stack', 0, 1.1, 0.8), thud(0.8, 150)));
  at(T.exit, () => take(c, 'slide', 0, 0.7, 0.6));
  return () => ids.forEach(clearTimeout);
}
