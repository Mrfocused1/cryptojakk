import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Card, DEFAULT_MATCH_OPTIONS, DEFAULT_RULES, type HouseRules, type MatchOptions, houseRulesOf } from '@shared/engine';
import { MAX_BOTS_AI_MODE, NAME_MAX_LENGTH, normalizeRoomCode, sanitizeName } from '@shared/protocol';
import { AppHeader, Avatar, CardBack, CardFace, DecoChips, Icon, LogoTile, ChipStack, useMuted } from './components';
import { AVATAR_COLORS, AVATAR_ICONS, type Identity, randomGuest } from './identity';
import { navigate } from './router';
import { readStore, writeStore } from './storage';
import { LogoLoader } from './Loading';
import { clearJoinError, createFriendsRoom, ensureMultiplayer, joinCode, playAI, playNow, retryMultiplayer, setIdentity, toast, useApp } from './store';
import { playSfx, setMuted, unlockAudio } from './sound';
import { isReduced, setReduce, useReduce } from './prefs';
import { HandPicker, HandsSection } from './HandPicker';
import { OptionsEditor } from './Options';
import { BOT_LEVELS, type BotLevel } from '@shared/ai';
import { LevelStrip } from './Progress';
import { CityCard } from './Career';
import { ChipPile } from './chips';
import { getVolume, setVolume } from './sound';

const card = (id: string): Card => ({ id, rank: id.slice(0, -1) as Card['rank'], suit: id.slice(-1) as Card['suit'] });

/** The gold arc with the table slogan, as printed on the felt. */
export function TableArc({ className = '' }: { className?: string }) {
  return (
    <svg className={`table-arc ${className}`} viewBox="0 0 420 110" aria-hidden="true" focusable="false">
      <defs>
        <path id="cj-arc-path" d="M 40 30 Q 210 112 380 30" />
      </defs>
      <path d="M 6 24 Q 210 124 414 24" fill="none" stroke="#c4af78" strokeWidth="2" />
      <text fill="#e1cc94" fontSize="15" fontWeight="700" letterSpacing="2.6" textAnchor="middle">
        <textPath href="#cj-arc-path" startOffset="50%">
          FIRST TO EMPTY THEIR HAND WINS
        </textPath>
      </text>
      <g fill="#c4af78">
        <path transform="translate(8 0) scale(0.9) rotate(-12 18 24)" d="M18 6c4 5 9 7 9 12a4.500 4.500 0 0 1-7.600 3.200c0 2.400.5 4.400 1.900 6.800h-6.600c1.400-2.400 1.900-4.400 1.900-6.800A4.500 4.500 0 0 1 9 18c0-5 5-7 9-12z" />
        <path transform="translate(376 0) scale(0.9) rotate(12 18 24)" d="M18 6c4 5 9 7 9 12a4.500 4.500 0 0 1-7.600 3.200c0 2.400.5 4.400 1.900 6.800h-6.600c1.400-2.400 1.900-4.400 1.900-6.800A4.500 4.500 0 0 1 9 18c0-5 5-7 9-12z" />
      </g>
    </svg>
  );
}

function Panel({ icon, art, title, text, onClick, testid, go = true, lock = false }: { icon: string; art?: string; title: string; text: string; onClick?: () => void; testid?: string; go?: boolean; lock?: boolean }) {
  const inner = (
    <>
      {art ? <img className="row-art" src={`/art/icon-${art}.webp`} alt="" width="46" height="46" draggable={false} /> : <Icon name={icon} className="row-ico" />}
      <span className="row-t">
        <strong>{title}</strong>
        <small>{text}</small>
      </span>
      {lock && <Icon name="lock" className="row-meta" />}
      {go && <Icon name="next" className="row-go" />}
    </>
  );
  return onClick ? (
    <button className="row" onClick={onClick} data-testid={testid}>
      {inner}
    </button>
  ) : (
    <div className="row static">{inner}</div>
  );
}

const FAQ: Array<{ q: string; a: string }> = [
  { q: 'How do I get started?', a: 'Tap Play Now. You are dealt in against a CPU player straight away: no sign-up, no download. Pick a name and avatar any time from the menu.' },
  { q: 'Is it casino blackjack?', a: 'There are two games. UK7 Blackjack is the UK card-shedding game (think Crazy Eights with power cards): the first player to get rid of all their cards wins. Blackjack 21 is the dealer game, played with free virtual chips.' },
  { q: 'What are sequences?', a: 'You can play several cards in one turn: the same rank, or the same suit one step up or down (2♥ 3♥ 4♥ 5♥). Tap them in the order you want them played and the game shows what the play will do before you commit.' },
  { q: 'What is Last Cards?', a: 'You must call Last Cards before the turn you go out on. It lasts one turn. If you empty your hand without it, your cards stay played, you pick up one card and the game goes on. A Queen can never be your last card either.' },
  { q: 'What are house rules?', a: 'Optional rules the host switches on before a match: flexible or strict Queen cover, mixed 2 / Jack stacking, Bring Backs, finishing on power cards and First Card Active. Everyone can see which are on, at the table and in the lobby.' },
  { q: 'Do I need an account?', a: 'No. Your display name and a secret seat key live in your browser only. Clearing your browser data removes them.' },
  { q: 'Can I play with friends?', a: 'Yes, 2 to 6 players. Create a private room and send the link or the five-letter code. Friends who join mid-hand watch and are dealt in next hand. Friends rooms need the multiplayer server to be online; solo games against 1 to 5 CPU players always work, even offline.' },
  { q: 'Does it cost anything? Is there real money?', a: 'It is free and there is no money in the game at all: no wallet, no deposits, no prizes and nothing to buy. Blackjack 21 uses free virtual chips that are worth nothing outside the game.' },
];

function Faq() {
  return (
    <div className="faq">
      {FAQ.map((f) => (
        <details key={f.q} className="faq-item">
          <summary>
            <span>{f.q}</span>
            <Icon name="down" className="faq-chev" />
          </summary>
          <p>{f.a}</p>
        </details>
      ))}
    </div>
  );
}

function HeroCards({ className = '' }: { className?: string }) {
  return (
    <div className={`hero-cards ${className}`} aria-hidden="true">
      <div className="hc-card c1">
        <CardFace card={card('AS')} />
      </div>
      <div className="hc-card c2">
        <CardFace card={card('KS')} />
      </div>
      <div className="hc-card c3">
        <CardBack />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ landing

/**
 * Fade-blur for the landing page: most elements blur and fade in as they enter the viewport and back out
 * as they leave it, in either scroll direction. Siblings are staggered on the way in. Skipped entirely
 * when the user asked for less motion.
 */
const FX_TARGETS = '.hero-copy > *, .fb, .sec > :not(.rows):not(.whys):not(.faq), .rows > *, .whys > *, .faq > *';
function useScrollReveal(root: React.RefObject<HTMLDivElement | null>) {
  // Layout effect: tag elements before the first paint so nothing flashes sharp and then blurs.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || isReduced() || typeof IntersectionObserver === 'undefined') return;
    const targets = [...el.querySelectorAll<HTMLElement>(FX_TARGETS)];
    for (const t of targets) {
      const i = t.parentElement ? [...t.parentElement.children].indexOf(t) : 0;
      t.style.setProperty('--d', `${Math.min(i, 6) * 70}ms`);
      t.classList.add('fx');
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) e.target.classList.toggle('in', e.isIntersecting);
      },
      { root: el, rootMargin: '-6% 0px -6% 0px', threshold: 0.12 },
    );
    for (const t of targets) io.observe(t);
    return () => {
      io.disconnect();
      for (const t of targets) t.classList.remove('fx', 'in');
    };
  }, [root]);
}

export function Landing() {
  const { identity } = useApp();
  const [busy, setBusy] = useState(false);
  // The header floats over the hero scene and gains a solid backing once the page scrolls under it.
  const [scrolled, setScrolled] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  useScrollReveal(bodyRef);
  const go = () => {
    unlockAudio();
    setBusy(true);
    playNow();
    setTimeout(() => setBusy(false), 1500);
  };
  return (
    <div className="screen page landing">
      <AppHeader
        className={`hdr-landing ${scrolled ? 'scrolled' : ''}`}
        nav={
          <nav className="hdr-nav" aria-label="Site">
            <button onClick={() => navigate('/blackjack-21')}>Blackjack 21</button>
            <button onClick={() => navigate('/career')}>World Tour</button>
            <button onClick={() => navigate('/how-to-play')}>How It Works</button>
            <button onClick={() => navigate('/progress')}>Progress</button>
            <button onClick={() => navigate('/hands')}>Hands</button>
          </nav>
        }
        extra={
          <>
            <button className="pill sm hdr-cta hdr-login" onClick={() => navigate('/profile')}>
              Profile
            </button>
            <button className="pill sm primary hdr-cta" onClick={go} disabled={busy}>
              Play Now
            </button>
          </>
        }
      />
      <div className="body" ref={bodyRef} onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 24)}>
        <section className="hero cine">
          <h1 className="pick-title">Which blackjack are you playing?</h1>
          <div className="pick">
            <div className="pick-side">
              <button className="pick-cards seven" onClick={go} disabled={busy} tabIndex={-1} aria-hidden="true">
                {['3H', '4H', '5H', '7S', '7C', 'JH', 'AS'].map((c, i) => (
                  <CardFace key={c} noTag card={card(c)} style={{ ['--n' as string]: i - 3 }} />
                ))}
              </button>
              <h2>UK7</h2>
              <p>The one from school. Seven cards each, match suit or number, and get rid of the lot before anyone else.</p>
              <button className="plaque green" onClick={go} disabled={busy} data-testid="play-now">
                {busy ? 'Dealing' : 'Deal me in'}
              </button>
            </div>
            <div className="pick-side">
              <button className="pick-cards two" onClick={() => navigate('/blackjack-21')} tabIndex={-1} aria-hidden="true">
                <CardFace noTag card={card('KH')} style={{ ['--n' as string]: -0.6 }} />
                <CardFace noTag card={card('AS')} style={{ ['--n' as string]: 0.6 }} />
                <ChipPile amount={680} size={92} />
              </button>
              <h2>21</h2>
              <p>The casino one. You against the dealer: get closer to 21 without going over. The chips are pretend.</p>
              <button className="plaque green" onClick={() => navigate('/blackjack-21')} data-testid="play-21">
                Take a seat
              </button>
            </div>
          </div>
        </section>

        <section className="feature-bar" aria-label="Highlights">
          <div className="fb">
            <img className="fb-ico" src="/art/icon-cards.webp" alt="" width="56" height="56" draggable={false} />
            <span>
              <strong>Two Rulebooks</strong>
              <small>UK7 card-shedding and dealer Blackjack 21.</small>
            </span>
          </div>
          <div className="fb">
            <img className="fb-ico" src="/art/icon-coins.webp" alt="" width="56" height="56" draggable={false} />
            <span>
              <strong>Free Virtual Chips</strong>
              <small>No deposits, no prizes, no real money.</small>
            </span>
          </div>
          <div className="fb">
            <img className="fb-ico" src="/art/icon-shield.webp" alt="" width="56" height="56" draggable={false} />
            <span>
              <strong>Fair Shuffles</strong>
              <small>Secure random deals and public rules.</small>
            </span>
          </div>
        </section>

        <section className="sec lobby-sec" id="modes">
          <p className="eyebrow">Choose a table</p>
          <h2 className="title h2">Game Lobby</h2>
          <p className="subtitle">Jump in against CPU players or set up a private table.</p>
          <div className="rows">
            <Panel icon="spade" art="bolt" title="Quick UK7 Game" text="Face one CPU, dealt in instantly" onClick={go} />
            <Panel icon="bot" art="robot" title="Play CPU" text="Take on one to five bots, pick your house rules" onClick={() => navigate('/ai')} testid="play-ai" />
            <Panel icon="users" art="users" title="Play Friends" text="Private room for 2 to 6, share a link" onClick={() => navigate('/friends')} testid="play-friends" lock />
            <Panel icon="hash" art="hash" title="Join with Code" text="Got a five-letter room code?" onClick={() => navigate('/friends')} />
          </div>
          <button className="pill secondary" data-testid="how-to-play" onClick={() => navigate('/how-to-play')}>
            <Icon name="help" /> How to Play
          </button>
          {identity && (
            <button className="profile-chip" onClick={() => navigate('/profile')} aria-label={`Edit profile: ${identity.name}`} data-testid="profile-chip">
              <Avatar avatar={identity.avatar} size={28} />
              <span>{identity.name}</span>
            </button>
          )}
        </section>

        <section className="tour-band">
          <div className="tour-fan" aria-hidden="true">
            {[1, 5, 3, 0].map((v, i) => (
              <CityCard key={v} venue={v} game="uk7" style={{ ['--n' as string]: i - 1.5 }} />
            ))}
          </div>
          <div>
            <h2>Eight cities to win</h2>
            <p>The World Tour starts in London and ends in Rio. Win the three stages in a city and you keep its card. Each game has its own tour.</p>
            <button className="plaque" onClick={() => navigate('/career')} data-testid="play-career">
              Start the tour
            </button>
            <LevelStrip />
            <p className="plain">
              <button onClick={() => navigate('/hands')}>Choose the hand you play with</button>
            </p>
          </div>
        </section>

        <section className="sec steps-sec">
          <p className="eyebrow">Get in the game</p>
          <h2 className="title h2">How It Works</h2>
          <p className="subtitle">From name to first card in three simple steps.</p>
          <div className="rows cols3">
            <Panel icon="user" art="person" title="1. Pick a name" text="Choose a nickname and avatar. No account needed." go={false} />
            <Panel icon="cards" art="cards" title="2. Start a game" text="Play a CPU, or send friends a room link." go={false} />
            <Panel icon="spade" art="spade" title="3. Dump your hand" text="Match suit or rank, play runs and call Last Cards before you go out." go={false} />
          </div>
          <button className="pill primary" onClick={go} disabled={busy}>
            Play Now <Icon name="next" />
          </button>
        </section>

        <section className="sec why-sec">
          <p className="eyebrow">Built for the table</p>
          <h2 className="title h2">Why Crypto Jakk</h2>
          <p className="subtitle">A quick, friendly card game with a modern look.</p>
          <div className="whys">
            <div className="why">
              <img className="why-art" src="/art/icon-spade.webp" alt="" width="52" height="52" draggable={false} />
              <span>
                <strong>Classic Gameplay</strong>
                <small>Match the top card, empty your hand. Easy to learn, hard to put down.</small>
              </span>
            </div>
            <div className="why">
              <img className="why-art" src="/art/icon-power.webp" alt="" width="52" height="52" draggable={false} />
              <span>
                <strong>Power Cards</strong>
                <small>2s, Jacks, 8s, Kings, Queens and wild Aces, plus runs and same-rank sets, keep every turn lively.</small>
              </span>
            </div>
            <div className="why">
              <img className="why-art" src="/art/icon-device.webp" alt="" width="52" height="52" draggable={false} />
              <span>
                <strong>Play Anywhere</strong>
                <small>Phone, tablet or desktop, with keyboard shortcuts at the table.</small>
              </span>
            </div>
            <div className="why">
              <img className="why-art" src="/art/icon-shield.webp" alt="" width="52" height="52" draggable={false} />
              <span>
                <strong>A Fair Game</strong>
                <small>Shuffles use a secure random number generator, and the rules are public.</small>
              </span>
            </div>
          </div>
        </section>

        <section className="sec faq-sec" id="faq">
          <p className="eyebrow">Quick answers</p>
          <h2 className="title h2">Frequently Asked Questions</h2>
          <Faq />
        </section>

        <section className="sec cta-sec">
          <HeroCards className="small" />
          <h2 className="title h2">Ready to Play?</h2>
          <p className="subtitle">Jump in against a CPU, or invite friends to a private table. It is free.</p>
          <button className="pill primary big" onClick={go} disabled={busy}>
            Play Now <Icon name="next" />
          </button>
          <div className="cta-foot">
            <span>
              <Icon name="info" /> A free card game. No sign-up and no money involved.
            </span>
            <LogoTile />
          </div>
        </section>
      </div>
      <DecoChips variant="bottom" />
    </div>
  );
}

// ------------------------------------------------------------------ guest entry

export function GuestEntry({ mode, invite, onDone }: { mode: 'new' | 'edit'; invite?: string; onDone?: () => void }) {
  const { identity } = useApp();
  const [seed] = useState<Identity>(() => identity ?? randomGuest());
  const [name, setName] = useState(identity ? seed.name : '');
  const [icon, setIcon] = useState(seed.avatar.icon && AVATAR_ICONS.includes(seed.avatar.icon) ? seed.avatar.icon : AVATAR_ICONS[0]);
  const [color, setColor] = useState(seed.avatar.color);
  const muted = useMuted();
  const reduce = useReduce();
  const clean = sanitizeName(name);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!clean) return;
    setIdentity({ name: clean, avatar: { icon, color } });
    onDone?.();
  };
  return (
    <form className="screen page guest" onSubmit={submit}>
      <AppHeader onBack={() => navigate('/')} backLabel={mode === 'edit' ? 'Back' : 'Home'} />
      <div className="body narrow">
        {invite && (
          <p className="invite-note">
            You're invited to room <b>{invite}</b>
          </p>
        )}
        <p className="eyebrow">{mode === 'edit' ? 'Your details' : 'Step 1 of 1'}</p>
        <h1 className="title h2">{mode === 'edit' ? 'Profile & Settings' : "Who's Playing?"}</h1>
        <p className="subtitle">{mode === 'edit' ? 'Change how you appear at the table and tune the game to your liking.' : 'Pick a name and an avatar. No account needed.'}</p>
        <div className="preview-row">
          <Avatar avatar={{ icon, color }} size={84} className="preview" />
        </div>
        <label className="field">
          <span>Display name</span>
          <input
            data-testid="name-input"
            value={name}
            maxLength={NAME_MAX_LENGTH}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your name"
            autoComplete="nickname"
            autoCapitalize="words"
            spellCheck={false}
            autoFocus
          />
          <em>{[...name].length}/{NAME_MAX_LENGTH}</em>
        </label>
        <fieldset className="pick">
          <legend>Pick an avatar</legend>
          <div className="emoji-grid">
            {AVATAR_ICONS.map((ic) => (
              <button type="button" key={ic} className={`pick-btn ${ic === icon ? 'on' : ''}`} onClick={() => setIcon(ic)} aria-pressed={ic === icon} aria-label={`Avatar ${ic}`}>
                <Avatar avatar={{ icon: ic, color }} size={34} />
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset className="pick">
          <legend>Pick a colour</legend>
          <div className="swatch-row">
            {AVATAR_COLORS.map((c) => (
              <button type="button" key={c} className={`swatch ${c === color ? 'on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-pressed={c === color} aria-label={`Colour ${c}`} />
            ))}
          </div>
        </fieldset>
        {mode === 'edit' && (
          <div className="rows settings" aria-label="Settings">
            <label className="row toggle">
              <Icon name={muted ? 'mute' : 'sound'} className="row-ico" />
              <span className="row-t">
                <strong>Sound</strong>
                <small>Card sounds and turn alerts</small>
              </span>
              <input type="checkbox" role="switch" checked={!muted} onChange={(e) => setMuted(!e.target.checked)} data-testid="sound-toggle" />
              <i className="switch" aria-hidden="true" />
            </label>
            {!muted && (
              <label className="volume">
                Volume
                <input type="range" min="0" max="100" step="5" defaultValue={getVolume()} onChange={(e) => setVolume(Number(e.target.value))} onPointerUp={() => (unlockAudio(), playSfx('chip'))} data-testid="volume" />
              </label>
            )}
            <label className="row toggle">
              <Icon name="motion" className="row-ico" />
              <span className="row-t">
                <strong>Reduce animation</strong>
                <small>Skip card flights, floating decoration and callouts</small>
              </span>
              <input type="checkbox" role="switch" checked={reduce} onChange={(e) => setReduce(e.target.checked)} data-testid="reduce-toggle" />
              <i className="switch" aria-hidden="true" />
            </label>
            <div className="row hands-row">
              <span className="row-t">
                <strong>Hands</strong>
                <small>Photographed hands hold and play your cards</small>
              </span>
              <HandPicker />
            </div>
          </div>
        )}
        <button className="pill primary big wide" type="submit" disabled={!clean} data-testid="guest-continue">
          {mode === 'edit' ? 'Save' : 'Continue'} <Icon name="next" />
        </button>
        <p className="quiet">No account needed. Your name and a secret seat key live only in this browser, so clearing your browser data removes them.</p>
      </div>
      <DecoChips variant="bottom" />
    </form>
  );
}

// ------------------------------------------------------------------ friends

/** Shown on every friends screen when the multiplayer server cannot be reached. Solo play is unaffected. */
export function MultiplayerOffline({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="offline-panel" role="alert" data-testid="mp-offline">
      <p className="eyebrow">Connection</p>
      <p className="title h3">Multiplayer is offline right now</p>
      <p className="subtitle">We couldn't reach the game server. Playing against CPU players still works anywhere, even without a connection.</p>
      <div className="stack">
        <button className="pill primary" data-testid="mp-retry" onClick={onRetry}>
          Retry <Icon name="next" />
        </button>
        <button className="pill secondary" data-testid="mp-play-ai" onClick={() => navigate('/ai')}>
          Play vs CPU instead
        </button>
        <button className="pill secondary" onClick={() => navigate('/')}>
          Home
        </button>
      </div>
    </div>
  );
}

const JOIN_MESSAGES: Record<string, string> = {
  ROOM_NOT_FOUND: "We couldn't find that room. It may have expired. Check the code or ask for a fresh link.",
  ROOM_FULL: 'That room is full (6 players).',
  GAME_IN_PROGRESS: 'That game has already started. Ask your friends for a rematch invite, or start your own room.',
};

export function joinErrorText(code: string, message: string): string {
  return JOIN_MESSAGES[code] ?? message;
}

export function PlayFriends() {
  const { joinError, joining, conn } = useApp();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    ensureMultiplayer();
    return () => clearJoinError();
  }, []);
  const cleaned = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 5);
  const valid = normalizeRoomCode(cleaned) !== null;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (cleaned.length < 5) return;
    unlockAudio();
    joinCode(cleaned);
  };
  return (
    <div className="screen page friends friends-page">
      <AppHeader onBack={() => navigate('/')} backLabel="Home" />
      <div className="body">
      <p className="eyebrow">Private tables</p>
      <h1 className="title h2">Play Friends</h1>
      {conn === 'unavailable' ? (
        <MultiplayerOffline onRetry={retryMultiplayer} />
      ) : (
        <>
      <p className="subtitle">Start a private room and send the link, or jump into one with a code.</p>
      <div className="friends-grid">
        <section className="fcard create">
          <h2 className="fcard-h">Start a room</h2>
          <p className="fcard-p">You get a code and a link to send. Choose house rules, add CPU players to fill empty seats (2 to 6 players), then deal.</p>
          <button
            className="pill primary wide"
            data-testid="create-room"
            disabled={busy}
            onClick={() => {
              unlockAudio();
              setBusy(true);
              createFriendsRoom();
              setTimeout(() => setBusy(false), 3000);
            }}
          >
            {busy && conn !== 'open' ? <LogoLoader size={13} /> : <>Create room <Icon name="next" /></>}
          </button>
        </section>
        <div className="or">
          <span>or join with a code</span>
        </div>
        <section className="fcard join">
          <h2 className="fcard-h">Join a room</h2>
          <p className="fcard-p">Got a code from a friend? Type it in, or paste the whole invite link.</p>
          <form onSubmit={submit} className="join-form">
            <input
              data-testid="code-input"
              className="code-input"
              value={cleaned}
              onChange={(e) => {
                setCode(e.target.value);
                if (joinError) clearJoinError();
              }}
              onPaste={(e) => {
                // Accept a pasted full invite link too.
                const t = e.clipboardData.getData('text');
                const m = /\/r\/([A-Za-z0-9]{5})/.exec(t);
                if (m) {
                  e.preventDefault();
                  setCode(m[1].toUpperCase());
                }
              }}
              placeholder="K7M2Q"
              inputMode="text"
              autoCapitalize="characters"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              maxLength={40}
              aria-label="Room code"
            />
            <button className="pill secondary" type="submit" disabled={cleaned.length < 5 || joining} data-testid="join-btn">
              {joining ? <LogoLoader size={11} /> : 'Join'}
            </button>
          </form>
          {cleaned.length === 5 && !valid && <p className="error-text">Room codes never contain 0, O, 1 or I. Double-check the code.</p>}
          {joinError && (
            <p className="error-text" role="alert" data-testid="join-error">
              {joinErrorText(joinError.code, joinError.message)}
            </p>
          )}
        </section>
      </div>
        </>
      )}
      </div>
      <DecoChips variant="bottom" />
    </div>
  );
}

// ------------------------------------------------------------------ play CPU

const AI_SETUP_KEY = 'cj.aiSetup';
/** Bumped when a default changes: v2 = mixed stacking on by default (2026-11-19). Older saves drop that one choice. */
const AI_SETUP_VERSION = 2;
interface AiSetup {
  level?: BotLevel;
  v?: number;
  n: number;
  houseRules: HouseRules;
  options: MatchOptions;
}
function loadAiSetup(): AiSetup {
  const def: AiSetup = { n: 2, houseRules: houseRulesOf(DEFAULT_RULES), options: { ...DEFAULT_MATCH_OPTIONS } };
  try {
    const o = JSON.parse(readStore(AI_SETUP_KEY) ?? 'null') as Partial<AiSetup> | null;
    if (!o) return def;
    const hr = { ...def.houseRules };
    for (const k of Object.keys(hr) as Array<keyof HouseRules>) {
      if (k === 'mixedStacking' && o.v !== AI_SETUP_VERSION) continue; // saved under the old default
      if (typeof o.houseRules?.[k] === 'boolean') hr[k] = o.houseRules[k] as boolean;
    }
    const hands = [1, 3, 5].includes(o.options?.handsToWin as number) ? (o.options?.handsToWin as MatchOptions['handsToWin']) : 1;
    const n = Number.isInteger(o.n) && (o.n as number) >= 1 && (o.n as number) <= MAX_BOTS_AI_MODE ? (o.n as number) : 2;
    return { n, level: BOT_LEVELS.find((l) => l === o.level), houseRules: hr, options: { handsToWin: hands, turnSeconds: 0 } };
  } catch {
    return def;
  }
}

export function PlayAI() {
  const [setup, setSetup] = useState<AiSetup>(loadAiSetup);
  const [busy, setBusy] = useState(false);
  const { n, houseRules, options } = setup;
  const level = setup.level ?? 'moderate';
  const update = (p: Partial<AiSetup>) =>
    setSetup((cur) => {
      const next = { ...cur, ...p, v: AI_SETUP_VERSION };
      writeStore(AI_SETUP_KEY, JSON.stringify(next));
      return next;
    });
  return (
    <div className="screen page friends ai-page">
      <AppHeader onBack={() => navigate('/')} backLabel="Home" />
      <div className="body narrow wide-ai">
        <p className="eyebrow">Solo table</p>
        <h1 className="title h2">Play CPU</h1>
        <p className="subtitle">How many CPU opponents do you want to beat?</p>
        <div className="seg five" role="radiogroup" aria-label="Number of opponents">
          {[1, 2, 3, 4, 5].map((k) => (
            <button key={k} role="radio" aria-checked={n === k} className={`seg-opt ${n === k ? 'on' : ''}`} onClick={() => update({ n: k })} data-testid={`bots-${k}`}>
              <strong>{k}</strong>
              <span>CPU</span>
            </button>
          ))}
        </div>
        <div className="seat-preview" aria-hidden="true">
          {Array.from({ length: n }, (_, i) => (
            <span key={i} className="sp-bot">
              <Icon name="bot" />
            </span>
          ))}
          <span className="sp-you">You</span>
        </div>
        <div className="switch2 three" role="radiogroup" aria-label="Difficulty">
          {BOT_LEVELS.map((l) => (
            <button key={l} role="radio" aria-checked={level === l} onClick={() => update({ level: l })} data-testid={`level-${l}`}>
              {{ easy: 'Easy', moderate: 'Medium', hard: 'Hard' }[l]}
            </button>
          ))}
        </div>
        <section className="ai-opts" aria-label="Match options and house rules">
          <h2 className="opt-title">Match options</h2>
          <OptionsEditor
            houseRules={houseRules}
            options={options}
            editable
            showTimer={false}
            onHouseRules={(p) => update({ houseRules: { ...houseRules, ...p } })}
            onOptions={(p) => update({ options: { ...options, ...p } })}
          />
          <p className="opt-note">The turn timer is for friends rooms. CPU players play at their own pace.</p>
        </section>
        <HandsSection />
        <div className="sticky-cta">
          <button
            className="pill primary big wide"
            data-testid="start-ai"
            disabled={busy}
            onClick={() => {
              unlockAudio();
              setBusy(true);
              playAI(n, houseRules, { handsToWin: options.handsToWin }, level);
              setTimeout(() => setBusy(false), 1500);
            }}
          >
            Start game <Icon name="next" />
          </button>
        </div>
      </div>
      <DecoChips variant="bottom" />
    </div>
  );
}

/** Shown when the server speaks a newer protocol than this page. */
export function UpdateScreen() {
  return (
    <div className="screen page update-screen" data-testid="update-screen" role="alert">
      <div className="body narrow center">
        <p className="eyebrow">New version</p>
        <h1 className="title h2">Please refresh</h1>
        <p className="subtitle">A new version of Crypto Jakk is available. Refresh the page to keep playing with your friends.</p>
        <div className="stack">
          <button className="pill primary big" data-testid="reload" onClick={() => location.reload()}>
            Refresh now <Icon name="next" />
          </button>
        </div>
        <p className="quiet">Games against CPU players on this device are not affected.</p>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ deep link join

export function JoinFlow({ code: raw }: { code: string }) {
  const { joinError, joining, conn } = useApp();
  const code = normalizeRoomCode(raw);
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (code && sent.current !== code) {
      sent.current = code;
      joinCode(code);
    }
    return () => clearJoinError();
  }, [code]);
  const retry = () => code && joinCode(code);
  return (
    <div className="screen page join-flow">
      <AppHeader onBack={() => navigate('/')} backLabel="Home" />
      <div className="body narrow center">
      {conn === 'unavailable' ? (
        <MultiplayerOffline onRetry={retry} />
      ) : !code ? (
        <>
          <p className="error-text big">That invite link doesn't look right.</p>
          <button className="pill secondary" onClick={() => navigate('/friends')}>
            Enter a code instead
          </button>
        </>
      ) : joinError ? (
        <>
          <p className="error-text big" role="alert" data-testid="join-error">
            {joinErrorText(joinError.code, joinError.message)}
          </p>
          <div className="stack">
            {joinError.code === 'ROOM_FULL' && (
              <button className="pill secondary" onClick={retry}>
                Try again
              </button>
            )}
            <button className="pill primary" onClick={() => navigate('/friends')}>
              Create your own room
            </button>
            <button className="pill secondary" onClick={() => navigate('/')}>
              Home
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="joining tilt" data-testid="joining">
            Joining room <b>{code}</b>
          </p>
          <p className="quiet">{conn === 'open' ? (joining ? 'Grabbing a seat...' : 'One moment...') : 'Connecting...'}</p>
        </>
      )}
      </div>
      <DecoChips variant="bottom" />
    </div>
  );
}
