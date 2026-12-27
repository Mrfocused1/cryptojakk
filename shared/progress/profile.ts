// Player progression: XP, statistics, achievements, daily challenges, cosmetics and career state. Pure functions over plain
// JSON, so the same code can run in the browser today and on an account server later. Cosmetic only: nothing affects play.
import { type CareerProgress, type GameId, STAGE_COUNT, VENUES, stageUnlocked, trophyCount } from './career';

export const PROFILE_VERSION = 1;

export interface Uk7Stats {
  played: number;
  won: number;
  streak: number;
  best: number;
}
export interface Bj21Stats {
  rounds: number;
  won: number;
  lost: number;
  pushed: number;
  blackjacks: number;
  /** Most chips held at the free-play table. */
  bestChips: number;
}
export interface Trophy {
  game: GameId;
  venue: string;
  at: number;
}
export interface Daily {
  day: string;
  progress: Record<string, number>;
}

export interface PlayerProfile {
  v: number;
  xp: number;
  uk7: Uk7Stats;
  bj21: Bj21Stats;
  career: Record<GameId, CareerProgress>;
  trophies: Trophy[];
  achievements: Record<string, number>;
  daily: Daily;
  /** Free-play virtual chips. No value, never bought or cashed. */
  chips: number;
  /** Hands owned before unlocks existed: never taken away. */
  ownedHands: string[];
  /** Ids of results already counted, newest last (a reload must not pay twice). */
  counted: string[];
}

export const START_CHIPS = 1000;

export function newProfile(): PlayerProfile {
  return {
    v: PROFILE_VERSION,
    xp: 0,
    uk7: { played: 0, won: 0, streak: 0, best: 0 },
    bj21: { rounds: 0, won: 0, lost: 0, pushed: 0, blackjacks: 0, bestChips: START_CHIPS },
    career: { uk7: {}, bj21: {} },
    trophies: [],
    achievements: {},
    daily: { day: '', progress: {} },
    chips: START_CHIPS,
    ownedHands: [],
    counted: [],
  };
}

const count = (x: unknown, fallback = 0): number => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.floor(x) : fallback);
const obj = (x: unknown): Record<string, unknown> => (typeof x === 'object' && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : []);

/** Rebuild a profile from untrusted JSON: keep what is valid, default the rest. Never throws. */
export function parseProfile(raw: unknown): PlayerProfile {
  const o = obj(raw);
  const base = newProfile();
  const nums = <T extends object>(src: unknown, def: T): T => Object.fromEntries(Object.entries(def).map(([k, d]) => [k, count(obj(src)[k], d as number)])) as T;
  const career = (g: GameId): CareerProgress => {
    const src = obj(obj(o.career)[g]);
    const out: CareerProgress = {};
    for (const v of VENUES) {
      const n = Math.min(STAGE_COUNT, count(src[v.id]));
      if (n > 0) out[v.id] = n;
      if (n < STAGE_COUNT) break; // later venues cannot be open yet
    }
    return out;
  };
  const daily = obj(o.daily);
  return {
    v: PROFILE_VERSION,
    xp: count(o.xp),
    uk7: nums(o.uk7, base.uk7),
    bj21: nums(o.bj21, base.bj21),
    career: { uk7: career('uk7'), bj21: career('bj21') },
    trophies: (Array.isArray(o.trophies) ? o.trophies : []).map(obj).filter((t) => (t.game === 'uk7' || t.game === 'bj21') && VENUES.some((v) => v.id === t.venue)).map((t) => ({ game: t.game as GameId, venue: t.venue as string, at: count(t.at) })),
    achievements: Object.fromEntries(Object.entries(obj(o.achievements)).filter(([k, v]) => ACHIEVEMENTS.some((a) => a.id === k) && typeof v === 'number')) as Record<string, number>,
    daily: { day: typeof daily.day === 'string' ? daily.day : '', progress: Object.fromEntries(Object.entries(obj(daily.progress)).map(([k, v]) => [k, count(v)])) },
    chips: count(o.chips, START_CHIPS),
    ownedHands: strings(o.ownedHands),
    counted: strings(o.counted).slice(-COUNTED_CAP),
  };
}

// ---------------------------------------------------------------- levels

/** XP needed to go from `level` to the next. */
export const xpForLevel = (level: number): number => 100 + (level - 1) * 50;
export function levelOf(xp: number): { level: number; into: number; need: number } {
  let level = 1;
  let into = xp;
  while (into >= xpForLevel(level)) into -= xpForLevel(level++);
  return { level, into, need: xpForLevel(level) };
}

// ---------------------------------------------------------------- achievements / daily challenges

export interface Achievement {
  id: string;
  title: string;
  text: string;
  xp: number;
  done(p: PlayerProfile): boolean;
}
export const ACHIEVEMENTS: readonly Achievement[] = [
  { id: 'first-win', title: 'Off the Mark', text: 'Win a hand of UK7', xp: 50, done: (p) => p.uk7.won >= 1 },
  { id: 'streak-3', title: 'Hot Hand', text: 'Win 3 UK7 hands in a row', xp: 100, done: (p) => p.uk7.best >= 3 },
  { id: 'uk7-25', title: 'Card Sharp', text: 'Win 25 UK7 hands', xp: 250, done: (p) => p.uk7.won >= 25 },
  { id: 'first-21', title: 'Natural', text: 'Be dealt a Blackjack', xp: 50, done: (p) => p.bj21.blackjacks >= 1 },
  { id: 'bj-50', title: 'House Regular', text: 'Play 50 rounds of Blackjack 21', xp: 150, done: (p) => p.bj21.rounds >= 50 },
  { id: 'stack-2500', title: 'Tall Stack', text: 'Hold 2,500 virtual chips at the free table', xp: 150, done: (p) => p.bj21.bestChips >= 2500 },
  { id: 'both', title: 'Two Tables', text: 'Win at both games', xp: 100, done: (p) => p.uk7.won >= 1 && p.bj21.won >= 1 },
  { id: 'trophy', title: 'Silverware', text: 'Win a venue trophy', xp: 200, done: (p) => p.trophies.length >= 1 },
  { id: 'tour-uk7', title: 'UK7 World Champion', text: 'Finish the UK7 World Tour', xp: 1000, done: (p) => trophyCount(p.career.uk7) === VENUES.length },
  { id: 'tour-21', title: 'Blackjack 21 World Champion', text: 'Finish the Blackjack 21 World Tour', xp: 1000, done: (p) => trophyCount(p.career.bj21) === VENUES.length },
];

export interface Challenge {
  id: string;
  title: string;
  goal: number;
  xp: number;
}
const CHALLENGES: readonly Challenge[] = [
  { id: 'uk7-play', title: 'Play 3 hands of UK7', goal: 3, xp: 40 },
  { id: 'uk7-win', title: 'Win 2 hands of UK7', goal: 2, xp: 60 },
  { id: 'bj-play', title: 'Play 10 rounds of Blackjack 21', goal: 10, xp: 40 },
  { id: 'bj-win', title: 'Win 5 hands of Blackjack 21', goal: 5, xp: 60 },
  { id: 'career', title: 'Win a World Tour stage', goal: 1, xp: 80 },
  { id: 'bj-natural', title: 'Be dealt a Blackjack', goal: 1, xp: 60 },
];
/** Local calendar day, "2026-12-27". */
export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** The day's three challenges: one per pair, the same for everyone, no randomness needed. */
export function challengesFor(day: string): Challenge[] {
  let h = 0;
  for (const ch of day) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return [0, 1, 2].map((i) => CHALLENGES[i * 2 + ((h >> i) & 1)]);
}

// ---------------------------------------------------------------- recording results

const COUNTED_CAP = 60;

export type GameResult =
  | { game: 'uk7'; id: string; at: Date; won: boolean }
  /** One Blackjack 21 round. `chips` = free-play balance afterwards (omit for career tables). */
  | { game: 'bj21'; id: string; at: Date; won: number; lost: number; pushed: number; blackjacks: number; chips?: number };

export interface Award {
  xp: number;
  achievements: Achievement[];
  challenges: Challenge[];
}
export interface Recorded {
  profile: PlayerProfile;
  award: Award;
}

function bump(p: PlayerProfile, day: string, counts: Record<string, number>, award: Award): void {
  if (p.daily.day !== day) p.daily = { day, progress: {} };
  for (const c of challengesFor(day)) {
    const add = counts[c.id] ?? 0;
    const was = p.daily.progress[c.id] ?? 0;
    if (!add || was >= c.goal) continue;
    const now = Math.min(c.goal, was + add);
    p.daily.progress[c.id] = now;
    if (now === c.goal) {
      award.challenges.push(c);
      award.xp += c.xp;
    }
  }
}

function finish(p: PlayerProfile, at: Date, award: Award): Recorded {
  for (const a of ACHIEVEMENTS) {
    if (p.achievements[a.id] || !a.done(p)) continue;
    p.achievements[a.id] = at.getTime();
    award.achievements.push(a);
    award.xp += a.xp;
  }
  p.xp += award.xp;
  return { profile: p, award };
}
const nothing = (): Award => ({ xp: 0, achievements: [], challenges: [] });

/** Count one finished hand / round. The same `id` is only ever counted once. */
export function recordResult(profile: PlayerProfile, r: GameResult): Recorded {
  if (profile.counted.includes(r.id)) return { profile, award: nothing() };
  const p = structuredClone(profile);
  p.counted = [...p.counted, r.id].slice(-COUNTED_CAP);
  const award = nothing();
  if (r.game === 'uk7') {
    p.uk7.played++;
    p.uk7.streak = r.won ? p.uk7.streak + 1 : 0;
    p.uk7.best = Math.max(p.uk7.best, p.uk7.streak);
    if (r.won) p.uk7.won++;
    award.xp += r.won ? 30 : 10;
    bump(p, dayKey(r.at), { 'uk7-play': 1, 'uk7-win': r.won ? 1 : 0 }, award);
  } else {
    p.bj21.rounds++;
    p.bj21.won += r.won;
    p.bj21.lost += r.lost;
    p.bj21.pushed += r.pushed;
    p.bj21.blackjacks += r.blackjacks;
    if (r.chips !== undefined) {
      p.chips = r.chips;
      p.bj21.bestChips = Math.max(p.bj21.bestChips, r.chips);
    }
    award.xp += 3 + r.won * 5;
    bump(p, dayKey(r.at), { 'bj-play': 1, 'bj-win': r.won, 'bj-natural': r.blackjacks }, award);
  }
  return finish(p, r.at, award);
}

export interface StageRecorded extends Recorded {
  /** First completion of this stage. */
  fresh: boolean;
  /** The stage completed the venue. */
  trophy: boolean;
}
/** Record a won career stage. Locked stages are ignored; replays pay a little XP but unlock nothing. */
export function completeStage(profile: PlayerProfile, game: GameId, venue: number, stage: number, id: string, at: Date): StageRecorded {
  if (profile.counted.includes(id) || !VENUES[venue] || !stageUnlocked(profile.career[game], venue, stage)) {
    return { profile, award: nothing(), fresh: false, trophy: false };
  }
  const p = structuredClone(profile);
  p.counted = [...p.counted, id].slice(-COUNTED_CAP);
  const key = VENUES[venue].id;
  const fresh = (p.career[game][key] ?? 0) === stage;
  const award = nothing();
  award.xp += fresh ? 60 + venue * 20 + stage * 20 : 15;
  if (fresh) p.career[game][key] = stage + 1;
  const trophy = fresh && stage + 1 === STAGE_COUNT;
  if (trophy) p.trophies.push({ game, venue: key, at: at.getTime() });
  bump(p, dayKey(at), { career: 1 }, award);
  return { ...finish(p, at, award), fresh, trophy };
}

/** Free top-up when the free-play stack cannot cover the minimum bet. */
export function topUp(profile: PlayerProfile, minBet: number): PlayerProfile {
  return profile.chips >= minBet ? profile : { ...profile, chips: START_CHIPS };
}

// ---------------------------------------------------------------- cosmetics

export type Tier = 'Common' | 'Rare' | 'Epic' | 'Legendary' | 'Mythic';
export interface HandCosmetic {
  id: string;
  tier: Tier;
  about: string;
  /** Any one of these unlocks it; none = free from the start. */
  level?: number;
  trophies?: number;
}
export const HAND_COSMETICS: readonly HandCosmetic[] = [
  { id: 'tan-m', tier: 'Common', about: 'The classic card player.' },
  { id: 'toon', tier: 'Common', about: 'White gloves and big gestures.' },
  { id: 'scissor', tier: 'Common', about: 'Handle with care.' },
  { id: 'brute', tier: 'Rare', about: 'Subtlety is overrated.', level: 3, trophies: 1 },
  { id: 'skeleton', tier: 'Rare', about: 'Plays to the bone.', level: 5, trophies: 1 },
  { id: 'armor', tier: 'Epic', about: 'Black and gold plate, made for the big table.', level: 8, trophies: 2 },
  { id: 'cyber', tier: 'Epic', about: 'Machined fingers, zero tells.', level: 10, trophies: 3 },
  { id: 'iced', tier: 'Legendary', about: 'Every ring, every finger.', level: 14, trophies: 5 },
  { id: 'midas', tier: 'Legendary', about: 'Everything it deals turns to gold.', level: 18, trophies: 8 },
  { id: 'diamond', tier: 'Mythic', about: 'The flagship. Cut from a single stone.', level: 25, trophies: 12 },
];
export function handUnlocked(p: PlayerProfile, id: string): boolean {
  const c = HAND_COSMETICS.find((h) => h.id === id);
  if (!c || p.ownedHands.includes(id) || (c.level === undefined && c.trophies === undefined)) return true;
  return (c.level !== undefined && levelOf(p.xp).level >= c.level) || (c.trophies !== undefined && p.trophies.length >= c.trophies);
}
