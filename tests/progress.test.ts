import { describe, expect, it } from 'vitest';
import { type PlayerProfile, HAND_COSMETICS, VENUES, bj21Outcome, bj21Stage, challengesFor, completeStage, handUnlocked, levelOf, newProfile, parseProfile, rankOf, recordResult, stageUnlocked, topUp, uk7Stage } from '../shared/progress';
import { DEFAULT_BJ21_RULES, apply21, chooseMove21, createTable, legalOptions } from '../shared/blackjack21';
import { seededRng } from './helpers';

const at = new Date(2026, 11, 27, 12);
const uk7 = (id: string, won: boolean) => ({ game: 'uk7' as const, id, at, won });

describe('progress', () => {
  it('counts a result once, tracks streaks and never mutates', () => {
    const p0 = newProfile();
    const a = recordResult(p0, uk7('h1', true));
    expect(p0).toEqual(newProfile());
    expect(recordResult(a.profile, uk7('h1', true)).profile).toBe(a.profile);
    const b = recordResult(a.profile, uk7('h2', true)).profile;
    const c = recordResult(b, uk7('h3', false)).profile;
    expect(c.uk7).toEqual({ played: 3, won: 2, streak: 0, best: 2 });
  });
  it('achievements are awarded once', () => {
    const a = recordResult(newProfile(), uk7('h1', true));
    expect(a.award.achievements.map((x) => x.id)).toEqual(['first-win']);
    expect(recordResult(a.profile, uk7('h2', true)).award.achievements).toEqual([]);
  });
  it('the two games keep separate statistics', () => {
    const p = recordResult(newProfile(), { game: 'bj21', id: 'r1', at, won: 1, lost: 0, pushed: 0, blackjacks: 1, chips: 1150 }).profile;
    expect(p.uk7.played).toBe(0);
    expect([p.bj21.won, p.chips]).toEqual([1, 1150]);
  });
  it('daily challenges: three a day, stable, reset the next day, paid once', () => {
    expect(challengesFor('2026-12-27')).toEqual(challengesFor('2026-12-27'));
    expect(challengesFor('2026-12-27')).toHaveLength(3);
    let p = newProfile();
    let paid = 0;
    for (let i = 0; i < 12; i++) {
      const r = recordResult(p, uk7(`d${i}`, true));
      p = r.profile;
      paid += r.award.challenges.length;
    }
    expect(paid).toBe(1);
    const next = recordResult(p, { ...uk7('n', true), at: new Date(2026, 11, 28) }).profile;
    expect(Math.max(...Object.values(next.daily.progress))).toBe(1);
  });
  it('levels', () => {
    expect(levelOf(0)).toEqual({ level: 1, into: 0, need: 100 });
    expect(levelOf(100).level).toBe(2);
    expect(levelOf(250).level).toBe(3);
  });
  it('survives corrupt saves', () => {
    for (const bad of [null, 5, [], 'x', { xp: -4, career: 7, trophies: [null, { game: 'x' }], counted: [3] }]) expect(parseProfile(bad)).toEqual(newProfile());
    const p = completeStage(newProfile(), 'uk7', 0, 0, 's', at).profile;
    expect(parseProfile(JSON.parse(JSON.stringify(p)))).toEqual(p);
    expect(parseProfile({ career: { uk7: { rio: 3 } } }).career.uk7).toEqual({});
  });
  it('tops up only an empty stack', () => {
    expect(topUp({ ...newProfile(), chips: 5 }, 10).chips).toBe(1000);
    expect(topUp({ ...newProfile(), chips: 10 }, 10).chips).toBe(10);
  });
});

describe('career', () => {
  it('unlocks in order, one trophy per venue, tracks kept apart, full tour = Legend', () => {
    let p: PlayerProfile = newProfile();
    expect(completeStage(p, 'uk7', 1, 0, 'x', at).fresh).toBe(false);
    expect(completeStage(p, 'uk7', 0, 2, 'x', at).fresh).toBe(false);
    VENUES.forEach((_, v) => {
      for (let s = 0; s < 3; s++) {
        const r = completeStage(p, 'uk7', v, s, `${v}-${s}`, at);
        expect([r.fresh, r.trophy]).toEqual([true, s === 2]);
        p = r.profile;
      }
    });
    expect(p.trophies).toHaveLength(8);
    expect(rankOf(p.career.uk7)).toBe('Legend');
    expect(rankOf(p.career.bj21)).toBe('Rookie');
    expect(stageUnlocked(p.career.bj21, 1, 0)).toBe(false);
    expect(completeStage(p, 'uk7', 7, 2, 'again', at)).toMatchObject({ fresh: false, trophy: false });
  });
  it('all 24 UK7 stages are playable and get harder', () => {
    VENUES.forEach((_, v) => [0, 1, 2].forEach((s) => {
      const x = uk7Stage(v, s);
      expect(x.opponents).toBeGreaterThanOrEqual(1);
      expect(x.opponents).toBeLessThanOrEqual(5);
      expect(new Set(x.names).size).toBe(x.opponents);
    }));
    expect(uk7Stage(0, 0)).toMatchObject({ opponents: 1, level: 'easy' });
    expect(uk7Stage(7, 2)).toMatchObject({ opponents: 5, level: 'hard', handsToWin: 3 });
  });
  it('every Blackjack 21 stage is winnable: the first is likely, the last is hard but fair', () => {
    const rate = (v: number, st: number) => {
      const r = seededRng(v * 10 + st + 1);
      const cfg = bj21Stage(v, st);
      let won = 0;
      const N = 400;
      for (let g = 0; g < N; g++) {
        let t = createTable([{ id: 'p', chips: cfg.startChips }], r, { ...DEFAULT_BJ21_RULES, minBet: cfg.minBet });
        const go = (a: Parameters<typeof apply21>[1]) => {
          const x = apply21(t, a, r);
          if (!x.ok) throw new Error(x.reason);
          t = x.state;
        };
        while (bj21Outcome(cfg, t.round, t.seats[0].chips) === 'playing') {
          const need = cfg.targetChips - t.seats[0].chips;
          go({ type: 'bet', seatId: 'p', amount: Math.max(cfg.minBet, Math.min(500, t.seats[0].chips - (t.seats[0].chips % 10), Math.ceil(need / 20) * 10)) });
          go({ type: 'deal' });
          while (t.phase === 'playing') go({ type: chooseMove21(t.seats[0].hands[t.turnHand].cards, t.dealer[0].rank, legalOptions(t, 'p'), 'hard', r), seatId: 'p' });
          while (t.phase === 'dealer') go({ type: 'dealerStep' });
          go({ type: 'nextRound' });
        }
        if (bj21Outcome(cfg, t.round, t.seats[0].chips) === 'won') won++;
      }
      return won / N;
    };
    const first = rate(0, 0);
    const last = rate(7, 2);
    console.log('bj21 career win rates', first, last);
    expect(first).toBeGreaterThan(0.55);
    expect(last).toBeGreaterThan(0.2);
    expect(last).toBeLessThan(first);
  });
});

describe('cosmetics', () => {
  it('starters are free, others need a level or trophies, already-owned hands stay', () => {
    const p = newProfile();
    expect(HAND_COSMETICS.filter((h) => handUnlocked(p, h.id)).map((h) => h.id)).toEqual(['tan-m', 'toon', 'scissor']);
    expect(handUnlocked({ ...p, ownedHands: ['diamond'] }, 'diamond')).toBe(true);
    expect(handUnlocked({ ...p, xp: 1e6 }, 'diamond')).toBe(true);
  });
});
