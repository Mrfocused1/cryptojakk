// Blackjack 21 rules engine: dealer-based, virtual chips only. Pure and deterministic (rng injected), no DOM/Node imports.
// Shares ONLY the card primitives with the UK7 engine; no rules are shared.
import { type Card, type Rank, type Rng, buildDeck, shuffle } from '../engine/cards';

/** A card in a multi-deck shoe. `id` is unique in the shoe ("7H#3"). */
export interface ShoeCard extends Card {}

export interface Bj21Rules {
  decks: number;
  /** Reshuffle before a deal once fewer than this fraction of the shoe is left. */
  reshuffleAt: number;
  /** true: the dealer draws on soft 17. */
  dealerHitsSoft17: boolean;
  /** Natural Blackjack pays num:den. */
  blackjackPays: readonly [number, number];
  /** Hands one seat may hold after splitting. */
  maxHands: number;
  doubleAfterSplit: boolean;
  /** Split Aces get one card each and stand. They are never re-split. */
  oneCardOnSplitAces: boolean;
  minBet: number;
  maxBet: number;
  /** Bets are multiples of this, so a 3:2 payout is always whole chips. */
  betStep: number;
  maxSeats: number;
}

/** Proposed house rules, pending the owner's approval (docs/BLACKJACK21.md). Insurance and surrender are not offered. */
export const DEFAULT_BJ21_RULES: Bj21Rules = {
  decks: 6,
  reshuffleAt: 0.25,
  dealerHitsSoft17: false,
  blackjackPays: [3, 2],
  maxHands: 4,
  doubleAfterSplit: true,
  oneCardOnSplitAces: true,
  minBet: 10,
  maxBet: 500,
  betStep: 10,
  maxSeats: 5,
};

export type HandResult = 'blackjack' | 'win' | 'push' | 'lose' | 'bust';

export interface SeatHand {
  cards: ShoeCard[];
  bet: number;
  doubled: boolean;
  fromSplit: boolean;
  /** No further action possible or wanted. */
  done: boolean;
  result: HandResult | null;
  /** Chips returned at settlement, stake included (0 = lost). */
  payout: number;
}

export interface Seat21 {
  id: string;
  /** Chips not on the table. */
  chips: number;
  /** Bet placed for the coming round (0 = sitting out). */
  bet: number;
  hands: SeatHand[];
}

export type Phase21 = 'betting' | 'playing' | 'dealer' | 'settled';

/** FULL state. The hole card and the shoe are secret: send clients `toView21` only. */
export interface State21 {
  version: number;
  rules: Bj21Rules;
  phase: Phase21;
  shoe: ShoeCard[];
  seats: Seat21[];
  dealer: ShoeCard[];
  /** The dealer's second card is face up. */
  revealed: boolean;
  turnSeat: number;
  turnHand: number;
  round: number;
  /** The shoe was reshuffled for this round. */
  shuffled: boolean;
}

export type Action21 =
  | { type: 'bet'; seatId: string; amount: number }
  /** Everyone who wants to play has bet: deal the round. */
  | { type: 'deal' }
  | { type: 'hit' | 'stand' | 'double' | 'split'; seatId: string }
  /** Phase 'dealer': one dealer step (turn the hole card, draw one card, or settle). */
  | { type: 'dealerStep' }
  | { type: 'nextRound' };

export type Reject21 = 'WRONG_PHASE' | 'UNKNOWN_SEAT' | 'BAD_BET' | 'NO_BETS' | 'NOT_YOUR_TURN' | 'NOT_ALLOWED' | 'INVALID_ACTION';
export type Result21 = { ok: true; state: State21 } | { ok: false; code: Reject21; reason: string };

// ---------------------------------------------------------------- hand values

export function cardValue(rank: Rank): number {
  if (rank === 'A') return 11;
  return rank === 'J' || rank === 'Q' || rank === 'K' ? 10 : Number(rank);
}

export interface Total {
  total: number;
  /** An Ace is currently counted as 11. */
  soft: boolean;
}

export function handTotal(cards: readonly Pick<Card, 'rank'>[]): Total {
  let total = 0;
  let elevens = 0;
  for (const c of cards) {
    total += cardValue(c.rank);
    if (c.rank === 'A') elevens++;
  }
  while (total > 21 && elevens > 0) {
    total -= 10;
    elevens--;
  }
  return { total, soft: elevens > 0 };
}

/** Two-card 21. A 21 made after a split is an ordinary 21. */
export function isNatural(cards: readonly Pick<Card, 'rank'>[], fromSplit = false): boolean {
  return !fromSplit && cards.length === 2 && handTotal(cards).total === 21;
}

// ---------------------------------------------------------------- shoe / setup

export function buildShoe(decks: number, rng: Rng): ShoeCard[] {
  const cards: ShoeCard[] = [];
  for (let d = 0; d < decks; d++) for (const c of buildDeck()) cards.push({ id: `${c.id}#${d}`, rank: c.rank, suit: c.suit });
  return shuffle(cards, rng);
}

export function createTable(seats: ReadonlyArray<{ id: string; chips: number }>, rng: Rng, rules: Bj21Rules = DEFAULT_BJ21_RULES): State21 {
  if (seats.length < 1 || seats.length > rules.maxSeats) throw new Error(`Need 1-${rules.maxSeats} seats`);
  if (new Set(seats.map((s) => s.id)).size !== seats.length) throw new Error('Duplicate seat ids');
  return {
    version: 0,
    rules,
    phase: 'betting',
    shoe: buildShoe(rules.decks, rng),
    seats: seats.map((s) => ({ id: s.id, chips: s.chips, bet: 0, hands: [] })),
    dealer: [],
    revealed: false,
    turnSeat: -1,
    turnHand: 0,
    round: 0,
    shuffled: true,
  };
}

// ---------------------------------------------------------------- legality

export interface Options21 {
  hit: boolean;
  stand: boolean;
  double: boolean;
  split: boolean;
}
const NONE: Options21 = { hit: false, stand: false, double: false, split: false };

/** What a seat may do right now. */
export function legalOptions(s: Pick<State21, 'phase' | 'seats' | 'turnSeat' | 'turnHand' | 'rules'>, seatId: string): Options21 {
  const seat = s.seats[s.turnSeat];
  if (s.phase !== 'playing' || !seat || seat.id !== seatId) return NONE;
  const h = seat.hands[s.turnHand];
  if (!h || h.done) return NONE;
  const pair = h.cards.length === 2;
  const affordable = seat.chips >= h.bet;
  return {
    hit: true,
    stand: true,
    double: pair && affordable && (!h.fromSplit || s.rules.doubleAfterSplit),
    split:
      pair &&
      affordable &&
      seat.hands.length < s.rules.maxHands &&
      cardValue(h.cards[0].rank) === cardValue(h.cards[1].rank) &&
      !(h.fromSplit && h.cards[0].rank === 'A'),
  };
}

export function betError(rules: Bj21Rules, chips: number, amount: number): string | null {
  if (!Number.isInteger(amount) || amount < 0) return 'Enter a whole number of chips';
  if (amount === 0) return null;
  if (amount % rules.betStep !== 0) return `Bets go up in steps of ${rules.betStep}`;
  if (amount < rules.minBet) return `The minimum bet is ${rules.minBet}`;
  if (amount > rules.maxBet) return `The maximum bet is ${rules.maxBet}`;
  if (amount > chips) return "You don't have that many chips";
  return null;
}

// ---------------------------------------------------------------- transitions

const no = (code: Reject21, reason: string): Result21 => ({ ok: false, code, reason });

function clone(s: State21): State21 {
  return {
    ...s,
    version: s.version + 1,
    shoe: s.shoe.slice(),
    dealer: s.dealer.slice(),
    seats: s.seats.map((x) => ({ ...x, hands: x.hands.map((h) => ({ ...h, cards: h.cards.slice() })) })),
  };
}

const newHand = (cards: ShoeCard[], bet: number, fromSplit: boolean): SeatHand => ({ cards, bet, doubled: false, fromSplit, done: false, result: null, payout: 0 });

/** Draw a card, rebuilding an (extremely unlikely) empty shoe from the cards that are not on the table. */
function draw(s: State21, rng: Rng): ShoeCard {
  if (s.shoe.length === 0) {
    const live = new Set([...s.dealer, ...s.seats.flatMap((x) => x.hands.flatMap((h) => h.cards))].map((c) => c.id));
    s.shoe = buildShoe(s.rules.decks, rng).filter((c) => !live.has(c.id));
  }
  return s.shoe.pop()!;
}

/** Point the turn at the next hand that still needs a decision, or hand over to the dealer. */
function advance(s: State21): void {
  for (let i = Math.max(0, s.turnSeat); i < s.seats.length; i++) {
    const k = s.seats[i].hands.findIndex((h) => !h.done);
    if (k >= 0) {
      s.turnSeat = i;
      s.turnHand = k;
      return;
    }
  }
  s.turnSeat = -1;
  s.turnHand = 0;
  s.phase = 'dealer';
}

function closeIfFinished(h: SeatHand): void {
  if (handTotal(h.cards).total >= 21) h.done = true;
}

/** Does the dealer still have to draw? (Not when every hand is already decided.) */
function dealerMustDraw(s: State21): boolean {
  const live = s.seats.some((x) => x.hands.some((h) => handTotal(h.cards).total <= 21 && !isNatural(h.cards, h.fromSplit)));
  if (!live) return false;
  const { total, soft } = handTotal(s.dealer);
  return total < 17 || (total === 17 && soft && s.rules.dealerHitsSoft17);
}

function settle(s: State21): void {
  const dealer = handTotal(s.dealer).total;
  const dealerNatural = isNatural(s.dealer);
  const [num, den] = s.rules.blackjackPays;
  for (const seat of s.seats) {
    for (const h of seat.hands) {
      const { total } = handTotal(h.cards);
      const natural = isNatural(h.cards, h.fromSplit);
      if (total > 21) h.result = 'bust';
      else if (natural && !dealerNatural) h.result = 'blackjack';
      else if (dealerNatural && !natural) h.result = 'lose';
      else if (dealer > 21 || total > dealer) h.result = 'win';
      else h.result = total === dealer ? 'push' : 'lose';
      h.payout = h.result === 'blackjack' ? h.bet + Math.floor((h.bet * num) / den) : h.result === 'win' ? h.bet * 2 : h.result === 'push' ? h.bet : 0;
      seat.chips += h.payout;
    }
  }
  s.phase = 'settled';
}

/** Apply one action. Never throws on player input and never mutates `state`. */
export function apply21(state: State21, action: Action21, rng: Rng): Result21 {
  switch (action?.type) {
    case 'bet': {
      if (state.phase !== 'betting') return no('WRONG_PHASE', 'Bets are closed for this round');
      const i = state.seats.findIndex((x) => x.id === action.seatId);
      if (i < 0) return no('UNKNOWN_SEAT', 'You are not at this table');
      const err = betError(state.rules, state.seats[i].chips, action.amount);
      if (err) return no('BAD_BET', err);
      const s = clone(state);
      s.seats[i].bet = action.amount;
      return { ok: true, state: s };
    }

    case 'deal': {
      if (state.phase !== 'betting') return no('WRONG_PHASE', 'A round is already on');
      if (!state.seats.some((x) => x.bet > 0)) return no('NO_BETS', 'Place a bet first');
      const s = clone(state);
      s.shuffled = s.shoe.length < s.rules.decks * 52 * s.rules.reshuffleAt;
      if (s.shuffled) s.shoe = buildShoe(s.rules.decks, rng);
      s.round++;
      s.revealed = false;
      s.dealer = [];
      const playing = s.seats.filter((x) => x.bet > 0);
      for (const x of playing) {
        x.chips -= x.bet;
        x.hands = [newHand([], x.bet, false)];
      }
      for (let r = 0; r < 2; r++) {
        for (const x of playing) x.hands[0].cards.push(draw(s, rng));
        s.dealer.push(draw(s, rng));
      }
      for (const x of playing) closeIfFinished(x.hands[0]);
      s.phase = 'playing';
      s.turnSeat = 0;
      // The dealer checks a ten or an Ace for Blackjack before anybody acts, so nobody doubles or splits into one.
      if (isNatural(s.dealer)) for (const x of playing) x.hands[0].done = true;
      advance(s);
      return { ok: true, state: s };
    }

    case 'hit':
    case 'stand':
    case 'double':
    case 'split': {
      if (state.phase !== 'playing') return no('WRONG_PHASE', 'No hand to play right now');
      if (!state.seats.some((x) => x.id === action.seatId)) return no('UNKNOWN_SEAT', 'You are not at this table');
      if (state.seats[state.turnSeat]?.id !== action.seatId) return no('NOT_YOUR_TURN', 'Not your turn');
      if (!legalOptions(state, action.seatId)[action.type]) return no('NOT_ALLOWED', `You can't ${action.type === 'double' ? 'double down' : action.type} on this hand`);
      const s = clone(state);
      const seat = s.seats[s.turnSeat];
      const h = seat.hands[s.turnHand];
      if (action.type === 'stand') h.done = true;
      else if (action.type === 'hit') {
        h.cards.push(draw(s, rng));
        closeIfFinished(h);
      } else if (action.type === 'double') {
        seat.chips -= h.bet;
        h.bet *= 2;
        h.doubled = true;
        h.cards.push(draw(s, rng));
        h.done = true;
      } else {
        const aces = h.cards[0].rank === 'A';
        seat.chips -= h.bet;
        const pair = h.cards.map((c) => newHand([c, draw(s, rng)], h.bet, true));
        for (const x of pair) {
          closeIfFinished(x);
          if (aces && s.rules.oneCardOnSplitAces) x.done = true;
        }
        seat.hands.splice(s.turnHand, 1, ...pair);
      }
      advance(s);
      return { ok: true, state: s };
    }

    case 'dealerStep': {
      if (state.phase !== 'dealer') return no('WRONG_PHASE', "It isn't the dealer's turn");
      const s = clone(state);
      if (!s.revealed) s.revealed = true;
      else if (dealerMustDraw(s)) s.dealer.push(draw(s, rng));
      else settle(s);
      return { ok: true, state: s };
    }

    case 'nextRound': {
      if (state.phase !== 'settled') return no('WRONG_PHASE', 'The round is not over');
      const s = clone(state);
      s.phase = 'betting';
      s.dealer = [];
      s.revealed = false;
      for (const x of s.seats) {
        x.hands = [];
        x.bet = 0;
      }
      return { ok: true, state: s };
    }
    default:
      return no('INVALID_ACTION', 'Unknown action');
  }
}

// ---------------------------------------------------------------- client view

export interface View21 extends Omit<State21, 'shoe' | 'dealer'> {
  shoeCount: number;
  /** null = the face-down hole card. */
  dealer: Array<ShoeCard | null>;
}

/** Everything the players may see: the shoe is a count and the hole card stays hidden until it is turned over. */
export function toView21(s: State21): View21 {
  const { shoe, dealer, ...rest } = s;
  return { ...rest, shoeCount: shoe.length, dealer: dealer.map((c, i) => (i === 1 && !s.revealed ? null : c)) };
}
