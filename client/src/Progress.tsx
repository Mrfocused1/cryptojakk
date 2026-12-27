import { useState } from 'react';
import { ACHIEVEMENTS, HAND_COSMETICS, VENUES, challengesFor, dayKey, handUnlocked, levelOf, rankOf } from '@shared/progress';
import { CityCard } from './Career';
import { Tray } from './chips';
import { AppHeader, CardFace, Icon } from './components';
import { HAND_VARIANTS, anchorsFor, fanLayout, handImage } from './hands';
import { useLastAward, useProfile } from './profile';
import { setHands, useHands } from './prefs';
import { navigate } from './router';
import { playSfx } from './sound';

/** What the last hand earned. */
export function AwardLine() {
  const a = useLastAward();
  if (!a || !a.xp) return null;
  const extra = [...a.achievements.map((x) => x.title), ...a.challenges.map((c) => c.title)];
  return (
    <p className="award" data-testid="award">
      <b>+{a.xp} XP</b> {extra.length > 0 && extra.join(', ')}
    </p>
  );
}

export function LevelStrip() {
  const p = useProfile();
  const l = levelOf(p.xp);
  return (
    <button className="level" onClick={() => navigate('/progress')} data-testid="level-strip">
      <span className="level-chip">
        <img src="/art/chips/face-50.webp" alt="" draggable={false} />
        <b>{l.level}</b>
      </span>
      <span className="level-t">
        Level {l.level}
        <Tray value={l.into} max={l.need} />
        <small>{l.need - l.into} XP to the next level</small>
      </span>
    </button>
  );
}

export function ProgressPage() {
  const p = useProfile();
  const day = dayKey(new Date());
  const daily = p.daily.day === day ? p.daily.progress : {};
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '–');
  const settled = p.bj21.won + p.bj21.lost + p.bj21.pushed;
  const lines: Array<[string, string | number, string | number]> = [
    ['Hands played', p.uk7.played, settled],
    ['Won', p.uk7.won, p.bj21.won],
    ['Win rate', pct(p.uk7.won, p.uk7.played), pct(p.bj21.won, settled)],
    ['Best run', p.uk7.best || '–', ''],
    ['Blackjacks', '', p.bj21.blackjacks || '–'],
    ['Tour rank', rankOf(p.career.uk7), rankOf(p.career.bj21)],
  ];
  return (
    <div className="screen page">
      <AppHeader onBack={() => navigate('/')} backLabel="Home" />
      <div className="body card-room">
        <h1>Your record</h1>
        <LevelStrip />

        <div className="score">
          <table>
            <thead>
              <tr>
                <td />
                <th scope="col">UK7</th>
                <th scope="col">21</th>
              </tr>
            </thead>
            <tbody>
              {lines.map(([name, a, b]) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <td>{a}</td>
                  <td>{b}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h2>Today</h2>
        <ul className="today">
          {challengesFor(day).map((c) => {
            const n = Math.min(c.goal, daily[c.id] ?? 0);
            return (
              <li key={c.id} className={n >= c.goal ? 'done' : ''}>
                <span className="today-chips" aria-hidden="true">
                  {Array.from({ length: c.goal }, (_, i) => (
                    <i key={i} className={i < n ? 'in' : ''} />
                  ))}
                </span>
                <strong>{c.title}</strong>
                <small>{n >= c.goal ? `Done, ${c.xp} XP earned` : `${n} of ${c.goal}, worth ${c.xp} XP`}</small>
              </li>
            );
          })}
        </ul>

        <h2>Cities won</h2>
        {p.trophies.length === 0 ? (
          <p className="plain">
            None yet. <button onClick={() => navigate('/career')}>Start in London</button>
          </p>
        ) : (
          <ul className="won">
            {p.trophies.map((t) => {
              const i = VENUES.findIndex((x) => x.id === t.venue);
              return (
                <li key={`${t.game}${t.venue}`}>
                  <CityCard venue={i} game={t.game} />
                  {VENUES[i].trophy}
                </li>
              );
            })}
          </ul>
        )}

        <h2>Feats</h2>
        <ul className="feats">
          {ACHIEVEMENTS.map((a) => (
            <li key={a.id} className={p.achievements[a.id] ? 'done' : ''}>
              <strong>{a.title}</strong>
              <span>{a.text}</span>
              <small>{p.achievements[a.id] ? 'Done' : `${a.xp} XP`}</small>
            </li>
          ))}
        </ul>
        <p className="plain">This record is kept in this browser. Clearing your browser data erases it.</p>
      </div>
    </div>
  );
}

export function unlockText(id: string): string {
  const c = HAND_COSMETICS.find((h) => h.id === id);
  if (!c) return '';
  const parts = [c.level && `reach level ${c.level}`, c.trophies && `win ${c.trophies} ${c.trophies === 1 ? 'city' : 'cities'}`].filter(Boolean).join(' or ');
  return parts && parts[0].toUpperCase() + parts.slice(1);
}

const SHOW = ['10', 'J', 'Q', 'K', 'A'] as const;

/** The hand as it looks at the table: holding a royal flush, or laying down its last card. */
function HandModel({ id, pose }: { id: string; pose: 'hold' | 'reach' }) {
  const a = anchorsFor(id);
  if (pose === 'reach') {
    const u = (n: number, of: number) => `${(n / of) * 100}%`;
    return (
      <div className="model reach" style={{ aspectRatio: `${a.reachW} / ${a.reachH}` }}>
        <img src={handImage(id, 'reach')} alt="" draggable={false} />
        <span className="model-card" style={{ left: u(a.reachCardX, a.reachW), top: u(a.reachCardY, a.reachH), width: u(a.reachCardW, a.reachW) }}>
          <CardFace noTag card={{ id: 'AS', rank: 'A', suit: 'S' }} />
        </span>
        <img src={handImage(id, 'reach-thumb')} alt="" draggable={false} />
      </div>
    );
  }
  const fan = fanLayout(5, a);
  return (
    <div className="model hold" style={{ aspectRatio: `${a.holdW} / ${a.holdH}` }}>
      <img src={handImage(id, 'hold-back')} alt="" draggable={false} />
      {fan.cards.map((c, i) => (
        <span key={i} className="model-card" style={{ left: `${((c.cx - a.cardW / 2) / a.holdW) * 100}%`, top: `${((c.cy - (a.cardW * 1.565) / 2) / a.holdH) * 100}%`, width: `${(a.cardW / a.holdW) * 100}%`, rotate: `${c.rot}deg` }}>
          <CardFace noTag card={{ id: `${SHOW[i]}S`, rank: SHOW[i], suit: 'S' }} />
        </span>
      ))}
      <img src={handImage(id, 'hold-thumb')} alt="" draggable={false} />
    </div>
  );
}

export function HandsPage() {
  const p = useProfile();
  const equipped = useHands();
  const [id, setId] = useState(HAND_COSMETICS.some((h) => h.id === equipped) ? equipped : HAND_COSMETICS[0].id);
  const [pose, setPose] = useState<'hold' | 'reach'>('hold');
  const c = HAND_COSMETICS.find((h) => h.id === id)!;
  const label = (x: string) => HAND_VARIANTS.find((v) => v.id === x)?.label ?? x;
  const open = handUnlocked(p, id);
  return (
    <div className="screen page">
      <AppHeader onBack={() => navigate('/')} backLabel="Home" />
      <div className="body hands-room">
        <button className="stage-hand" onClick={() => (playSfx(pose === 'hold' ? 'flick' : 'fan'), setPose(pose === 'hold' ? 'reach' : 'hold'))} aria-label={pose === 'hold' ? 'See it play a card' : 'See it hold cards'} data-testid="pose">
          <HandModel key={`${id}${pose}`} id={id} pose={pose} />
        </button>
        <div className="hand-info">
          <h1>{label(id)}</h1>
          <p className="hand-about">{c.about}</p>
          <p className="hand-tier">
            {c.tier}. {open ? (equipped === id ? 'You are wearing it.' : 'Yours to wear.') : `${unlockText(id)} to unlock it.`}
          </p>
          <button className="plaque green wide" disabled={!open || equipped === id} onClick={() => (playSfx('fan'), setHands(id))} data-testid="equip">
            {equipped === id ? 'Wearing' : open ? 'Wear this hand' : 'Locked'}
          </button>
          <ul className="hand-tray">
            {HAND_COSMETICS.map((h) => (
              <li key={h.id}>
                <button className={`${h.id === id ? 'on' : ''} ${handUnlocked(p, h.id) ? '' : 'locked'}`} onClick={() => (playSfx('pop'), setPose('hold'), setId(h.id))} aria-label={`${label(h.id)}, ${h.tier}${handUnlocked(p, h.id) ? '' : ', locked'}`}>
                  <img src={handImage(h.id, 'thumb')} alt="" loading="lazy" draggable={false} />
                  {!handUnlocked(p, h.id) && <Icon name="lock" />}
                </button>
              </li>
            ))}
          </ul>
          <p className="plain">Hands are for show. They never change your cards, and nothing here costs money.</p>
        </div>
      </div>
    </div>
  );
}
