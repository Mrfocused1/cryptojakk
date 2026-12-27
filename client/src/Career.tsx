import { useEffect, useRef, useState } from 'react';
import { type GameId, STAGES, STAGE_COUNT, VENUES, bj21Stage, rankOf, stageUnlocked, trophyCount, uk7Stage, venueUnlocked } from '@shared/progress';
import { AppHeader, Icon } from './components';
import { Skyline } from './Skyline';
import { Play21Page, careerConfig21, venueStyle } from './Table21';
import { useProfile } from './profile';
import { isReduced } from './prefs';
import { navigate } from './router';
import { unlockAudio } from './sound';
import { playCareer } from './store';
import { resume21, start21, useTable21 } from './bj21Session';

const LEVEL = { easy: 'Easy', moderate: 'Medium', hard: 'Hard' } as const;

function stageText(game: GameId, v: number, s: number): string {
  if (game === 'uk7') {
    const x = uk7Stage(v, s);
    return `${x.opponents} ${x.opponents === 1 ? 'opponent' : 'opponents'} · ${LEVEL[x.level]}${x.handsToWin > 1 ? ` · first to ${x.handsToWin}` : ''}`;
  }
  const x = bj21Stage(v, s);
  return `Turn ${x.startChips.toLocaleString('en-GB')} chips into ${x.targetChips.toLocaleString('en-GB')} in ${x.rounds} rounds`;
}

export function CareerPage({ game }: { game: GameId }) {
  const p = useProfile();
  const t21 = useTable21();
  const prog = p.career[game];
  const firstOpen = VENUES.findIndex((v) => (prog[v.id] ?? 0) < STAGE_COUNT);
  const [at, setAt] = useState(firstOpen < 0 ? 0 : firstOpen);
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (game === 'bj21') resume21();
  }, [game]);
  const show = (i: number, smooth = true) => {
    const el = rail.current?.children[i] as HTMLElement | undefined;
    if (!el || !rail.current) return;
    rail.current.scrollTo({ left: el.offsetLeft - (rail.current.clientWidth - el.clientWidth) / 2, behavior: smooth && !isReduced() ? 'smooth' : 'auto' });
  };
  useEffect(() => show(at, false), [game]); // eslint-disable-line react-hooks/exhaustive-deps
  if (game === 'bj21' && t21) return <Play21Page />;

  const onScroll = () => {
    const r = rail.current;
    if (!r) return;
    const mid = r.scrollLeft + r.clientWidth / 2;
    let best = 0;
    [...r.children].forEach((c, i) => {
      const d = (el: HTMLElement) => Math.abs(el.offsetLeft + el.clientWidth / 2 - mid);
      if (d(c as HTMLElement) < d(r.children[best] as HTMLElement)) best = i;
    });
    if (best !== at) setAt(best);
  };
  const play = (v: number, s: number) => {
    unlockAudio();
    if (game === 'uk7') playCareer(v, s);
    else start21(careerConfig21(v, s));
  };
  const trophies = trophyCount(prog);

  return (
    <div className="screen page career" style={venueStyle(at)}>
      <AppHeader onBack={() => navigate('/')} backLabel="Home" />
      <div className="body">
        <p className="eyebrow">World Tour</p>
        <h1 className="title h2">{game === 'uk7' ? 'UK7 Career' : 'Blackjack 21 Career'}</h1>
        <div className="tabs2" role="tablist" aria-label="Career">
          <button role="tab" aria-selected={game === 'uk7'} className={game === 'uk7' ? 'on' : ''} onClick={() => navigate('/career')}>
            UK7
          </button>
          <button role="tab" aria-selected={game === 'bj21'} className={game === 'bj21' ? 'on' : ''} onClick={() => navigate('/career/21')}>
            Blackjack 21
          </button>
        </div>
        <p className="career-rank">
          Rank <b>{rankOf(prog)}</b> · {trophies} of {VENUES.length} trophies
        </p>
        <div className="rolo-wrap">
          <button className="rolo-nav l" aria-label="Previous city" disabled={at === 0} onClick={() => show(at - 1)}>
            <Icon name="back" />
          </button>
          <div className="rolo" ref={rail} onScroll={onScroll} data-testid="rolodex">
            {VENUES.map((v, i) => {
              const done = prog[v.id] ?? 0;
              const open = venueUnlocked(prog, i);
              return (
                <article key={v.id} className={`venue ${i === at ? 'on' : ''} ${open ? '' : 'locked'}`} style={venueStyle(i)} data-testid={`venue-${v.id}`}>
                  <div className="venue-art">
                    <Skyline id={v.id} />
                    {done === STAGE_COUNT && <span className="venue-won"><Icon name="star" /> {v.trophy}</span>}
                    {!open && <span className="venue-lock"><Icon name="lock" /></span>}
                  </div>
                  <h2>{v.city}</h2>
                  <p className="venue-room">{v.room}</p>
                  {open ? (
                    <ol className="stages">
                      {STAGES.map((name, s) => {
                        const ok = stageUnlocked(prog, i, s);
                        return (
                          <li key={name}>
                            <button disabled={!ok} tabIndex={i === at ? 0 : -1} className={s < done ? 'done' : ok ? 'next' : ''} onClick={() => play(i, s)} data-testid={`stage-${i}-${s}`}>
                              <span>
                                <strong>{name}</strong>
                                <small>{stageText(game, i, s)}</small>
                              </span>
                              <Icon name={s < done ? 'star' : ok ? 'next' : 'lock'} />
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  ) : (
                    <p className="venue-need">Win the {VENUES[i - 1].trophy} in {VENUES[i - 1].city} to unlock.</p>
                  )}
                </article>
              );
            })}
          </div>
          <button className="rolo-nav r" aria-label="Next city" disabled={at === VENUES.length - 1} onClick={() => show(at + 1)}>
            <Icon name="next" />
          </button>
        </div>
      </div>
    </div>
  );
}
