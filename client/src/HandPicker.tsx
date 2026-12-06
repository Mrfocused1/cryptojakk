import { HAND_VARIANTS, NO_HANDS, handImage } from './hands';
import { setHands, useHands } from './prefs';

/** "Hands" setting: None (the classic layout) or one of the photographed hand types. Applies immediately. */
export function HandPicker({ className = '' }: { className?: string }) {
  const hands = useHands();
  return (
    <div className={`hand-picker ${className}`} role="radiogroup" aria-label="Hands" data-testid="hand-picker">
      <button type="button" role="radio" aria-checked={hands === NO_HANDS} className={`hp-opt none ${hands === NO_HANDS ? 'on' : ''}`} onClick={() => setHands(NO_HANDS)} data-testid="hands-none">
        <span className="hp-thumb" aria-hidden="true">
          <i />
        </span>
        <span className="hp-label">None</span>
      </button>
      {HAND_VARIANTS.map((v) => (
        <button key={v.id} type="button" role="radio" aria-checked={hands === v.id} className={`hp-opt ${hands === v.id ? 'on' : ''}`} onClick={() => setHands(v.id)} data-testid={`hands-${v.id}`}>
          <span className="hp-thumb">
            <img src={handImage(v.id, 'thumb')} alt="" width="56" height="56" draggable={false} loading="lazy" />
          </span>
          <span className="hp-label">{v.label}</span>
        </button>
      ))}
    </div>
  );
}
