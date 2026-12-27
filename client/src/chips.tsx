import { type CSSProperties } from 'react';

export const CHIP_VALUES = [10, 50, 100, 500] as const;

/** A bet as the fewest real chips, biggest at the bottom. */
export function chipsFor(amount: number, max = 9): number[] {
  const out: number[] = [];
  let left = amount;
  for (const v of [500, 100, 50, 10]) while (left >= v) (out.push(v), (left -= v));
  return out.slice(0, max);
}

/** A stack of clay chips standing on the felt. */
export function ChipPile({ amount, size = 58 }: { amount: number; size?: number }) {
  const chips = chipsFor(amount);
  if (!chips.length) return null;
  const lift = size * 0.165;
  return (
    <span className="pile" style={{ width: size, height: size * 0.5 + lift * (chips.length - 1) }} aria-hidden="true">
      {chips.map((v, i) => (
        <img key={`${i}-${v}`} src={`/art/chips/side-${v}.webp`} alt="" draggable={false} style={{ bottom: i * lift, left: ((i * 7) % 3) - 1, zIndex: i } as CSSProperties} />
      ))}
    </span>
  );
}

/** Ten slots of a dealer's tray: how far you are towards the next level. */
export function Tray({ value, max }: { value: number; max: number }) {
  const full = Math.floor((value / max) * 10);
  return (
    <span className="tray" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={max} aria-label="Progress to next level">
      {Array.from({ length: 10 }, (_, i) => (
        <i key={i} className={i < full ? 'in' : ''} />
      ))}
    </span>
  );
}
