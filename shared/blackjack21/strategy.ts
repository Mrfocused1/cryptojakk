// Basic strategy for the default table (6 decks, dealer stands on soft 17, double after split). Used by the CPU seats and
// by the Guide. It only ever sees the player's own hand and the dealer's face-up card.
import type { Rank, Rng } from '../engine/cards';
import { type Bj21Rules, type Options21, type ShoeCard, cardValue, handTotal } from './engine';

export type Move21 = 'hit' | 'stand' | 'double' | 'split';
export interface Advice {
  move: Move21;
  reason: string;
}

function wantsSplit(rank: Rank, up: number): boolean {
  switch (cardValue(rank)) {
    case 11:
    case 8:
      return true;
    case 9:
      return up <= 9 && up !== 7;
    case 7:
    case 3:
    case 2:
      return up <= 7;
    case 6:
      return up <= 6;
    case 4:
      return up === 5 || up === 6;
    default:
      return false; // tens and fives
  }
}

export function basicStrategy(cards: readonly Pick<ShoeCard, 'rank'>[], dealerUp: Rank, can: Options21): Advice {
  const up = cardValue(dealerUp);
  const upName = dealerUp === 'A' ? 'an Ace' : dealerUp === '8' ? 'an 8' : up === 10 ? 'a ten' : `a ${dealerUp}`;
  const weak = up <= 6;
  const { total, soft } = handTotal(cards);
  if (can.split && wantsSplit(cards[0].rank, up)) {
    return { move: 'split', reason: cards[0].rank === 'A' ? 'Always split Aces: each one starts a strong hand.' : cards[0].rank === '8' ? 'Always split 8s: 16 is the weakest total there is.' : `This pair is worth more as two hands against ${upName}.` };
  }
  if (soft) {
    const wantDouble = (total === 18 && up >= 3 && up <= 6) || (total === 17 && up >= 3 && up <= 6) || ((total === 16 || total === 15) && up >= 4 && up <= 6) || ((total === 14 || total === 13) && (up === 5 || up === 6));
    if (wantDouble && can.double) return { move: 'double', reason: `The Ace can't bust you, and the dealer is weak showing ${upName}.` };
    if (total >= 19 || (total === 18 && up <= 8)) return { move: 'stand', reason: `Soft ${total} is already strong against ${upName}.` };
    return { move: 'hit', reason: `One more card can't bust a soft ${total}.` };
  }
  if (can.double && ((total === 11 && up <= 10) || (total === 10 && up <= 9) || (total === 9 && up >= 3 && up <= 6))) {
    return { move: 'double', reason: `${total} is a great total to add one card to against ${upName}.` };
  }
  if (total >= 17) return { move: 'stand', reason: `Hitting ${total} busts too often.` };
  if (total >= 13 && weak) return { move: 'stand', reason: `The dealer shows ${upName} and may well bust. Let them.` };
  if (total === 12 && up >= 4 && weak) return { move: 'stand', reason: `The dealer shows ${upName} and may well bust. Let them.` };
  if (total <= 11) return { move: 'hit', reason: `You can't bust from ${total}.` };
  return { move: 'hit', reason: `${total} rarely beats a dealer showing ${upName}.` };
}

export type Level21 = 'easy' | 'moderate' | 'hard';

/** A CPU seat's move. Weaker levels ignore basic strategy some of the time and just play to 17. */
export function chooseMove21(cards: readonly ShoeCard[], dealerUp: Rank, can: Options21, level: Level21, rng: Rng): Move21 {
  const slip = level === 'easy' ? 0.5 : level === 'moderate' ? 0.12 : 0;
  if (rng() < slip) return handTotal(cards).total < 17 ? 'hit' : 'stand';
  return basicStrategy(cards, dealerUp, can).move;
}

/** A CPU seat's bet: a modest share of its chips, on the table's grid. 0 when it cannot afford the minimum. */
export function chooseBet21(chips: number, rules: Bj21Rules, rng: Rng): number {
  if (chips < rules.minBet) return 0;
  const want = Math.round((chips * (0.03 + rng() * 0.05)) / rules.betStep) * rules.betStep;
  const most = Math.floor(chips / rules.betStep) * rules.betStep;
  return Math.max(rules.minBet, Math.min(rules.maxBet, want, most));
}
