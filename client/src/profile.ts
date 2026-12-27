// The player's progression, saved in this browser. All rules live in shared/progress; this is storage + subscription.
import { useSyncExternalStore } from 'react';
import { type Award, type GameId, type GameResult, type PlayerProfile, type StageRecorded, completeStage, handUnlocked, newProfile, parseProfile, recordResult, topUp } from '@shared/progress';
import { readStore, writeStore } from './storage';
import { DEFAULT_HANDS, isHandId } from './hands';

const KEY = 'cj.profile';

function load(): PlayerProfile {
  const raw = readStore(KEY);
  if (raw) {
    try {
      return parseProfile(JSON.parse(raw));
    } catch {
      /* unreadable: start again */
    }
  }
  // First run with progression: whoever already plays with a hand keeps it, whatever it costs to unlock now.
  const p = newProfile();
  const equipped = readStore('cj.hands');
  if (equipped && isHandId(equipped) && equipped !== DEFAULT_HANDS) p.ownedHands = [equipped];
  return p;
}

let profile = load();
writeStore(KEY, JSON.stringify(profile));
/** What the last finished hand / stage earned (shown on the results panel). */
let lastAward: Award | null = null;
const subs = new Set<() => void>();
const subscribe = (cb: () => void) => {
  subs.add(cb);
  return () => subs.delete(cb);
};

function set(p: PlayerProfile): void {
  profile = p;
  writeStore(KEY, JSON.stringify(p));
  for (const s of subs) s();
}
// Two tabs: follow whichever wrote last, so one tab never overwrites the other's results with an old copy.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY || !e.newValue) return;
    try {
      profile = parseProfile(JSON.parse(e.newValue));
      for (const s of subs) s();
    } catch {
      /* ignore */
    }
  });
}

export const getProfile = (): PlayerProfile => profile;
export const useProfile = (): PlayerProfile => useSyncExternalStore(subscribe, getProfile, getProfile);
export const useLastAward = (): Award | null => useSyncExternalStore(subscribe, () => lastAward, () => lastAward);

export function record(r: GameResult): Award {
  const out = recordResult(profile, r);
  lastAward = out.award;
  set(out.profile);
  return out.award;
}
export function recordStage(game: GameId, venue: number, stage: number, id: string): StageRecorded {
  const out = completeStage(profile, game, venue, stage, id, new Date());
  if (lastAward && out.award.xp) {
    lastAward = { xp: lastAward.xp + out.award.xp, achievements: [...lastAward.achievements, ...out.award.achievements], challenges: [...lastAward.challenges, ...out.award.challenges] };
  } else if (out.award.xp) lastAward = out.award;
  set(out.profile);
  return out;
}
export function refillChips(minBet: number): void {
  const p = topUp(profile, minBet);
  if (p !== profile) set(p);
}
export const isHandUnlocked = (id: string): boolean => handUnlocked(profile, id);
