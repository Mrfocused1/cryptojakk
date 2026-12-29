import { afterEach, describe, expect, it } from 'vitest';
import { createGameServer, type GameServer } from '../server/app';
import { AdminGate, ONLINE_MS, Stats } from '../server/stats';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 29, 12);
const midnight = Date.UTC(2026, 11, 29);
const who = { name: 'Ann', avatar: null, doing: 'menu' as const };

describe('stats', () => {
  it('counts players once, by the day they first came', () => {
    let now = T0 - 10 * DAY;
    const s = new Stats(':memory:', () => now);
    s.beat('a', who);
    now = T0 - 6 * DAY;
    s.beat('b', who);
    now = T0;
    s.beat('a', who);
    s.beat('c', who);
    const r = s.read(midnight);
    expect(r.players).toBe(3);
    expect([r.periods.today, r.periods.week, r.periods.month, r.periods.all].map((p) => p.signUps)).toEqual([1, 2, 3, 3]);
    // counting began 10 days ago: yesterday is known, the week before last week is not
    expect(r.periods.today.before).toEqual({ signUps: 0, uk7: 0, bj21: 0 });
    expect(r.periods.week.before).toBeNull();
    s.close();
  });

  it('shows a nameless visitor online without calling them a player, and drops the silent', () => {
    let now = T0;
    const s = new Stats(':memory:', () => now);
    s.beat('v', { ...who, name: null });
    expect(s.read(midnight)).toMatchObject({ players: 0, onlineCount: 1 });
    now += ONLINE_MS + 1;
    expect(s.read(midnight).onlineCount).toBe(0);
    s.close();
  });

  it('counts a resent match once, per game, and clamps silly times', () => {
    const s = new Stats(':memory:', () => T0);
    const m = [{ id: 'x:1', game: 'uk7' as const, at: T0 }, { id: 'x:2', game: 'bj21' as const, at: T0 + 99 * DAY }, { id: 'x:3', game: 'bj21' as const, at: T0 - 2 * DAY }];
    s.beat('a', who, m);
    s.beat('a', who, m);
    s.beat('b', who, [m[0]]);
    const r = s.read(midnight);
    expect(r.periods.today).toMatchObject({ uk7: 2, bj21: 1 });
    expect(r.periods.week).toMatchObject({ uk7: 2, bj21: 2 });
    s.close();
  });
});

describe('admin gate', () => {
  it('needs a long enough passcode, expires, and locks after ten wrong tries', () => {
    let now = T0;
    expect(new AdminGate(undefined).enabled).toBe(false);
    expect(new AdminGate('short').enabled).toBe(false);
    const g = new AdminGate('correct horse', () => now);
    const { token } = g.login('correct horse') as { token: string };
    expect(g.check(token)).toBe(true);
    expect(new AdminGate('another one', () => now).check(token)).toBe(false);
    expect(g.check(`${T0 + 99 * DAY}.${token.split('.')[1]}`)).toBe(false);
    now += DAY;
    expect(g.check(token)).toBe(false);
    for (let i = 0; i < 10; i++) expect(g.login('no')).toBe('wrong');
    expect(g.login('correct horse')).toBe('locked');
    now += 16 * 60_000;
    expect(g.login('correct horse')).toHaveProperty('token');
  });
});

describe('admin over HTTP', () => {
  let srv: GameServer;
  afterEach(() => srv.close());
  const start = async (adminPasscode?: string) => {
    srv = createGameServer({ adminPasscode, publicOrigin: 'https://jakk.example.com' });
    return `http://127.0.0.1:${await srv.listen(0)}/api`;
  };
  const post = (url: string, body: unknown) => fetch(url, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });

  it('takes a beat, then shows it only to a signed-in admin, never leaking the token', async () => {
    const api = await start('correct horse');
    const token = 'secret-token-0123456789';
    expect((await post(`${api}/beat`, { token, name: ' Ann ', doing: 'uk7', matches: [{ id: 'r:1', game: 'uk7', at: Date.now() }, { id: 'bad id', game: 'uk7', at: 1 }, null] })).status).toBe(200);
    expect((await fetch(`${api}/admin/stats`)).status).toBe(401);
    expect((await post(`${api}/admin/login`, { passcode: 'wrong' })).status).toBe(401);
    const session = ((await (await post(`${api}/admin/login`, { passcode: 'correct horse' })).json()) as { token: string }).token;
    const text = await (await fetch(`${api}/admin/stats`, { headers: { Authorization: `Bearer ${session}` } })).text();
    expect(text).not.toContain(token);
    expect(JSON.parse(text)).toMatchObject({ players: 1, onlineCount: 1, online: [{ name: 'Ann', doing: 'uk7' }], periods: { today: { signUps: 1, uk7: 1, bj21: 0 } } });
  });

  it('can be opened for testing, without giving out names', async () => {
    srv = createGameServer({ adminOpen: true });
    const api = `http://127.0.0.1:${await srv.listen(0)}/api`;
    await post(`${api}/beat`, { token: 'secret-token-0123456789', name: 'Ann', doing: 'uk7' });
    const text = await (await fetch(`${api}/admin/stats`)).text();
    expect(text).not.toContain('Ann');
    expect(JSON.parse(text)).toMatchObject({ open: true, players: 1, online: [{ name: 'Player', doing: 'uk7' }] });
  });

  it('refuses rubbish and stays shut without a passcode', async () => {
    const api = await start();
    expect((await post(`${api}/beat`, '{nope')).status).toBe(400);
    expect((await post(`${api}/beat`, { token: 'x' })).status).toBe(400);
    expect((await post(`${api}/admin/login`, { passcode: '' })).status).toBe(503);
    expect((await fetch(`${api}/admin/stats`, { headers: { Authorization: 'Bearer 9999999999999.x' } })).status).toBe(401);
  });

  it('lets only the listed site read answers from another origin', async () => {
    const api = await start('correct horse');
    const pre = (Origin: string) => fetch(`${api}/admin/stats`, { method: 'OPTIONS', headers: { Origin } });
    const ok = await pre('https://jakk.example.com');
    expect([ok.status, ok.headers.get('access-control-allow-origin')]).toEqual([204, 'https://jakk.example.com']);
    expect((await pre('https://evil.example.com')).headers.get('access-control-allow-origin')).toBeNull();
  });
});
