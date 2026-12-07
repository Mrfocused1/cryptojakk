// "Virtual hands": photoreal hands that hold the player's cards (left hand) and play them (right hand).
// Every number that ties the game to the photographs lives in this file. All anchors are in SOURCE pixels of the
// photos in tools/hands/photos/<id>/ (the processed WebPs are just rescaled copies), so they survive re-exports.
//
// Capacity: one fan shows up to maxFan() cards (15: 112 degrees at 7.5 degrees apart keeps every corner index
// legible). With more cards the table falls back to the classic flat layout (no hand) until the hand shrinks again.
//
// To add a hand type: drop an edit of the three photos into tools/hands/photos/<id>/, run
// `/usr/bin/python3 tools/hands/process.py <id>`, then add `{ id, label }` to HAND_VARIANTS below. A variant that
// is registered differently can override any anchor via `anchors`.

export interface HandVariant {
  id: string;
  label: string;
  /** only for a variant whose photos are registered differently from the default */
  anchors?: Partial<HandAnchors>;
  /** animated overlay drawn over the hand pictures ('digital': light pulses running through the glow lines, twinkling
   *  nodes and a hue drift). Needs the *-glow.webp layers (process.json: "glow": true). */
  fx?: HandFx;
}

export type HandFx = 'digital';

/** Add new hand types here (order = order in the picker). */
export const HAND_VARIANTS: HandVariant[] = [
  { id: 'tan-m', label: 'Tan' },
  { id: 'digital', label: 'Digital', fx: 'digital' },
  { id: 'diamond', label: 'Diamond' },
];

export function handFx(id: string): HandFx | undefined {
  return HAND_VARIANTS.find((v) => v.id === id)?.fx;
}

export const NO_HANDS = 'none';
export const DEFAULT_HANDS = 'tan-m';

export function isHandId(id: string): boolean {
  return HAND_VARIANTS.some((v) => v.id === id);
}

export interface HandAnchors {
  // ---- hold-*.webp (the left hand holding the fan); source photo is 1199 x 1312
  holdW: number;
  holdH: number;
  /** width of a blank card in the photo; the game scales the picture so this equals the game's card width */
  cardW: number;
  /** grip: every card rotates about this point and the idle sway pivots here */
  gripX: number;
  gripY: number;
  /** angle of the middle of the fan (degrees, clockwise positive) and the step between neighbouring cards */
  centreAngle: number;
  step: number;
  /** a wider hand tightens the step so the whole fan spans at most this many degrees ... */
  maxSpread: number;
  /** ... but never below this: closer than this the corner indices overlap (more cards -> `fanFits` is false) */
  minStep: number;
  /** distance from grip to the middle of a card: `rIn` for cards leaning right, growing to `rOut` for the far-left
   *  card of the photo (those are pulled out further along their axis), eased by `rPow`. Measured from the photo. */
  rIn: number;
  rOut: number;
  rFrom: number; // angle where the outward drift starts
  rTo: number; // angle where it reaches `rOut`
  rPow: number;
  // ---- reach*.webp (the right hand pinching one card); source photo is 1024 x 1536
  reachW: number;
  reachH: number;
  /** the blank card in reach.png: top-left corner and width (height follows the game's card ratio) */
  reachCardX: number;
  reachCardY: number;
  reachCardW: number;
}

export const DEFAULT_ANCHORS: HandAnchors = {
  holdW: 1199,
  holdH: 1312,
  cardW: 318,
  gripX: 684,
  gripY: 836,
  centreAngle: -9.3,
  step: 13,
  maxSpread: 112,
  minStep: 7.5,
  rIn: 272,
  rOut: 369.5,
  rFrom: 3.7,
  rTo: -35.3,
  rPow: 1.6,
  reachW: 1024,
  reachH: 1536,
  reachCardX: 375,
  reachCardY: 58,
  reachCardW: 262,
};

export const CARD_RATIO = 1.565;

export function anchorsFor(id: string): HandAnchors {
  const v = HAND_VARIANTS.find((x) => x.id === id);
  return { ...DEFAULT_ANCHORS, ...(v?.anchors ?? {}) };
}

export type HandLayer = 'hold-back' | 'hold-thumb' | 'reach' | 'reach-thumb';

export function handImage(id: string, name: HandLayer | `${HandLayer}-glow` | 'hold-shadow' | 'reach-shadow' | 'hold-halo' | 'reach-halo' | 'thumb'): string {
  return `/hands/${id}/${name}.webp`;
}

export interface FanCard {
  /** centre of the card, source px (hold photo space) */
  cx: number;
  cy: number;
  /** degrees, clockwise positive */
  rot: number;
}

export interface FanLayout {
  cards: FanCard[];
  step: number;
  /** false when a single fan cannot show every index legibly */
  fits: boolean;
}

function radius(a: HandAnchors, deg: number): number {
  const t = Math.min(1, Math.max(0, (a.rFrom - deg) / (a.rFrom - a.rTo)));
  return a.rIn + (a.rOut - a.rIn) * Math.pow(t, a.rPow);
}

/** Largest hand a single fan can show. */
export function maxFan(a: HandAnchors): number {
  return 1 + Math.floor(a.maxSpread / a.minStep + 1e-6);
}

/** Cards of an n-card fan, later cards on top. Same centre angle and step as the photo until the spread cap. */
export function fanLayout(n: number, a: HandAnchors): FanLayout {
  const step = n <= 1 ? a.step : Math.min(a.step, a.maxSpread / (n - 1));
  const cards: FanCard[] = [];
  for (let i = 0; i < n; i++) {
    const rot = a.centreAngle + (i - (n - 1) / 2) * step;
    const r = radius(a, rot);
    const t = (rot * Math.PI) / 180;
    cards.push({ cx: a.gripX + r * Math.sin(t), cy: a.gripY - r * Math.cos(t), rot });
  }
  return { cards, step, fits: n <= maxFan(a) };
}

/** Vertical extent (source px) of the cards over every fan size, so the hand picture never jumps when you play. */
export function fanExtent(a: HandAnchors): { top: number; bottom: number } {
  let top = Infinity;
  let bottom = -Infinity;
  const hh = (a.cardW * CARD_RATIO) / 2;
  const hw = a.cardW / 2;
  for (let n = 1; n <= maxFan(a); n++) {
    for (const c of fanLayout(n, a).cards) {
      const t = (c.rot * Math.PI) / 180;
      const ext = hh * Math.abs(Math.cos(t)) + hw * Math.abs(Math.sin(t));
      top = Math.min(top, c.cy - ext);
      bottom = Math.max(bottom, c.cy + ext);
    }
  }
  return { top, bottom };
}
