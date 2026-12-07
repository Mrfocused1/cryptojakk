import type { CSSProperties } from 'react';
import { type HandLayer, handFx, handImage } from './hands';

/**
 * Animated overlay for a stylised hand layer (see HandVariant.fx). Sits exactly over the layer's picture:
 * - `flow`: bright bands masked to the glow lines, scrolling up the arm, so light runs through the network
 * - `twinkle`: the glow lines themselves, screen-blended, flickering with the odd glitch jump
 * Renders nothing for photographic hands. `style` must give the box the layer's picture occupies.
 */
export function HandFx({ id, layer, className, style }: { id: string; layer: HandLayer; className: string; style?: CSSProperties }) {
  if (handFx(id) !== 'digital') return null;
  const glow = handImage(id, `${layer}-glow`);
  return (
    <span className={`hfx ${className}`} style={style} aria-hidden="true">
      <span className="hfx-mask" style={{ ['--glow' as string]: `url("${glow}")` } as CSSProperties}>
        <i className="hfx-flow a" />
        <i className="hfx-flow b" />
      </span>
      <img className="hfx-twinkle" src={glow} alt="" draggable={false} />
    </span>
  );
}
