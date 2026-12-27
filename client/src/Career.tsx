import { type CSSProperties, type PointerEvent, useEffect, useRef, useState } from 'react';
import { type GameId, STAGES, STAGE_COUNT, VENUES, bj21Stage, rankOf, stageUnlocked, trophyCount, uk7Stage, venueUnlocked } from '@shared/progress';
import type { Suit } from '@shared/engine/cards';
import { AppHeader, SuitIcon } from './components';
import { Play21Page, careerConfig21, feltStyle } from './Table21';
import { useProfile } from './profile';
import { navigate } from './router';
import { playSfx, unlockAudio } from './sound';
import { playCareer } from './store';
import { PHOTO_CREDIT } from './credits';
import { resume21, start21, useTable21 } from './bj21Session';

/** Eight cities, and 7 through Ace is eight cards: each city is one card of the suit. */
export const CITY_RANKS = ['7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const;
export const GAME_SUIT: Record<GameId, Suit> = { uk7: 'S', bj21: 'H' };

export function CityCard({ venue, game, down = false, className = '', style }: { venue: number; game: GameId; down?: boolean; className?: string; style?: CSSProperties }) {
  const v = VENUES[venue];
  const corner = (
    <>
      <b className={CITY_RANKS[venue] === '10' ? 'ten' : undefined}>{CITY_RANKS[venue]}</b>
      <SuitIcon suit={GAME_SUIT[game]} />
    </>
  );
  return (
    <div className={`city-card ${game === 'bj21' ? 'red' : ''} ${down ? 'down' : ''} ${className}`} style={style}>
      <div className="city-face">
        <span className="city-ix">{corner}</span>
        <img src={`/art/tour/${v.id}.webp`} alt="" draggable={false} loading="lazy" />
        <span className="city-ix br">{corner}</span>
      </div>
      <div className="city-back card back" />
    </div>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${['No', 'One', 'Two', 'Three', 'Four', 'Five'][n] ?? n} ${n === 1 ? one : many}`;
const LEVEL = { easy: 'playing an easy game', moderate: 'who know what they are doing', hard: 'at full strength' } as const;
const LEVEL_ONE = { easy: 'playing an easy game', moderate: 'who knows what they are doing', hard: 'at full strength' } as const;

function brief(game: GameId, v: number, s: number): string {
  if (game === 'uk7') {
    const x = uk7Stage(v, s);
    return `${plural(x.opponents, 'opponent')} ${(x.opponents === 1 ? LEVEL_ONE : LEVEL)[x.level]}. ${x.handsToWin > 1 ? `First to win ${x.handsToWin} hands takes it.` : 'One hand decides it.'}`;
  }
  const x = bj21Stage(v, s);
  return `You sit down with ${x.startChips.toLocaleString('en-GB')} chips and have ${x.rounds} rounds to reach ${x.targetChips.toLocaleString('en-GB')}.`;
}

export function CareerPage({ game }: { game: GameId }) {
  const p = useProfile();
  const t21 = useTable21();
  const prog = p.career[game];
  const open = VENUES.findIndex((v) => (prog[v.id] ?? 0) < STAGE_COUNT);
  const [at, setAt] = useState(open < 0 ? 0 : open);
  const [picked, setPicked] = useState<number | null>(null);
  const [drag, setDrag] = useState(0);
  const start = useRef<{ x: number; id: number } | null>(null);

  useEffect(() => {
    if (game === 'bj21') resume21();
    setAt(open < 0 ? 0 : open);
    setPicked(null);
  }, [game]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (i: number) => {
    const to = Math.max(0, Math.min(VENUES.length - 1, i));
    if (to === at) return;
    playSfx('flick');
    setAt(to);
    setPicked(null);
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (document.querySelector('.sheet-wrap')) return;
      if (e.key === 'ArrowRight') go(at + 1);
      if (e.key === 'ArrowLeft') go(at - 1);
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  });

  if (game === 'bj21' && t21) return <Play21Page />;

  const down = (e: PointerEvent<HTMLDivElement>) => {
    start.current = { x: e.clientX, id: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (start.current?.id === e.pointerId) setDrag(e.clientX - start.current.x);
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (start.current?.id !== e.pointerId) return;
    const dx = e.clientX - start.current.x;
    start.current = null;
    setDrag(0);
    if (Math.abs(dx) > 44) go(at - Math.sign(dx) * Math.max(1, Math.round(Math.abs(dx) / 190)));
    else if (Math.abs(dx) < 6) {
      // A tap on a neighbour brings it to the middle.
      const box = e.currentTarget.getBoundingClientRect();
      const off = (e.clientX - (box.left + box.width / 2)) / box.width;
      if (Math.abs(off) > 0.24) go(at + Math.sign(off));
    }
  };

  const v = VENUES[at];
  const done = prog[v.id] ?? 0;
  const unlocked = venueUnlocked(prog, at);
  const stage = picked ?? Math.min(done, STAGE_COUNT - 1);
  const trophies = trophyCount(prog);
  const play = () => {
    unlockAudio();
    if (game === 'uk7') playCareer(at, stage);
    else start21(careerConfig21(at, stage));
  };

  return (
    <div className="screen page tour felt-room" style={feltStyle(at)}>
      <AppHeader onBack={() => navigate('/')} backLabel="Home" />
      <div className="body tour-body">
        <div className="tour-top">
          <h1>World Tour</h1>
          <div className="switch2" role="tablist" aria-label="Game">
            {(['uk7', 'bj21'] as const).map((g) => (
              <button key={g} role="tab" aria-label={g === 'uk7' ? 'UK7' : 'Blackjack 21'} aria-selected={game === g} onClick={() => navigate(g === 'uk7' ? '/career' : '/career/21')}>
                <SuitIcon suit={GAME_SUIT[g]} /> {g === 'uk7' ? 'UK7' : <span><span className="long">Blackjack </span>21</span>}
              </button>
            ))}
          </div>
        </div>

        <div className="deck" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => ((start.current = null), setDrag(0))} data-testid="rolodex">
          {VENUES.map((x, i) => {
            const d = i - at + drag / 190;
            const far = Math.min(3.4, Math.abs(d));
            return (
              <CityCard
                key={x.id}
                venue={i}
                game={game}
                // Cities you have not reached lie face down; the one you stop on turns over so you can see where you are headed.
                down={!venueUnlocked(prog, i) && i !== at}
                className={`${i === at ? 'front' : ''} ${start.current ? 'held' : ''}`}
                style={{ ['--x' as string]: `${Math.sign(d) * (far * 62 - Math.max(0, far - 1) * 22)}%`, ['--r' as string]: `${d * 5}deg`, ['--y' as string]: `${far * far * 5}px`, ['--s' as string]: String(1 - Math.min(0.24, far * 0.12)), zIndex: 20 - Math.round(Math.abs(d) * 2), visibility: Math.abs(d) > 3.3 ? 'hidden' : undefined } as CSSProperties}
              />
            );
          })}
        </div>

        <div className="ranks" role="group" aria-label="Cities">
          {VENUES.map((x, i) => (
            <button key={x.id} className={`rank-key ${i === at ? 'on' : ''} ${venueUnlocked(prog, i) ? '' : 'shut'}`} aria-label={x.city} aria-pressed={i === at} onClick={() => go(i)} data-testid={`venue-${x.id}`}>
              {CITY_RANKS[i]}
            </button>
          ))}
        </div>

        <section className="city" aria-live="polite">
          <h2>{v.city}</h2>
          <p className="city-room">{v.room}</p>
          <div className="spots" role="radiogroup" aria-label="Stages">
            {STAGES.map((name, s) => {
              const ok = unlocked && stageUnlocked(prog, at, s);
              return (
                <button key={name} role="radio" aria-checked={unlocked && stage === s} disabled={!ok} className={`spot ${unlocked && stage === s ? 'on' : ''}`} onClick={() => (playSfx('chip'), setPicked(s))} data-testid={`stage-${at}-${s}`}>
                  <span className="spot-ring">{s < done && <img src="/art/chips/face-50.webp" alt="Won" draggable={false} />}</span>
                  {name}
                </button>
              );
            })}
          </div>
          <p className="city-brief">{unlocked ? brief(game, at, stage) : `Win all three stages in ${VENUES[at - 1].city} to get a seat here.`}</p>
          {unlocked ? (
            <button className="plaque green wide" onClick={play} data-testid="play-stage">
              {stage < done ? 'Replay' : 'Play'} the {STAGES[stage].toLowerCase()}
            </button>
          ) : (
            <button className="plaque wide" onClick={() => go(Math.max(0, open))}>
              Go to {VENUES[Math.max(0, open)].city}
            </button>
          )}
          <p className="city-rank">
            {trophies === 0 ? `Your rank is ${rankOf(prog)}. Win a city to earn its trophy.` : `Your rank is ${rankOf(prog)}, with ${trophies} of 8 trophies.`}
          </p>
          <p className="city-credit">
            Photograph by <a href={PHOTO_CREDIT[v.id].page} target="_blank" rel="noreferrer">{PHOTO_CREDIT[v.id].by}</a>, {PHOTO_CREDIT[v.id].licence}
          </p>
        </section>
      </div>
    </div>
  );
}
