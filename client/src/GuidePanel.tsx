import { Icon, Sheet } from './components';
import { setGuide, useGuide } from './prefs';

const UK7 = ['Match the top card by suit or number, or play an Ace.', 'Add more cards of the same number, or a run in the same suit.', '2 and black Jack make the next player pick up. A red Jack cancels it.', 'Call Last Cards before the turn you go out on.', 'Cover a Queen in the same turn.'];
const BJ21 = ['Picture cards are 10. An Ace is 1 or 11.', 'Against a dealer 2 to 6, stand on 13 or more.', 'Against a dealer 7 or higher, hit until you have 17.', 'Double on 11, and usually on 10.', 'Always split Aces and 8s. Never split tens.'];

/** The question-mark panel: live advice, the on/off switch and a cheat sheet. */
export function GuidePanel({ open, onClose, game, advice }: { open: boolean; onClose: () => void; game: 'uk7' | 'bj21'; advice: { title: string; text: string } | null }) {
  const guide = useGuide();
  return (
    <Sheet open={open} onClose={onClose} title="Guide">
      <div className="guide" data-testid="guide-panel">
        <label className="row toggle">
          <Icon name="star" className="row-ico" />
          <span className="row-t">
            <strong>Show hints</strong>
            <small>Highlights a suggested move in gold</small>
          </span>
          <input type="checkbox" role="switch" checked={guide} onChange={(e) => setGuide(e.target.checked)} data-testid="guide-toggle" />
          <i className="switch" aria-hidden="true" />
        </label>
        {guide && (
          <div className="guide-now">
            <strong>{advice ? advice.title : 'Waiting for your turn'}</strong>
            <p>{advice ? advice.text : 'A suggestion appears here when it is your move.'}</p>
          </div>
        )}
        <h3>Quick reference</h3>
        <ul>
          {(game === 'uk7' ? UK7 : BJ21).map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </div>
    </Sheet>
  );
}
