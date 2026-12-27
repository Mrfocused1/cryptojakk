// World Tour: eight venues, three stages each, for both games. Data + pure helpers; the two campaigns never share progress.
import type { BotLevel } from '../ai';
import type { Level21 } from '../blackjack21';

export type GameId = 'uk7' | 'bj21';

export interface Venue {
  id: string;
  city: string;
  room: string;
  /** Felt / accent colours of the venue. */
  felt: string;
  accent: string;
  trophy: string;
}

export const VENUES: readonly Venue[] = [
  { id: 'london', city: 'London', room: 'The Riverside Rooms', felt: '#0c4a2c', accent: '#d9b45b', trophy: 'London Crown' },
  { id: 'paris', city: 'Paris', room: 'Salon des Lumières', felt: '#23366e', accent: '#e6c98a', trophy: 'Paris Lumière' },
  { id: 'monte-carlo', city: 'Monte Carlo', room: 'The Harbour Salon', felt: '#7a1f2b', accent: '#f0d9a0', trophy: 'Riviera Cup' },
  { id: 'las-vegas', city: 'Las Vegas', room: 'The Neon Mirage', felt: '#5a1c66', accent: '#ff9d3c', trophy: 'Desert Star' },
  { id: 'macau', city: 'Macau', room: 'The Lotus Hall', felt: '#8a2a12', accent: '#ffce5c', trophy: 'Golden Lotus' },
  { id: 'tokyo', city: 'Tokyo', room: 'The Skyline Lounge', felt: '#152a52', accent: '#ff6f91', trophy: 'Rising Blossom' },
  { id: 'dubai', city: 'Dubai', room: 'The Dune Pavilion', felt: '#6b4a1a', accent: '#ffe1a1', trophy: 'Desert Falcon' },
  { id: 'rio', city: 'Rio de Janeiro', room: 'The Carnival Terrace', felt: '#0b5a5c', accent: '#ffd23f', trophy: 'World Tour Trophy' },
];

export const STAGES = ['Qualifier', 'Semi-final', 'Final'] as const;
export const STAGE_COUNT = STAGES.length;

export interface Uk7Stage {
  opponents: number;
  level: BotLevel;
  handsToWin: 1 | 3;
  names: string[];
}
/** Regular faces of the tour; each venue draws its table from them in order. */
export const OPPONENTS = ['Marlowe', 'Colette', 'Bastien', 'Roxy', 'Mei', 'Kenji', 'Layla', 'Thiago', 'Imogen', 'Dante', 'Saffron', 'Viktor'] as const;

export function uk7Stage(venue: number, stage: number): Uk7Stage {
  const opponents = Math.min(5, 1 + stage + Math.floor(venue / 3));
  const difficulty = venue + stage;
  const level: BotLevel = difficulty <= 1 ? 'easy' : difficulty <= 5 ? 'moderate' : 'hard';
  // From Monte Carlo on, the final is a first-to-three match.
  const handsToWin = stage === 2 && venue >= 2 ? 3 : 1;
  return { opponents, level, handsToWin, names: Array.from({ length: opponents }, (_, i) => OPPONENTS[(venue + stage * 3 + i) % OPPONENTS.length]) };
}

export interface Bj21Stage {
  rounds: number;
  startChips: number;
  targetChips: number;
  minBet: number;
  maxBet: number;
  /** CPU players sharing the table (they do not compete with you). */
  companions: number;
  level: Level21;
}
/** Career 21 has its own objective: turn a fixed stake into the target before the rounds run out. */
export function bj21Stage(venue: number, stage: number): Bj21Stage {
  const startChips = 1000;
  const gain = 100 + venue * 40 + stage * 75;
  return { rounds: 12 - stage * 2, startChips, targetChips: startChips + Math.round(gain / 10) * 10, minBet: 10 + stage * 10, maxBet: 500, companions: stage, level: 'moderate' };
}

export type Outcome21 = 'playing' | 'won' | 'lost';
export function bj21Outcome(stage: Bj21Stage, roundsPlayed: number, chips: number): Outcome21 {
  if (chips >= stage.targetChips) return 'won';
  return roundsPlayed >= stage.rounds || chips < stage.minBet ? 'lost' : 'playing';
}

/** Stages completed per venue (0-3) for one game. */
export type CareerProgress = Record<string, number>;

export const venueDone = (p: CareerProgress, i: number): boolean => (p[VENUES[i]?.id] ?? 0) >= STAGE_COUNT;
export const venueUnlocked = (p: CareerProgress, i: number): boolean => i === 0 || venueDone(p, i - 1);
export function stageUnlocked(p: CareerProgress, venue: number, stage: number): boolean {
  return venueUnlocked(p, venue) && stage <= (p[VENUES[venue].id] ?? 0);
}
export const trophyCount = (p: CareerProgress): number => VENUES.filter((_, i) => venueDone(p, i)).length;

const RANKS = ['Rookie', 'Regular', 'Contender', 'High Flyer', 'Specialist', 'Expert', 'Master', 'Champion', 'Legend'] as const;
export const rankOf = (p: CareerProgress): string => RANKS[trophyCount(p)];
