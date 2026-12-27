import { type CSSProperties, useEffect, useState } from 'react';
import { type HandResult, type SeatHand, basicStrategy, betError, handTotal, legalOptions } from '@shared/blackjack21';
import { STAGES, VENUES, bj21Stage, stageUnlocked } from '@shared/progress';
import { AppHeader, CardBack, CardFace, Icon, Sheet } from './components';
import { CHIP_VALUES, ChipPile } from './chips';
import { GuidePanel } from './GuidePanel';
import { AwardLine } from './Progress';
import { getProfile, useProfile } from './profile';
import { useGuide } from './prefs';
import { navigate } from './router';
import { playSfx, unlockAudio } from './sound';
import { useApp } from './store';
import { type Config21, ME, act21, deal21, leave21, next21, resume21, start21, useTable21 } from './bj21Session';

const MOVE_NAME = { hit: 'Hit', stand: 'Stand', double: 'Double down', split: 'Split' } as const;
const RESULT: Record<HandResult, string> = { blackjack: 'Blackjack!', win: 'Win', push: 'Push', lose: 'Lose', bust: 'Bust' };
const fmt = (n: number) => n.toLocaleString('en-GB');
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ');
/** The felt of a venue: its colour, lit from above, over a photographed weave. */
export const feltStyle = (i: number): CSSProperties => ({ ['--felt-rgb' as string]: rgb(VENUES[i].felt), ['--print' as string]: VENUES[i].accent });

function Total({ cards }: { cards: SeatHand['cards'] }) {
  const { total, soft } = handTotal(cards);
  return <b className={`t21-total ${total > 21 ? 'bust' : ''}`}>{soft && total < 21 && <span className="soft">Soft </span>}{total}</b>;
}

function Hand({ hand, active, mine, cw }: { hand: SeatHand; active: boolean; mine: boolean; cw: string }) {
  const net = hand.payout - hand.bet;
  return (
    <div className={`t21-hand ${active ? 'active' : ''} ${hand.result ? `r-${hand.result}` : ''}`} data-testid={mine ? 'my-hand' : 'cpu-hand'}>
      <div className="t21-cards" style={{ ['--cw' as string]: cw, ['--n' as string]: hand.cards.length }}>
        {hand.cards.map((c) => (
          <CardFace key={c.id} card={c} noTag className="t21-in" />
        ))}
      </div>
      <div className="t21-meta">
        <Total cards={hand.cards} />
        {hand.result ? (
          <em>
            {!mine && hand.result === 'blackjack' ? 'Win' : RESULT[hand.result]}
            {mine && net > 0 && ` +${fmt(net)}`}
          </em>
        ) : (
          !mine && <span>{fmt(hand.bet)}</span>
        )}
      </div>
      {mine && <span className={`t21-spot ${hand.result === 'lose' || hand.result === 'bust' ? 'swept' : ''}`}><ChipPile amount={hand.result ? hand.payout : hand.bet} size={54} /><b>{fmt(hand.bet)}</b></span>}
    </div>
  );
}

/** The lettering printed on every blackjack cloth. */
function Cloth() {
  return (
    <svg className="cloth" viewBox="0 0 800 168" aria-hidden="true" focusable="false">
      <defs>
        <path id="c1" d="M20 28 Q400 168 780 28" />
        <path id="c2" d="M60 80 Q400 200 740 80" />
      </defs>
      <path d="M0 -4 Q400 134 800 -4M0 44 Q400 184 800 44" fill="none" stroke="currentColor" strokeWidth="2" />
      <text className="cloth-1">
        <textPath href="#c1" startOffset="50%" textAnchor="middle">
          BLACKJACK PAYS 3 TO 2
        </textPath>
      </text>
      <text className="cloth-2">
        <textPath href="#c2" startOffset="50%" textAnchor="middle">
          Dealer must draw to 16 and stand on all 17s
        </textPath>
      </text>
    </svg>
  );
}

interface Bet {
  amount: number;
  top: number;
  error: string | null;
  add: (v: number) => void;
  clear: () => void;
}
/** The stake being built before the deal: tap a chip to add it, tap the betting circle to take everything back. */
function useBet(chips: number, min: number, max: number, step: number, last: number, round: number): Bet {
  const top = Math.min(max, Math.floor(chips / step) * step);
  const fresh = Math.max(min, Math.min(top, last));
  const [state, setState] = useState({ round, amount: fresh });
  const amount = state.round === round ? state.amount : fresh;
  const set = (n: number, sound: 'chip' | 'pop') => (playSfx(sound), setState({ round, amount: n }));
  return {
    amount,
    top,
    error: amount === 0 ? 'Tap a chip to bet' : betError({ minBet: min, maxBet: max, betStep: step } as Parameters<typeof betError>[0], chips, amount),
    add: (v) => set(amount + v, 'chip'),
    clear: () => set(0, 'pop'),
  };
}

export function Table21() {
  const t = useTable21();
  const { identity } = useApp();
  const guide = useGuide();
  const [leaving, setLeaving] = useState(false);
  const [help, setHelp] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const v = t?.view;
  const mine = v?.seats.find((s) => s.id === ME);
  const bet = useBet(mine?.chips ?? 0, v?.rules.minBet ?? 10, v?.rules.maxBet ?? 500, v?.rules.betStep ?? 10, t?.lastBet ?? 50, v?.round ?? 0);
  const myTurn = v?.phase === 'playing' && v.seats[v.turnSeat]?.id === ME;
  const can = v ? legalOptions(v, ME) : null;
  const up = v?.dealer[0];
  const advice = myTurn && can && up && mine ? basicStrategy(mine.hands[v.turnHand].cards, up.rank, can) : null;

  useEffect(() => {
    if (!myTurn || !can) return;
    const on = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || document.querySelector('.sheet')) return;
      const move = ({ h: 'hit', s: 'stand', d: 'double', p: 'split' } as const)[e.key.toLowerCase() as 'h'];
      if (move && can[move]) act21(move);
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [myTurn, can]);

  if (!t || !v || !mine) return null;
  const { cfg } = t;
  const career = cfg.mode === 'career' ? bj21Stage(cfg.venue, cfg.stage) : null;
  const venue = VENUES[cfg.venue];
  const exit = () => {
    leave21();
    navigate(career ? '/career/21' : '/blackjack-21');
  };
  const askLeave = () => (v.phase === 'betting' || v.phase === 'settled' ? exit() : setLeaving(true));
  const dealerCards = v.dealer.filter((c) => c !== null);
  const net = mine.hands.reduce((n, h) => n + h.payout - h.bet, 0);
  const status =
    v.phase === 'betting' ? 'Place your bet' : v.phase === 'dealer' ? 'Dealer plays' : v.phase === 'settled' ? (net > 0 ? `You win ${fmt(net)}` : net < 0 ? `You lose ${fmt(-net)}` : 'Push: your stake comes back') : myTurn ? 'Your move' : `${t.names[v.seats[v.turnSeat]?.id] ?? 'Player'} is playing`;
  const over = t.outcome !== 'playing';

  return (
    <div className="screen t21 felt-room" style={feltStyle(cfg.venue)} data-testid="table-21" data-phase={v.phase}>
      <AppHeader
        inGame
        onLeave={askLeave}
        onRules={() => setHelp(true)}
        left={<span className="t21-where">{career ? `${venue.city} ${STAGES[cfg.stage].toLowerCase()}` : 'Free table'}</span>}
        extra={
          <button className="hdr-btn" aria-label="Guide" onClick={() => setGuideOpen(true)} data-testid="guide-btn">
            <span className="gmark">?</span>
          </button>
        }
      />
      <div className="t21-felt">
        {career && (
          <div className="t21-goal" data-testid="goal">
            <span>
              Round <b>{Math.min(career.rounds, v.round + (v.phase === 'betting' ? 1 : 0))}</b> of {career.rounds}
            </span>
            <i aria-hidden="true">
              <u style={{ width: `${Math.max(0, Math.min(100, ((mine.chips - career.startChips) / (career.targetChips - career.startChips)) * 100))}%` }} />
            </i>
            <span>
              Target <b>{fmt(career.targetChips)}</b>
            </span>
          </div>
        )}
        <section className="t21-dealer" aria-label="Dealer">
          <div className="t21-cards" style={{ ['--cw' as string]: 'var(--cw-dealer)', ['--n' as string]: v.dealer.length }} data-testid="dealer-cards">
            {v.dealer.length === 0 && (
              <span className="shoe" aria-hidden="true">
                <CardBack />
                <CardBack />
                <CardBack />
              </span>
            )}
            {v.dealer.map((c, i) => (c ? <CardFace key={c.id} card={c} noTag className={i === 1 ? 't21-flip' : 't21-in'} /> : <CardBack key={i} className="t21-in" />))}
          </div>
          {dealerCards.length > 0 && (
            <div className="t21-meta">
              <span>Dealer</span> <Total cards={dealerCards} />
            </div>
          )}
        </section>
        <Cloth />
        <p className="t21-status" role="status" data-testid="status-21">
          {status}
        </p>
        <section className="t21-others" aria-label="Other players">
          {v.seats
            .filter((s) => s.id !== ME)
            .map((s) => (
              <div key={s.id} className={`t21-seat ${v.seats[v.turnSeat]?.id === s.id ? 'turn' : ''}`}>
                <strong>{t.names[s.id]}</strong>
                <small>{fmt(s.chips)}</small>
                {s.hands.map((h, i) => (
                  <Hand key={i} hand={h} mine={false} active={false} cw="var(--cw-cpu)" />
                ))}
              </div>
            ))}
        </section>
        <section className="t21-mine" aria-label="Your hands">
          {v.phase === 'betting' && (
            <button className="bet-ring" onClick={bet.clear} disabled={bet.amount === 0} aria-label={`Your bet is ${bet.amount}. Tap to take it back.`} data-testid="bet-ring">
              <ChipPile amount={bet.amount} size={82} />
              <b>{bet.amount ? fmt(bet.amount) : 'Your bet'}</b>
            </button>
          )}
          {mine.hands.map((h, i) => (
            <Hand key={i} hand={h} mine active={!!myTurn && v.turnHand === i && mine.hands.length > 1} cw={mine.hands.length > 2 ? 'var(--cw-many)' : mine.hands.length > 1 ? 'var(--cw-two)' : 'var(--cw-one)'} />
          ))}
        </section>
      </div>
      <div className="t21-dock">
        <div className="t21-stack">
          <span>{identity?.name ?? 'You'}</span>
          <b data-testid="my-chips">{fmt(mine.chips)}</b> <small>virtual chips</small>
        </div>
        {guide && advice && (
          <p className="t21-tip" data-testid="tip-21">
            <b>{MOVE_NAME[advice.move]}.</b> {advice.reason}
          </p>
        )}
        {v.phase === 'betting' && (
          <div data-testid="bet-bar">
            <div className="chip-row" role="group" aria-label="Add chips to your bet">
              {CHIP_VALUES.map((c) => (
                <button key={c} className="chip-btn" disabled={bet.amount + c > bet.top} onClick={() => bet.add(c)} aria-label={`Add ${c}`}>
                  <img src={`/art/chips/face-${c}.webp`} alt="" draggable={false} />
                  <b>{c}</b>
                </button>
              ))}
            </div>
            <button
              className="plaque green wide"
              disabled={!!bet.error}
              data-testid="deal-21"
              onClick={() => {
                unlockAudio();
                deal21(bet.amount);
              }}
            >
              {bet.error ?? 'Deal'}
            </button>
          </div>
        )}
        {(v.phase === 'playing' || v.phase === 'dealer') && can && (
          <div className="t21-actions">
            {(['hit', 'stand', 'double', 'split'] as const).map((m) => (
              <button key={m} className={`plaque ${m === 'hit' ? 'green' : m === 'stand' ? '' : 'ink'} ${guide && advice?.move === m ? 'guided' : ''}`} disabled={!can[m]} onClick={() => act21(m)} data-testid={`act-${m}`}>
                {m === 'double' ? 'Double' : m[0].toUpperCase() + m.slice(1)}
              </button>
            ))}
          </div>
        )}
        {v.phase === 'settled' && !over && (
          <>
            <AwardLine />
            <button className="plaque green wide" onClick={next21} data-testid="next-21">
              {mine.chips < v.rules.minBet && !career ? 'Take 1,000 free chips' : 'Bet again'}
            </button>
          </>
        )}
        {over && career && (
          <div className="t21-over" data-testid="stage-over">
            <h2>{t.outcome === 'won' ? (cfg.stage === 2 ? `${venue.trophy} won!` : 'Stage cleared!') : 'Not this time'}</h2>
            <p>{t.outcome === 'won' ? `You reached ${fmt(mine.chips)} chips in ${v.round} rounds.` : `You finished on ${fmt(mine.chips)}. The target was ${fmt(career.targetChips)}.`}</p>
            <AwardLine />
            <button className="plaque green wide" onClick={() => start21(t.outcome === 'won' ? nextStage(cfg) : cfg)}>
              {t.outcome === 'won' ? (nextStage(cfg) === cfg ? 'Play again' : 'Next stage') : 'Try again'}
            </button>
            <button className="plaque ink wide" onClick={exit}>
              Back to the tour
            </button>
          </div>
        )}
      </div>
      <GuidePanel open={guideOpen} onClose={() => setGuideOpen(false)} advice={advice ? { title: MOVE_NAME[advice.move], text: advice.reason } : null} chart={{ cards: myTurn ? mine.hands[v.turnHand].cards : null, up: up?.rank ?? null }} />
      <Sheet open={help} onClose={() => setHelp(false)} title="How to play Blackjack 21" tall>
        <Rules21 />
      </Sheet>
      <Sheet open={leaving} onClose={() => setLeaving(false)} title="Leave this hand?">
        <p className="sheet-text">{career ? 'This stage attempt will end.' : 'You will lose the chips you have bet on it.'}</p>
        <div className="menu-list">
          <button className="plaque wide" onClick={() => setLeaving(false)}>
            Keep playing
          </button>
          <button className="plaque ink wide" onClick={exit}>
            Leave
          </button>
        </div>
      </Sheet>
    </div>
  );
}

function nextStage(cfg: Config21): Config21 {
  const [venue, stage] = cfg.stage < 2 ? [cfg.venue, cfg.stage + 1] : [cfg.venue + 1, 0];
  if (venue >= VENUES.length || !stageUnlocked(getProfile().career.bj21, venue, stage)) return cfg;
  return careerConfig21(venue, stage);
}
export function careerConfig21(venue: number, stage: number): Config21 {
  const s = bj21Stage(venue, stage);
  return { mode: 'career', venue, stage, companions: s.companions, level: s.level };
}

const demo = (ids: string[]) => ids.map((id) => ({ id, rank: id.slice(0, -1) as 'A', suit: id.slice(-1) as 'S' }));
export function Rules21() {
  const vals: Array<[string[], string, string]> = [
    [['7H', '9C'], '16', 'Number cards count at face value.'],
    [['KS', 'QD'], '20', 'Jacks, Queens and Kings count 10.'],
    [['AS', '6H'], 'Soft 17', 'An Ace is 11, or 1 if 11 would take you over 21.'],
    [['AD', 'KC'], 'Blackjack', 'An Ace and a ten on the deal. Pays 3 to 2.'],
  ];
  return (
    <div className="r21">
      <p>Get closer to 21 than the dealer without going over. You play against the dealer only, never against the other seats.</p>
      <ul className="r21-vals">
        {vals.map(([ids, total, text]) => (
          <li key={total}>
            <span className="t21-cards" style={{ ['--cw' as string]: '44px' }}>
              {demo(ids).map((c) => (
                <CardFace key={c.id} card={c} noTag />
              ))}
            </span>
            <span>
              <b>{total}</b>
              {text}
            </span>
          </li>
        ))}
      </ul>
      <h3>Your moves</h3>
      <ul>
        <li><b>Hit:</b> take a card. Go over 21 and you bust.</li>
        <li><b>Stand:</b> keep your total and end the hand.</li>
        <li><b>Double:</b> double your bet, take exactly one card, then stand. First two cards only.</li>
        <li><b>Split:</b> turn two cards of equal value into two hands, each with its own bet. Up to four hands. Split Aces get one card each.</li>
      </ul>
      <h3>The dealer</h3>
      <ul>
        <li>Draws to 16 and stands on every 17.</li>
        <li>With an Ace or a ten showing, checks for Blackjack before you act.</li>
        <li>Equal totals are a push: your bet comes back.</li>
      </ul>
      <p>Six decks, shuffled when a quarter of the cards are left. There is no insurance or surrender. Chips are virtual, free and worth nothing outside the game.</p>
    </div>
  );
}

export function Play21Page() {
  const p = useProfile();
  const t = useTable21();
  // Two chairs either side of yours; tap one to put a CPU player in it.
  const [taken, setTaken] = useState([false, true, true, false]);
  useEffect(() => void resume21(), []);
  if (t) return <Table21 />;
  const companions = taken.filter(Boolean).length;
  const chair = (i: number) => (
    <button key={i} className={`seat-key ${taken[i] ? 'in' : ''}`} aria-pressed={taken[i]} aria-label={`Seat ${i < 2 ? i + 1 : i + 2}: ${taken[i] ? 'CPU player' : 'empty'}`} onClick={() => setTaken(taken.map((x, k) => (k === i ? !x : x)))} data-testid={`chair-${i}`}>
      {taken[i] ? <img src="/art/chips/face-100.webp" alt="" draggable={false} /> : null}
      <span>{taken[i] ? 'CPU' : 'Empty'}</span>
    </button>
  );
  return (
    <div className="screen page felt-room" style={feltStyle(0)}>
      <AppHeader onBack={() => navigate('/')} backLabel="Home" />
      <div className="body sit">
        <h1>Blackjack 21</h1>
        <p className="sit-lead">You have {fmt(p.chips)} chips. They’re free, and you can take more whenever you run out.</p>
        <div className="sit-table">
          <Cloth />
          <div className="chairs">
            {chair(0)}
            {chair(1)}
            <span className="seat-key you">
              <img src="/art/chips/face-50.webp" alt="" draggable={false} />
              <span>You</span>
            </span>
            {chair(2)}
            {chair(3)}
          </div>
        </div>
        <p className="sit-note">Tap a chair to add or remove a CPU player. They play the dealer, not you.</p>
        <button
          className="plaque green wide"
          data-testid="start-21"
          onClick={() => {
            unlockAudio();
            playSfx('shuffle');
            start21({ mode: 'free', venue: 0, stage: 0, companions, level: 'moderate' });
          }}
        >
          Sit down
        </button>
        <button className="plaque ink wide" onClick={() => navigate('/career/21')}>
          Play the World Tour instead
        </button>
        <section className="r21-page">
          <h2>The rules</h2>
          <Rules21 />
        </section>
      </div>
    </div>
  );
}
