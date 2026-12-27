import { HAND_VARIANTS, NO_HANDS, handImage } from './hands';
import { handUnlocked } from '@shared/progress';
import { setHands, useHands } from './prefs';
import { useProfile } from './profile';
import { unlockText } from './Progress';

/** "Hands" setting: None (the classic layout) or one of the photographed hand types. Applies immediately. */
export function HandPicker({ className = '' }: { className?: string }) {
  const hands = useHands();
  const profile = useProfile();
  return (
    <div className={`hand-picker ${className}`} role="radiogroup" aria-label="Hands" data-testid="hand-picker">
      <button type="button" role="radio" aria-checked={hands === NO_HANDS} className={`hp-opt none ${hands === NO_HANDS ? 'on' : ''}`} onClick={() => setHands(NO_HANDS)} data-testid="hands-none">
        <span className="hp-thumb" aria-hidden="true">
          <i />
        </span>
        <span className="hp-label">None</span>
      </button>
      {HAND_VARIANTS.map((v) => (
        <button key={v.id} type="button" role="radio" aria-checked={hands === v.id} disabled={!handUnlocked(profile, v.id)} title={handUnlocked(profile, v.id) ? undefined : unlockText(v.id)} className={`hp-opt ${hands === v.id ? 'on' : ''}`} onClick={() => setHands(v.id)} data-testid={`hands-${v.id}`}>
          <span className="hp-thumb">
            <img src={handImage(v.id, 'thumb')} alt="" width="56" height="56" draggable={false} loading="lazy" />
          </span>
          <span className="hp-label">{v.label}</span>
        </button>
      ))}
    </div>
  );
}

/** The picker as a titled block for the screens you see before a game (home lobby, Play CPU, the room lobby). */
export function HandsSection({ className = '' }: { className?: string }) {
  return (
    <section className={`pre-hands ${className}`} aria-label="Your hands" data-testid="pre-hands">
      <h2 className="pre-hands-t">
        Your hands <span>hold and play your cards</span>
      </h2>
      <HandPicker />
    </section>
  );
}
