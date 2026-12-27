import { useState } from 'react';
import { ACHIEVEMENTS, HAND_COSMETICS, VENUES, challengesFor, dayKey, handUnlocked, levelOf } from '@shared/progress';
import { AppHeader, Icon } from './components';
import { HAND_VARIANTS, handImage } from './hands';
import { useLastAward, useProfile } from './profile';
import { setHands, useHands } from './prefs';
import { navigate } from './router';

/** "+40 XP" plus anything just earned. */
export function AwardLine() {
  const a = useLastAward();
  if (!a || !a.xp) return null;
  return (
    <p className="award" data-testid="award">
      <b>+{a.xp} XP</b>
      {[...a.achievements.map((x) => `Achievement: ${x.title}`), ...a.challenges.map((c) => `Daily done: ${c.title}`)].map((t) => (
        <span key={t}>{t}</span>
      ))}
    </p>
  );
}

function Bar({ value, max }: { value: number; max: number }) {
  return (
    <i className="bar" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={max}>
      <u style={{ width: `${Math.min(100, (value / max) * 100)}%` }} />
    </i>
  );
}

export function LevelStrip() {
  const p = useProfile();
  const l = levelOf(p.xp);
  return (
    <button className="level-strip" onClick={() => navigate('/progress')} data-testid="level-strip">
      <b>Level {l.level}</b>
      <Bar value={l.into} max={l.need} />
      <small>
        {l.into}/{l.need} XP
      </small>
    </button>
  );
}

export function ProgressPage() {
  const p = useProfile();
  const day = dayKey(new Date());
  const daily = p.daily.day === day ? p.daily.progress : {};
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '0%');
  const settled = p.bj21.won + p.bj21.lost + p.bj21.pushed;
  return (
    <div className="screen page">
      <AppHeader onBack={() => navigate('/')} backLabel="Home" />
      <div className="body narrow progress">
        <h1 className="title h2">Your Progress</h1>
        <LevelStrip />
        <h2>Today's challenges</h2>
        <ul className="plist">
          {challengesFor(day).map((c) => {
            const n = Math.min(c.goal, daily[c.id] ?? 0);
            return (
              <li key={c.id} className={n >= c.goal ? 'done' : ''}>
                <span>
                  <strong>{c.title}</strong>
                  <Bar value={n} max={c.goal} />
                </span>
                <em>{n >= c.goal ? 'Done' : `${n}/${c.goal} · ${c.xp} XP`}</em>
              </li>
            );
          })}
        </ul>
        <h2>UK7 Blackjack</h2>
        <dl className="stats">
          <div><dt>Played</dt><dd>{p.uk7.played}</dd></div>
          <div><dt>Won</dt><dd>{p.uk7.won}</dd></div>
          <div><dt>Win rate</dt><dd>{pct(p.uk7.won, p.uk7.played)}</dd></div>
          <div><dt>Best streak</dt><dd>{p.uk7.best}</dd></div>
        </dl>
        <h2>Blackjack 21</h2>
        <dl className="stats">
          <div><dt>Rounds</dt><dd>{p.bj21.rounds}</dd></div>
          <div><dt>Hands won</dt><dd>{p.bj21.won}</dd></div>
          <div><dt>Win rate</dt><dd>{pct(p.bj21.won, settled)}</dd></div>
          <div><dt>Blackjacks</dt><dd>{p.bj21.blackjacks}</dd></div>
        </dl>
        <h2>Trophies</h2>
        {p.trophies.length === 0 ? (
          <p className="quiet">Win all three stages in a city to earn its trophy.</p>
        ) : (
          <ul className="trophies">
            {p.trophies.map((t) => {
              const v = VENUES.find((x) => x.id === t.venue)!;
              return (
                <li key={`${t.game}${t.venue}`} style={{ color: v.accent }}>
                  <Icon name="star" />
                  <strong>{v.trophy}</strong>
                  <small>{t.game === 'uk7' ? 'UK7' : 'Blackjack 21'}</small>
                </li>
              );
            })}
          </ul>
        )}
        <h2>Achievements</h2>
        <ul className="plist">
          {ACHIEVEMENTS.map((a) => (
            <li key={a.id} className={p.achievements[a.id] ? 'done' : ''}>
              <span>
                <strong>{a.title}</strong>
                <small>{a.text}</small>
              </span>
              <em>{p.achievements[a.id] ? 'Done' : `${a.xp} XP`}</em>
            </li>
          ))}
        </ul>
        <p className="quiet">Progress is saved in this browser only. Clearing your browser data removes it.</p>
      </div>
    </div>
  );
}

export function unlockText(id: string): string {
  const c = HAND_COSMETICS.find((h) => h.id === id);
  if (!c) return '';
  const parts = [c.level && `reach level ${c.level}`, c.trophies && `win ${c.trophies} ${c.trophies === 1 ? 'trophy' : 'trophies'}`].filter(Boolean).join(' or ');
  return parts && parts[0].toUpperCase() + parts.slice(1);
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
      <div className="body narrow showroom">
        <h1 className="title h2">Hand Collection</h1>
        <div className={`show-stage tier-${c.tier}`}>
          <img key={`${id}${pose}`} src={handImage(id, pose === 'hold' ? 'hold-back' : 'reach')} alt={`${label(id)} hand, ${pose === 'hold' ? 'holding' : 'playing a card'}`} />
          {pose === 'hold' && <img key={`${id}t`} src={handImage(id, 'hold-thumb')} alt="" />}
        </div>
        <div className="tabs2" role="tablist" aria-label="Pose">
          <button role="tab" aria-selected={pose === 'hold'} className={pose === 'hold' ? 'on' : ''} onClick={() => setPose('hold')}>Holding</button>
          <button role="tab" aria-selected={pose === 'reach'} className={pose === 'reach' ? 'on' : ''} onClick={() => setPose('reach')}>Playing</button>
        </div>
        <p className={`tier tier-${c.tier}`}>{c.tier}</p>
        <h2 className="title h3">{label(id)}</h2>
        <p className="subtitle">{c.about}</p>
        <button className="pill primary wide" disabled={!open || equipped === id} onClick={() => setHands(id)} data-testid="equip">
          {equipped === id ? 'Equipped' : open ? 'Equip' : unlockText(id)}
        </button>
        <div className="show-grid">
          {HAND_COSMETICS.map((h) => (
            <button key={h.id} className={`tier-${h.tier} ${h.id === id ? 'on' : ''} ${handUnlocked(p, h.id) ? '' : 'locked'}`} onClick={() => setId(h.id)} aria-label={`${label(h.id)}, ${h.tier}${handUnlocked(p, h.id) ? '' : ', locked'}`}>
              <img src={handImage(h.id, 'thumb')} alt="" loading="lazy" />
              <span>{label(h.id)}</span>
              {!handUnlocked(p, h.id) && <Icon name="lock" />}
            </button>
          ))}
        </div>
        <p className="quiet">Hands change how the table looks, never how it plays. Nothing here costs money.</p>
      </div>
    </div>
  );
}
