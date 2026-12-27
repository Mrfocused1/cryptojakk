import { type CSSProperties, useEffect, useState } from 'react';
import { type HandResult, type SeatHand, basicStrategy, betError, handTotal, legalOptions } from '@shared/blackjack21';
import { STAGES, VENUES, bj21Stage, stageUnlocked } from '@shared/progress';
import { AppHeader, CardBack, CardFace, Icon, Sheet } from './components';
import { GuidePanel } from './GuidePanel';
import { AwardLine } from './Progress';
import { getProfile, useProfile } from './profile';
import { useGuide } from './prefs';
import { navigate } from './router';
import { unlockAudio } from './sound';
import { useApp } from './store';
import { type Config21, ME, act21, deal21, leave21, next21, resume21, start21, useTable21 } from './bj21Session';

const RESULT: Record<HandResult, string> = { blackjack: 'Blackjack!', win: 'Win', push: 'Push', lose: 'Lose', bust: 'Bust' };
const fmt = (n: number) => n.toLocaleString('en-GB');
export const venueStyle = (i: number): CSSProperties => ({ ['--vf' as string]: VENUES[i].felt, ['--va' as string]: VENUES[i].accent });

function Total({ cards }: { cards: SeatHand['cards'] }) {
  const { total, soft } = handTotal(cards);
  return <b className={`t21-total ${total > 21 ? 'bust' : ''}`}>{soft && total < 21 ? `Soft ${total}` : total}</b>;
}

function Hand({ hand, active, mine, cw }: { hand: SeatHand; active: boolean; mine: boolean; cw: string }) {
  return (
    <div className={`t21-hand ${active ? 'active' : ''} ${hand.result ? `r-${hand.result}` : ''}`} data-testid={mine ? 'my-hand' : 'cpu-hand'}>
      <div className="t21-cards" style={{ ['--cw' as string]: cw }}>
        {hand.cards.map((c) => (
          <CardFace key={c.id} card={c} noTag className="t21-in" />
        ))}
      </div>
      <div className="t21-meta">
        <Total cards={hand.cards} />
        <span className="t21-bet">
          <i className="t21-chip" aria-hidden="true" /> {fmt(hand.bet)}
          {hand.doubled && ' ×2'}
        </span>
        {hand.result && <em>{RESULT[hand.result]}</em>}
      </div>
    </div>
  );
}

const CHIPS = [10, 50, 100, 500];

function BetBar({ chips, min, max, step, last }: { chips: number; min: number; max: number; step: number; last: number }) {
  const top = Math.min(max, Math.floor(chips / step) * step);
  const [bet, setBet] = useState(() => Math.max(min, Math.min(top, last)));
  const err = bet === 0 ? 'Add chips to your bet' : betError({ minBet: min, maxBet: max, betStep: step } as Parameters<typeof betError>[0], chips, bet);
  return (
    <div className="t21-betbar" data-testid="bet-bar">
      <div className="t21-chips" role="group" aria-label="Add chips">
        {CHIPS.map((c) => (
          <button key={c} className={`t21-chipbtn c${c}`} disabled={bet + c > top} onClick={() => setBet(bet + c)} aria-label={`Add ${c}`}>
            {c}
          </button>
        ))}
        <button className="t21-clear" onClick={() => setBet(0)} disabled={bet === 0}>
          Clear
        </button>
      </div>
      <p className="t21-note">{err ?? `Table limits ${min} to ${max}. Virtual chips, no real value.`}</p>
      <button
        className="pill primary wide"
        disabled={!!err}
        data-testid="deal-21"
        onClick={() => {
          unlockAudio();
          deal21(bet);
        }}
      >
        Deal for {fmt(bet)}
      </button>
    </div>
  );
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
    <div className="screen t21" style={venueStyle(cfg.venue)} data-testid="table-21" data-phase={v.phase}>
      <AppHeader
        inGame
        onLeave={askLeave}
        onRules={() => setHelp(true)}
        left={<span className="t21-where">{career ? `${venue.city} · ${STAGES[cfg.stage]}` : 'Free table'}</span>}
        extra={
          <button className="hdr-btn" aria-label="Guide" onClick={() => setGuideOpen(true)} data-testid="guide-btn">
            <Icon name="help" />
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
          <div className="t21-cards" style={{ ['--cw' as string]: 'clamp(54px, 15vw, 84px)' }} data-testid="dealer-cards">
            {v.dealer.length === 0 && <span className="t21-slot">Dealer</span>}
            {v.dealer.map((c, i) => (c ? <CardFace key={c.id} card={c} noTag className="t21-in" /> : <CardBack key={i} className="t21-in" />))}
          </div>
          {dealerCards.length > 0 && (
            <div className="t21-meta">
              <span>Dealer</span> <Total cards={dealerCards} />
            </div>
          )}
        </section>
        <p className="t21-arc">Blackjack pays 3 to 2 · Dealer stands on 17</p>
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
                  <Hand key={i} hand={h} mine={false} active={false} cw="34px" />
                ))}
              </div>
            ))}
        </section>
        <section className="t21-mine" aria-label="Your hands">
          {mine.hands.map((h, i) => (
            <Hand key={i} hand={h} mine active={!!myTurn && v.turnHand === i && mine.hands.length > 1} cw={mine.hands.length > 2 ? '46px' : mine.hands.length > 1 ? '58px' : 'clamp(66px, 18vw, 96px)'} />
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
            <b>Guide: {advice.move === 'double' ? 'double down' : advice.move}.</b> {advice.reason}
          </p>
        )}
        {v.phase === 'betting' && <BetBar key={v.round} chips={mine.chips} min={v.rules.minBet} max={v.rules.maxBet} step={v.rules.betStep} last={t.lastBet} />}
        {(v.phase === 'playing' || v.phase === 'dealer') && can && (
          <div className="t21-actions">
            {(['hit', 'stand', 'double', 'split'] as const).map((m) => (
              <button key={m} className={`pill ${m === 'hit' || m === 'stand' ? 'primary' : ''} ${guide && advice?.move === m ? 'guided' : ''}`} disabled={!can[m]} onClick={() => act21(m)} data-testid={`act-${m}`}>
                {m === 'double' ? 'Double' : m[0].toUpperCase() + m.slice(1)}
              </button>
            ))}
          </div>
        )}
        {v.phase === 'settled' && !over && (
          <>
            <AwardLine />
            <button className="pill primary wide" onClick={next21} data-testid="next-21">
              {mine.chips < v.rules.minBet ? 'Get 1,000 free chips' : 'Next round'} <Icon name="next" />
            </button>
          </>
        )}
        {over && career && (
          <div className="t21-over" data-testid="stage-over">
            <h2>{t.outcome === 'won' ? (cfg.stage === 2 ? `${venue.trophy} won!` : 'Stage cleared!') : 'Not this time'}</h2>
            <p>{t.outcome === 'won' ? `You reached ${fmt(mine.chips)} chips in ${v.round} rounds.` : `You finished on ${fmt(mine.chips)}. The target was ${fmt(career.targetChips)}.`}</p>
            <AwardLine />
            <button className="pill primary wide" onClick={() => start21(t.outcome === 'won' ? nextStage(cfg) : cfg)}>
              {t.outcome === 'won' ? (nextStage(cfg) === cfg ? 'Play again' : 'Next stage') : 'Try again'}
            </button>
            <button className="pill secondary wide" onClick={exit}>
              World Tour
            </button>
          </div>
        )}
      </div>
      <GuidePanel open={guideOpen} onClose={() => setGuideOpen(false)} game="bj21" advice={advice ? { title: advice.move === 'double' ? 'Double down' : advice.move[0].toUpperCase() + advice.move.slice(1), text: advice.reason } : null} />
      <Sheet open={help} onClose={() => setHelp(false)} title="How to play Blackjack 21" tall>
        <Rules21 />
      </Sheet>
      <Sheet open={leaving} onClose={() => setLeaving(false)} title="Leave this hand?">
        <p className="sheet-text">{career ? 'This stage attempt will end.' : 'You will lose the chips you have bet on it.'}</p>
        <div className="menu-list">
          <button className="pill secondary wide" onClick={() => setLeaving(false)}>
            Keep playing
          </button>
          <button className="pill danger wide" onClick={exit}>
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
  const [companions, setCompanions] = useState(2);
  useEffect(() => void resume21(), []);
  if (t) return <Table21 />;
  return (
    <div className="screen page">
      <AppHeader onBack={() => navigate('/')} backLabel="Home" />
      <div className="body narrow">
        <p className="eyebrow">Beat the dealer</p>
        <h1 className="title h2">Blackjack 21</h1>
        <p className="subtitle">Hit, stand, double or split. You have {fmt(p.chips)} free virtual chips.</p>
        <div className="seg five" role="radiogroup" aria-label="CPU players at your table">
          {[0, 1, 2, 3, 4].map((k) => (
            <button key={k} role="radio" aria-checked={companions === k} className={`seg-opt ${companions === k ? 'on' : ''}`} onClick={() => setCompanions(k)}>
              <strong>{k}</strong>
              <span>CPU</span>
            </button>
          ))}
        </div>
        <p className="quiet">CPU players share the table. They never play against you.</p>
        <div className="stack">
          <button
            className="pill primary big wide"
            data-testid="start-21"
            onClick={() => {
              unlockAudio();
              start21({ mode: 'free', venue: 0, stage: 0, companions, level: 'moderate' });
            }}
          >
            Take a seat <Icon name="next" />
          </button>
          <button className="pill secondary wide" onClick={() => navigate('/career/21')}>
            World Tour
          </button>
        </div>
        <section className="r21-page">
          <h2 className="title h3">The rules</h2>
          <Rules21 />
        </section>
      </div>
    </div>
  );
}
