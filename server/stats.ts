// The numbers behind the admin page. Counts live in a small SQLite file (built into Node); who is online is only ever in
// memory. Players are stored as a one-way id and two dates: no names, no tokens.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AdminStats, Doing, MatchReport, OnlinePlayer, PeriodRead, PeriodStats, StatGame } from '../shared/admin';

/** Clients beat every 30 s; miss two and you are gone. */
export const ONLINE_MS = 75_000;
const DAY = 86_400_000;
const MAX_ONLINE = 20_000;

export class Stats {
  private readonly db: DatabaseSync;
  private readonly online = new Map<string, OnlinePlayer & { seen: number }>();

  constructor(file = ':memory:', private readonly now: () => number = Date.now) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS players (id TEXT PRIMARY KEY, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS matches (id TEXT PRIMARY KEY, game TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS players_first ON players (first_seen);
      CREATE INDEX IF NOT EXISTS matches_at ON matches (at);
    `);
    this.db.prepare("INSERT OR IGNORE INTO meta VALUES ('since', ?)").run(this.now());
  }

  /** A browser says it is here. It counts as a player once it has a name or has played. */
  beat(playerId: string, who: { name: string | null; avatar: OnlinePlayer['avatar']; doing: Doing }, matches: MatchReport[] = []): void {
    const now = this.now();
    this.online.delete(playerId);
    if (this.online.size >= MAX_ONLINE) this.prune();
    if (this.online.size < MAX_ONLINE) this.online.set(playerId, { ...who, seen: now });
    if (who.name || who.doing !== 'menu' || matches.length) {
      this.db.prepare('INSERT INTO players VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET last_seen = excluded.last_seen').run(playerId, now, now);
    }
    // A game finished offline arrives late: keep its own time, within reason.
    for (const m of matches) this.addMatch(`${playerId}:${m.id}`, m.game, Math.min(now, Math.max(now - 7 * DAY, m.at)));
  }

  /** Same id twice counts once, so a client may safely resend. */
  addMatch(id: string = randomUUID(), game: StatGame = 'uk7', at = this.now()): void {
    this.db.prepare('INSERT OR IGNORE INTO matches VALUES (?, ?, ?)').run(id, game, at);
  }

  private prune(): void {
    const cut = this.now() - ONLINE_MS;
    for (const [id, p] of this.online) if (p.seen < cut) this.online.delete(id);
  }

  private count(sql: string, ...args: Array<string | number>): number {
    return Number((this.db.prepare(sql).get(...args) as { n: number }).n);
  }

  private period(from: number, to = Number.MAX_SAFE_INTEGER): PeriodStats {
    const games = (g: StatGame) => this.count('SELECT COUNT(*) AS n FROM matches WHERE game = ? AND at >= ? AND at < ?', g, from, to);
    return { signUps: this.count('SELECT COUNT(*) AS n FROM players WHERE first_seen >= ? AND first_seen < ?', from, to), uk7: games('uk7'), bj21: games('bj21') };
  }

  /** `dayStart` is midnight where the reader is, so "today" means their today. */
  read(dayStart: number): AdminStats {
    this.prune();
    const since = this.count("SELECT value AS n FROM meta WHERE key = 'since'");
    /** The last `days` days including today, beside the `days` before them. */
    const last = (days: number): PeriodRead => {
      const from = dayStart - (days - 1) * DAY;
      const start = from - days * DAY;
      return { ...this.period(from), before: since < start + DAY ? this.period(start, from) : null };
    };
    return {
      at: this.now(),
      since,
      players: this.count('SELECT COUNT(*) AS n FROM players'),
      onlineCount: this.online.size,
      // newest first, people with a name before those without
      online: [...this.online.values()].reverse().sort((a, b) => Number(!a.name) - Number(!b.name)).slice(0, 100).map(({ name, avatar, doing }) => ({ name, avatar, doing })),
      periods: { today: last(1), week: last(7), month: last(30), all: { ...this.period(0), before: null } },
    };
  }

  close(): void {
    this.db.close();
  }
}

const SESSION_MS = 12 * 60 * 60_000;
const same = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

/** One shared passcode. A session is a signed expiry time, so it survives a restart and dies with the passcode. */
export class AdminGate {
  private fails: number[] = [];
  constructor(private readonly passcode: string | undefined, private readonly now: () => number = Date.now) {}

  get enabled(): boolean {
    return !!this.passcode && this.passcode.length >= 8;
  }
  private sign(exp: number): string {
    return `${exp}.${createHmac('sha256', this.passcode!).update(`crypto-jakk-admin:${exp}`).digest('base64url')}`;
  }
  /** Ten wrong tries in 15 minutes closes sign-in until they age out. */
  login(passcode: unknown): { token: string } | 'wrong' | 'locked' {
    const now = this.now();
    this.fails = this.fails.filter((t) => t > now - 15 * 60_000);
    if (this.fails.length >= 10) return 'locked';
    if (typeof passcode === 'string' && same(passcode, this.passcode!)) return { token: this.sign(now + SESSION_MS) };
    this.fails.push(now);
    return 'wrong';
  }
  check(token: string): boolean {
    const exp = Number(token.split('.')[0]);
    return this.enabled && Number.isSafeInteger(exp) && exp > this.now() && same(token, this.sign(exp));
  }
}
