import { describe, expect, it } from 'vitest';
import { type Action21, type State21, DEFAULT_BJ21_RULES, apply21, basicStrategy, betError, chooseBet21, chooseMove21, createTable, handTotal, isNatural, legalOptions, toView21 } from '../shared/blackjack21';
import type { Rank } from '../shared/engine';
import { seededRng } from './helpers';

const rng = seededRng(3);
const cards = (...r: string[]) => r.map((rank) => ({ rank: rank as Rank }));
/** Table whose next cards are `order` (one player: p, dealer, p, dealer hole, then draws). */
function rigged(order: string[], chips = 1000, rules = {}): State21 {
  const s = createTable([{ id: 'p', chips }], seededRng(1), { ...DEFAULT_BJ21_RULES, ...rules });
  const top = order.map((r, i) => ({ id: `${r}x${i}`, rank: r as Rank, suit: 'S' as const })).reverse();
  return { ...s, shoe: [...s.shoe, ...top] };
}
function run(s: State21, ...actions: Action21[]): State21 {
  for (const a of actions) {
    const r = apply21(s, a, rng);
    if (!r.ok) throw new Error(`${a.type}: ${r.code} ${r.reason}`);
    s = r.state;
  }
  return s;
}
function dealer(s: State21): State21 {
  while (s.phase === 'dealer') s = run(s, { type: 'dealerStep' });
  return s;
}
const start = (order: string[], bet = 100, chips = 1000, rules = {}) => run(rigged(order, chips, rules), { type: 'bet', seatId: 'p', amount: bet }, { type: 'deal' });
const p = (type: 'hit' | 'stand' | 'double' | 'split'): Action21 => ({ type, seatId: 'p' });

describe('Blackjack 21: totals', () => {
  it.each([
    [['A', '6'], 17, true],
    [['A', '6', '10'], 17, false],
    [['A', 'A'], 12, true],
    [['A', 'A', '9'], 21, true],
    [['A', 'A', 'A', 'K', '8'], 21, false],
    [['K', 'Q', '2'], 22, false],
    [['A', 'K'], 21, true],
  ])('%j = %i (soft %s)', (r, total, soft) => expect(handTotal(cards(...r))).toEqual({ total, soft }));
  it('only a two-card, unsplit 21 is a natural', () => {
    expect(isNatural(cards('A', 'K'))).toBe(true);
    expect(isNatural(cards('A', 'K'), true)).toBe(false);
    expect(isNatural(cards('7', '7', '7'))).toBe(false);
  });
});

describe('Blackjack 21: settlement', () => {
  const end = (order: string[], ...a: Action21[]) => dealer(run(start(order), ...a)).seats[0];
  it('natural pays 3:2 without a decision', () => {
    const s = end(['A', '9', 'K', '9']);
    expect([s.hands[0].result, s.chips]).toEqual(['blackjack', 1150]);
  });
  it('natural against dealer natural pushes', () => {
    const s = end(['A', 'A', 'K', 'K']);
    expect([s.hands[0].result, s.chips]).toEqual(['push', 1000]);
  });
  it('dealer natural ends the round before anyone acts and beats 20', () => {
    const t = start(['K', 'A', 'K', 'K']);
    expect(t.phase).toBe('dealer');
    expect(dealer(t).seats[0].chips).toBe(900);
  });
  it('win, push, lose', () => {
    expect(end(['K', '9', 'K', 'K'], p('stand')).chips).toBe(1100);
    expect(end(['K', 'K', '9', '9'], p('stand')).chips).toBe(1000);
    expect(end(['K', 'K', '8', '9'], p('stand')).chips).toBe(900);
  });
  it('a bust loses even though the dealer would have bust; the dealer does not draw', () => {
    const t = dealer(run(start(['K', '6', '6', 'K', 'K', 'K']), p('hit')));
    expect(t.seats[0].hands[0].result).toBe('bust');
    expect(t.dealer).toHaveLength(2);
    expect(t.seats[0].chips).toBe(900);
  });
  it('dealer bust pays everyone standing', () => expect(end(['K', '6', '3', 'K', 'K'], p('stand')).chips).toBe(1100));
});

describe('Blackjack 21: dealer policy', () => {
  it('stands on soft 17 by default, hits it when configured', () => {
    expect(dealer(run(start(['K', 'A', '8', '6', '5']), p('stand'))).dealer).toHaveLength(2);
    expect(dealer(run(start(['K', 'A', '8', '6', '3'], 100, 1000, { dealerHitsSoft17: true }), p('stand'))).dealer).toHaveLength(3);
  });
  it('draws to 17', () => expect(dealer(run(start(['K', '2', '8', '3', '4', '5', '3']), p('stand'))).dealer.map((c) => c.rank)).toEqual(['2', '3', '4', '5', '3']));
});

describe('Blackjack 21: double and split', () => {
  it('double takes exactly one card and doubles the stake', () => {
    const t = run(start(['6', '6', '5', 'K', '10', '9']), p('double'));
    expect(t.phase).toBe('dealer');
    expect(t.seats[0]).toMatchObject({ chips: 800, hands: [{ bet: 200, doubled: true }] });
    expect(dealer(t).seats[0].chips).toBe(1200);
  });
  it('no double after a hit, or without the chips', () => {
    expect(legalOptions(run(start(['2', '6', '3', 'K', '2']), p('hit')), 'p').double).toBe(false);
    expect(legalOptions(start(['6', '6', '5', 'K'], 100, 150), 'p')).toMatchObject({ double: false, hit: true });
  });
  it('splits equal values, plays both hands, allows double after split', () => {
    let t = run(start(['8', '6', '8', 'K', '3', 'K', '10', '9']), p('split'));
    expect(t.seats[0].hands.map((h) => h.cards.map((c) => c.rank))).toEqual([['8', '3'], ['8', 'K']]);
    expect(legalOptions(t, 'p').double).toBe(true);
    t = dealer(run(t, p('double'), p('stand')));
    expect(t.seats[0].chips).toBe(1300); // dealer 25: 200 + 100 won
  });
  it('split Aces get one card each, are not naturals and end the turn', () => {
    const t = run(start(['A', '6', 'A', 'K', 'K', '5', '5']), p('split'));
    expect(t.phase).toBe('dealer');
    const seat = dealer(t).seats[0]; // dealer 21
    expect(seat.hands.map((h) => h.result)).toEqual(['push', 'lose']);
  });
  it('stops at four hands', () => {
    const t = run(start(['8', '6', '8', 'K', '8', '8', '8', '8', '8', '8']), p('split'), p('split'), p('split'));
    expect(t.seats[0].hands).toHaveLength(4);
    expect(legalOptions(t, 'p').split).toBe(false);
  });
  it('refuses unequal cards', () => expect(apply21(start(['8', '6', '9', 'K']), p('split'), rng)).toMatchObject({ ok: false, code: 'NOT_ALLOWED' }));
});

describe('Blackjack 21: table', () => {
  it('validates bets', () => {
    const R = DEFAULT_BJ21_RULES;
    expect([5, 15, 510, 1.5, -10, NaN].map((x) => betError(R, 9999, x)).every(Boolean)).toBe(true);
    expect(betError(R, 50, 60)).toBeTruthy();
    expect(betError(R, 50, 50)).toBeNull();
    expect(apply21(rigged([]), { type: 'deal' }, rng)).toMatchObject({ code: 'NO_BETS' });
  });
  it('rejects out-of-turn and out-of-phase actions without changing state', () => {
    const t = start(['8', '6', '9', 'K']);
    const before = JSON.stringify(t);
    expect(apply21(t, { type: 'hit', seatId: 'zz' }, rng)).toMatchObject({ code: 'UNKNOWN_SEAT' });
    expect(apply21(t, { type: 'bet', seatId: 'p', amount: 10 }, rng)).toMatchObject({ code: 'WRONG_PHASE' });
    run(t, p('hit'));
    expect(JSON.stringify(t)).toBe(before);
  });
  it('hides the hole card and the shoe until the reveal', () => {
    const t = run(start(['8', '6', '9', 'K']), p('stand'));
    expect(toView21(t).dealer[1]).toBeNull();
    expect('shoe' in toView21(t)).toBe(false);
    expect(toView21(run(t, { type: 'dealerStep' })).dealer[1]).toMatchObject({ rank: 'K' });
  });
  it('4000 simulated rounds: unique cards, chips always balance, never stalls, basic strategy near break-even', () => {
    const r = seededRng(99);
    let s = createTable([{ id: 'a', chips: 1e7 }, { id: 'b', chips: 1e7 }, { id: 'c', chips: 1e7 }], r);
    let staked = 0;
    const go = (a: Action21) => {
      const x = apply21(s, a, r);
      if (!x.ok) throw new Error(`${a.type} ${x.reason}`);
      s = x.state;
    };
    for (let i = 0; i < 4000; i++) {
      for (const x of s.seats) go({ type: 'bet', seatId: x.id, amount: 100 });
      const before = s.seats.map((x) => x.chips);
      go({ type: 'deal' });
      for (let guard = 0; s.phase === 'playing'; guard++) {
        if (guard > 80) throw new Error('stalled');
        const seat = s.seats[s.turnSeat];
        go({ type: chooseMove21(seat.hands[s.turnHand].cards, s.dealer[0].rank, legalOptions(s, seat.id), 'hard', r), seatId: seat.id });
      }
      while (s.phase === 'dealer') go({ type: 'dealerStep' });
      const ids = [...s.shoe, ...s.dealer, ...s.seats.flatMap((x) => x.hands.flatMap((h) => h.cards))].map((c) => c.id);
      expect(new Set(ids).size).toBe(ids.length);
      s.seats.forEach((x, k) => {
        const bet = x.hands.reduce((n, h) => n + h.bet, 0);
        staked += bet;
        expect(x.chips).toBe(before[k] - bet + x.hands.reduce((n, h) => n + h.payout, 0));
      });
      go({ type: 'nextRound' });
    }
    const edge = (s.seats.reduce((n, x) => n + x.chips, 0) - 3e7) / staked;
    expect(edge).toBeGreaterThan(-0.035);
    expect(edge).toBeLessThan(0.025);
  });
});

describe('Blackjack 21: strategy', () => {
  const all = { hit: true, stand: true, double: true, split: true };
  it.each([
    [['8', '8'], 'K', 'split'], [['K', 'K'], '6', 'stand'], [['5', '5'], '6', 'double'], [['6', '5'], '6', 'double'],
    [['K', '6'], '7', 'hit'], [['K', '6'], '6', 'stand'], [['K', '2'], '2', 'hit'], [['A', '7'], '9', 'hit'], [['A', '7'], '2', 'stand'],
  ])('%j vs %s: %s', (h, up, move) => expect(basicStrategy(cards(...h), up as Rank, { ...all, split: h[0] === h[1] }).move).toBe(move));
  it('never recommends an unavailable move', () => expect(basicStrategy(cards('8', '8'), '6', { ...all, split: false, double: false }).move).toBe('stand'));
  it('CPU bets are always legal', () => {
    for (let c = 0; c < 900; c += 7) expect(betError(DEFAULT_BJ21_RULES, c, chooseBet21(c, DEFAULT_BJ21_RULES, rng))).toBeNull();
  });
});
