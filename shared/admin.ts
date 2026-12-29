// What the browser and the server say to each other about the admin page (HTTP, under /api).
import type { Avatar } from './protocol';

export type StatGame = 'uk7' | 'bj21';
export type Doing = 'menu' | StatGame;
/** One finished UK7 hand or Blackjack 21 round, played solo in the browser. */
export interface MatchReport {
  id: string;
  game: StatGame;
  at: number;
}
export const MAX_REPORTS = 50;

export interface OnlinePlayer {
  /** null: has opened the site but not picked a name yet */
  name: string | null;
  avatar: Avatar | null;
  doing: Doing;
}
export interface PeriodStats {
  signUps: number;
  uk7: number;
  bj21: number;
}
export interface PeriodRead extends PeriodStats {
  /** The same length of time just before; null when counting had not begun by then. */
  before: PeriodStats | null;
}
export type Period = 'today' | 'week' | 'month' | 'all';
export interface AdminStats {
  /** Shown without a passcode (ADMIN_OPEN): names are left out. */
  open?: boolean;
  at: number;
  /** when counting began */
  since: number;
  players: number;
  onlineCount: number;
  /** the latest 100 */
  online: OnlinePlayer[];
  periods: Record<Period, PeriodRead>;
}
