// Rule changes from the 2026-12-27 PRD, plus the CPU difficulty levels.
import { describe, expect, it } from 'vitest';
import { chooseBotAction, sampleState, type BotLevel } from '../shared/ai';
import { type Action, applyAction, createGame, toPlayerView } from '../shared/engine';
import { act, assertConserved, ok, play, scenario, seededRng, topId } from './helpers';

describe('red Jack into either red 10', () => {
  const s = (hand: string[]) => scenario({ hands: { A: [...hand, '3C'], B: ['4C', '5C'] }, top: '4H', turn: 'A' });
  it('crosses suits', () => expect(topId(ok(play(s(['JH', '10D']), 'A', ['JH', '10D'])).state)).toBe('10D'));
  it('still runs in its own suit', () => expect(play(s(['JH', '10H']), 'A', ['JH', '10H']).ok).toBe(true));
  it('not a black 10, and not a red 10 up to the other red Jack', () => {
    expect(play(s(['JH', '10S']), 'A', ['JH', '10S'])).toMatchObject({ code: 'BAD_SEQUENCE' });
    expect(play(s(['10H', 'JD']), 'A', ['10H', 'JD'])).toMatchObject({ code: 'BAD_SEQUENCE' });
  });
  it('black Jacks gain nothing', () => {
    const t = scenario({ hands: { A: ['JS', '10C', '3H'], B: ['4C', '5C'] }, top: '4S', turn: 'A' });
    expect(play(t, 'A', ['JS', '10C'])).toMatchObject({ code: 'BAD_SEQUENCE' });
  });
});

describe('reshuffle keeps the last round', () => {
  it('leaves one card per active seat on the pile', () => {
    const t = scenario({ hands: { A: ['3C'], B: ['4C'], C: ['5C'] }, top: '9H', under: ['6H', '7H', '8H'], turn: 'A', rest: 'discard' });
    const r = ok(act(t, { type: 'draw', playerId: 'A' })).state;
    expect(r.discard.map((c) => c.id)).toEqual(['7H', '8H', '9H']);
    assertConserved(r);
  });
  it('a pile shorter than a round recycles all but the top card', () => {
    const t = scenario({ hands: { A: ['3C'], B: ['4C'], C: ['5C'] }, top: '9H', under: ['6H', '7H'], turn: 'A', rest: 'none' });
    const r = ok(act(t, { type: 'draw', playerId: 'A' })).state;
    expect(r.discard.map((c) => c.id)).toEqual(['9H']);
  });
});

function duel(a: BotLevel, b: BotLevel, games: number, seed: number): number {
  const rng = seededRng(seed);
  let wins = 0;
  for (let g = 0; g < games; g++) {
    let s = createGame(['A', 'B'], undefined, rng);
    for (let t = 0; !s.handOver; t++) {
      if (t > 3100) throw new Error('stalled');
      const pid = s.players[s.turn];
      const level = pid === 'A' ? a : b;
      const m = chooseBotAction(toPlayerView(s, pid), { declareJakk: rng() < (level === 'easy' ? 0.5 : 0.9), level, rng });
      const r = applyAction(s, { ...m!, playerId: pid } as Action, rng);
      if (!r.ok) throw new Error(`${level}: ${r.code} ${r.reason}`);
      s = r.state;
    }
    assertConserved(s);
    if (s.winner === 'A') wins++;
  }
  return wins / games;
}

describe('CPU levels', () => {
  it('moderate beats easy', () => expect(duel('moderate', 'easy', 200, 5)).toBeGreaterThan(0.6));
  it('hard holds its own against moderate, always legally', () => expect(duel('hard', 'moderate', 60, 6)).toBeGreaterThan(0.45));
  it('hard only samples: public counts match, own hand kept, real hidden cards ignored', () => {
    const s = createGame(['A', 'B', 'C'], undefined, seededRng(8));
    const v = toPlayerView(s, 'A');
    const x = sampleState(v, seededRng(1));
    assertConserved(x);
    expect(x.hands.A).toEqual(s.hands.A);
    expect(x.hands.B).toHaveLength(7);
    expect(x.hands.B).not.toEqual(s.hands.B);
  });
});
