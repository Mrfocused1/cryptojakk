// Small user preferences kept in localStorage. Sound lives in sound.ts; this holds "reduce animation".
import { useSyncExternalStore } from 'react';
import { readStore, writeStore } from './storage';
import { DEFAULT_HANDS, NO_HANDS, isHandId } from './hands';

const KEY = 'cj.reduce';
let reduce = readStore(KEY) === '1';
const subs = new Set<() => void>();

function apply(): void {
  if (typeof document !== 'undefined') document.documentElement.dataset.reduce = reduce ? '1' : '0';
}
apply();

export function isReduceSetting(): boolean {
  return reduce;
}
/** True when the user (or their OS) asked for less motion. */
export function isReduced(): boolean {
  return reduce || (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);
}
export function setReduce(v: boolean): void {
  reduce = v;
  writeStore(KEY, v ? '1' : '0');
  apply();
  for (const s of subs) s();
}
export function useReduce(): boolean {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => reduce,
    () => reduce,
  );
}

// ------------------------------------------------------------------ gameplay guide (on by default)
const GUIDE_KEY = 'cj.guide';
let guide = readStore(GUIDE_KEY) !== '0';
const guideSubs = new Set<() => void>();
export function setGuide(v: boolean): void {
  guide = v;
  writeStore(GUIDE_KEY, v ? '1' : '0');
  for (const s of guideSubs) s();
}
export function useGuide(): boolean {
  return useSyncExternalStore(
    (cb) => {
      guideSubs.add(cb);
      return () => guideSubs.delete(cb);
    },
    () => guide,
    () => guide,
  );
}

// ------------------------------------------------------------------ hands ("None" = the classic layout)
const HANDS_KEY = 'cj.hands';
let hands = (() => {
  const v = readStore(HANDS_KEY);
  return v === NO_HANDS || (v !== null && isHandId(v)) ? v : DEFAULT_HANDS;
})();
const handSubs = new Set<() => void>();

/** Selected hand type: a variant id from hands.ts, or 'none'. */
export function getHands(): string {
  return hands;
}
export function setHands(id: string): void {
  if (id !== NO_HANDS && !isHandId(id)) return;
  hands = id;
  writeStore(HANDS_KEY, id);
  for (const s of handSubs) s();
}
export function useHands(): string {
  return useSyncExternalStore(
    (cb) => {
      handSubs.add(cb);
      return () => handSubs.delete(cb);
    },
    () => hands,
    () => hands,
  );
}
