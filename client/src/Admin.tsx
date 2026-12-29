// Staff page at /admin: who is playing, and what. The figures come from the game server and need the admin passcode.
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import type { AdminStats, Doing, Period } from '@shared/admin';
import { AppHeader, Avatar } from './components';
import { navigate } from './router';
import { apiUrl } from './telemetry';

const KEY = 'cj.admin';
const REFRESH_MS = 15_000;
const PERIODS: Array<[Period, string]> = [['today', 'Today'], ['week', '7 days'], ['month', '30 days'], ['all', 'All']];
const BEFORE: Record<Period, string> = { today: 'Yesterday', week: 'Previous 7 days', month: 'Previous 30 days', all: '' };
const DOING: Record<Doing, string> = { menu: 'Looking around', uk7: 'Playing UK7', bj21: 'Playing Blackjack 21' };
const UNREACHABLE = "The game server can't be reached. Check that it is running, then try again.";

const n = (x: number) => x.toLocaleString('en-GB');
const clock = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function readSession(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}
function writeSession(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(KEY, token);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* blocked storage: signed in until the page reloads */
  }
}

/** Throws when the answer did not come from the game server (offline, or a host that only serves files). */
async function call<T>(path: string, init: RequestInit): Promise<{ status: number; body: T & { error?: string } }> {
  const res = await fetch(apiUrl(path), { ...init, signal: AbortSignal.timeout(10_000) });
  if (!res.headers.get('content-type')?.includes('json')) throw new Error('not the game server');
  return { status: res.status, body: await res.json() };
}

function SignIn({ onToken, note }: { onToken: (t: string) => void; note: string | null }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState(note);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { status, body } = await call<{ token?: string }>('/admin/login', { method: 'POST', body: JSON.stringify({ passcode: code }) });
      if (body.token) return onToken(body.token);
      if (status === 429) setError('Too many wrong tries. Wait 15 minutes, then try again.');
      else if (status === 503) setError('Admin has no passcode yet. Set ADMIN_PASSCODE (8 characters or more) on the server and restart it.');
      else if (status === 401) setError('That passcode is not right.');
      else setError(UNREACHABLE);
    } catch {
      setError(UNREACHABLE);
    }
    setBusy(false);
  };
  return (
    <div className="body card-room admin-gate">
      <h1>Admin</h1>
      <p className="plain">For Crypto Jakk staff. Enter the passcode to see players and matches.</p>
      <form onSubmit={submit}>
        <label className="field">
          <span>Passcode</span>
          <input type="password" autoComplete="current-password" value={code} onChange={(e) => setCode(e.target.value)} data-testid="admin-passcode" />
        </label>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <button className="plaque green wide" disabled={busy || !code} data-testid="admin-open">
          {busy ? 'Opening' : 'Open the dashboard'}
        </button>
      </form>
    </div>
  );
}

function Versus({ uk7, bj21 }: { uk7: number; bj21: number }) {
  const total = uk7 + bj21;
  const rows: Array<[string, string, number]> = [['UK7', 'uk7', uk7], ['Blackjack 21', 'bj21', bj21]];
  return (
    <dl className="versus">
      {rows.map(([name, cls, count]) => (
        <div key={cls} data-testid={`versus-${cls}`}>
          <dt>{name}</dt>
          <dd>
            <b>{n(count)}</b> {total > 0 && <small>{Math.round((count / total) * 100)}%</small>}
          </dd>
          <span className="versus-rail" aria-hidden="true">
            {count > 0 && <i className={cls} style={{ width: `${(count / total) * 100}%` }} />}
          </span>
        </div>
      ))}
    </dl>
  );
}

function Dashboard({ token, onSignOut }: { token: string; onSignOut: (note?: string) => void }) {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [failed, setFailed] = useState(false);
  const [period, setPeriod] = useState<Period>('today');
  const loading = useRef(false);

  const load = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const { status, body } = await call<AdminStats>(`/admin/stats?day=${new Date().setHours(0, 0, 0, 0)}`, { headers: { Authorization: `Bearer ${token}` } });
      if (status === 401) return onSignOut('You have been signed out. Enter the passcode again.');
      if (status !== 200) throw new Error(String(status));
      setStats(body);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      loading.current = false;
    }
  }, [token, onSignOut]);

  useEffect(() => {
    void load();
    const ifSeen = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const t = setInterval(ifSeen, REFRESH_MS);
    document.addEventListener('visibilitychange', ifSeen);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', ifSeen);
    };
  }, [load]);

  const p = stats?.periods[period];
  return (
    <div className="body card-room admin">
      <div className="admin-top">
        <h1>Admin</h1>
        <p className="plain" data-testid="admin-updated">
          {stats ? `Updated ${clock(stats.at)}` : failed ? '' : 'Loading'}
          <button onClick={() => void load()}>Refresh</button>
          {!stats?.open && <button onClick={() => onSignOut()}>Sign out</button>}
        </p>
      </div>
      {failed && (
        <p className="error-text" role="alert">
          {stats ? "The game server can't be reached. These figures may be out of date." : UNREACHABLE}
        </p>
      )}
      {stats?.open && <p className="plain admin-open">Open for testing: anyone can see this page, so players' names are hidden.</p>}
      {stats && p && (
        <div className="admin-cols">
          <div>
            <dl className="score figures">
              <div>
                <dt>Total players</dt>
                <dd data-testid="total-players">{n(stats.players)}</dd>
              </div>
              <div>
                <dt>Online now</dt>
                <dd data-testid="online-now">{n(stats.onlineCount)}</dd>
              </div>
            </dl>
            <div className="switch2 admin-period" role="radiogroup" aria-label="Period">
              {PERIODS.map(([id, label]) => (
                <button key={id} type="button" role="radio" aria-checked={period === id} onClick={() => setPeriod(id)} data-testid={`period-${id}`}>
                  {label}
                </button>
              ))}
            </div>
            <dl className="score figures">
              <div>
                <dt>New sign-ups</dt>
                <dd data-testid="sign-ups">{n(p.signUps)}</dd>
                {p.before && <dd className="was">{BEFORE[period]}: {n(p.before.signUps)}</dd>}
              </div>
              <div>
                <dt>Matches played</dt>
                <dd data-testid="matches">{n(p.uk7 + p.bj21)}</dd>
                {p.before && <dd className="was">{BEFORE[period]}: {n(p.before.uk7 + p.before.bj21)}</dd>}
              </div>
            </dl>
            <h2>UK7 vs Blackjack 21</h2>
            <Versus uk7={p.uk7} bj21={p.bj21} />
          </div>
          <section>
            <h2>Who's online</h2>
            {stats.online.length === 0 ? (
              <p className="plain">Nobody is online right now.</p>
            ) : (
              <ul className="online" data-testid="online-list">
                {stats.online.map((o, i) => (
                  <li key={i}>
                    <Avatar avatar={o.avatar ?? { color: '#16171a' }} size={42} />
                    <strong>{o.name ?? 'New visitor'}</strong>
                    <small>{DOING[o.doing]}</small>
                  </li>
                ))}
              </ul>
            )}
            {stats.onlineCount > stats.online.length && <p className="plain">and {n(stats.onlineCount - stats.online.length)} more.</p>}
          </section>
          <p className="plain admin-note">
            Counting began on {new Date(stats.since).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}. A player is one browser that has picked a name or started a game. A match is one finished hand of UK7 or one round of Blackjack 21.
          </p>
        </div>
      )}
    </div>
  );
}

export function AdminPage() {
  const [token, setToken] = useState(readSession);
  const [note, setNote] = useState<string | null>(null);
  // Without a session, ask once whether the page is open (testing); if not, show the passcode form.
  const [asking, setAsking] = useState(!token);
  useEffect(() => {
    if (!asking) return;
    call('/admin/stats', {})
      .then(({ status }) => status === 200 && setToken('open'))
      .catch(() => undefined)
      .finally(() => setAsking(false));
  }, [asking]);
  const signOut = useCallback((why?: string) => {
    writeSession(null);
    setNote(why ?? null);
    setToken(null);
  }, []);
  return (
    <div className="screen page">
      <AppHeader onBack={() => navigate('/')} backLabel="Home" />
      {asking ? <div className="body" /> : token ? <Dashboard token={token} onSignOut={signOut} /> : <SignIn note={note} onToken={(t) => (writeSession(t), setToken(t))} />}
    </div>
  );
}
