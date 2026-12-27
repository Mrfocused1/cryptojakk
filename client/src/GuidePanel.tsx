import type { Rank } from '@shared/engine/cards';
import { type Move21, basicStrategy, cardValue, handTotal } from '@shared/blackjack21';
import { CardFace, Sheet } from './components';
import { setGuide, useGuide } from './prefs';

export interface PowerCard {
  id: string;
  title: string;
  full: string;
}
interface Chart {
  cards: Array<{ rank: Rank }> | null;
  up: Rank | null;
}

const UPS: Rank[] = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'A'];
const ROWS: Array<{ head: string; rows: Array<[string, [Rank, Rank]]> }> = [
  { head: 'Hard totals', rows: [['17+', ['10', '7']], ['16', ['10', '6']], ['15', ['10', '5']], ['14', ['10', '4']], ['13', ['10', '3']], ['12', ['10', '2']], ['11', ['8', '3']], ['10', ['7', '3']], ['9', ['7', '2']], ['8', ['6', '2']]] },
  { head: 'With an Ace', rows: [['A 8', ['A', '8']], ['A 7', ['A', '7']], ['A 6', ['A', '6']], ['A 5', ['A', '5']], ['A 4', ['A', '4']], ['A 3', ['A', '3']], ['A 2', ['A', '2']]] },
  { head: 'Pairs', rows: (['A', '10', '9', '8', '7', '6', '5', '4', '3', '2'] as Rank[]).map((r) => [`${r} ${r}`, [r, r]] as [string, [Rank, Rank]]) },
];
const LETTER: Record<Move21, string> = { hit: 'H', stand: 'S', double: 'D', split: 'P' };

/** Which line of the card the player's hand is on. */
function lineOf(cards: Array<{ rank: Rank }>): string {
  const { total, soft } = handTotal(cards);
  if (cards.length === 2 && cardValue(cards[0].rank) === cardValue(cards[1].rank)) return cards[0].rank === 'A' ? 'A A' : `${cardValue(cards[0].rank)} ${cardValue(cards[0].rank)}`;
  if (soft) return `A ${Math.min(8, total - 11)}`;
  return total >= 17 ? '17+' : String(Math.max(8, total));
}

/** The pocket strategy card casinos hand out, worked out from the same strategy the CPU players use. */
function StrategyCard({ cards, up }: Chart) {
  const line = cards && up ? lineOf(cards) : null;
  const col = up ? (cardValue(up) === 10 ? '10' : up) : null;
  return (
    <div className="strategy">
      <table>
        {ROWS.map((g) => (
          <tbody key={g.head}>
            <tr>
              <th scope="col">{g.head}</th>
              {UPS.map((u) => (
                <th key={u} scope="col" className={col === u ? 'hot' : ''}>
                  {u}
                </th>
              ))}
            </tr>
            {g.rows.map(([name, hand]) => (
              <tr key={name} className={line === name ? 'hot' : ''}>
                <th scope="row">{name}</th>
                {UPS.map((u) => {
                  const m = basicStrategy(hand.map((rank) => ({ rank })), u, { hit: true, stand: true, double: true, split: g.head === 'Pairs' }).move;
                  return (
                    <td key={u} className={`m-${m} ${line === name && col === u ? 'here' : ''}`}>
                      {LETTER[m]}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <p className="strategy-key">
        <span className="m-hit">H</span> hit <span className="m-stand">S</span> stand <span className="m-double">D</span> double <span className="m-split">P</span> split. Dealer’s card along the top.
      </p>
    </div>
  );
}

export function GuidePanel({ open, onClose, advice, chart, power }: { open: boolean; onClose: () => void; advice: { title: string; text: string } | null; chart?: Chart; power?: PowerCard[] }) {
  const guide = useGuide();
  return (
    <Sheet open={open} onClose={onClose} title="Guide" tall>
      <div className="pocket" data-testid="guide-panel">
        <label className="pocket-switch">
          <span>Show me a suggested move</span>
          <input type="checkbox" role="switch" checked={guide} onChange={(e) => setGuide(e.target.checked)} data-testid="guide-toggle" />
          <i aria-hidden="true" />
        </label>
        {guide && advice && (
          <p className="pocket-now">
            <b>{advice.title}.</b> {advice.text}
          </p>
        )}
        {chart && <StrategyCard {...chart} />}
        {power && (
          <>
            <p className="pocket-rule">Match the top card by suit or number. Add more of the same number, or a run in the same suit. Call Last Cards before the turn you go out on.</p>
            <ul className="pocket-power">
              {power.map((p) => (
                <li key={p.id}>
                  <CardFace noTag card={{ id: p.id, rank: p.id.slice(0, -1) as Rank, suit: p.id.slice(-1) as 'S' }} style={{ ['--cw' as string]: '46px' }} />
                  <p>
                    <b>{p.title}</b>
                    {p.full}
                  </p>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Sheet>
  );
}
