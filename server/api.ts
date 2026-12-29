// HTTP side of the server: players' heartbeats in, admin figures out.
import express, { type NextFunction, type Request, type Response, Router } from 'express';
import { type Doing, MAX_REPORTS, type MatchReport } from '../shared/admin';
import { sanitizeName, validateAvatar } from '../shared/protocol';
import { derivePlayerId } from './hub';
import type { AdminGate, Stats } from './stats';

const obj = (x: unknown): Record<string, unknown> => (typeof x === 'object' && x !== null ? (x as Record<string, unknown>) : {});

function reports(x: unknown): MatchReport[] {
  if (!Array.isArray(x)) return [];
  return x.slice(0, MAX_REPORTS).map(obj).filter((m) => typeof m.id === 'string' && /^[\w:.-]{1,100}$/.test(m.id) && (m.game === 'uk7' || m.game === 'bj21') && Number.isSafeInteger(m.at)) as unknown as MatchReport[];
}

export function apiRouter(stats: Stats, gate: AdminGate, allowedOrigins: string[], open = false): Router {
  const api = Router();
  api.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    const origin = req.headers.origin;
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      if (req.method === 'OPTIONS') return void res.status(204).end();
    }
    next();
  });
  // Any content type: heartbeats are sent as plain text so a client on another host needs no preflight.
  api.use(express.json({ limit: '16kb', type: () => true }));

  api.post('/beat', (req, res) => {
    const b = obj(req.body);
    if (typeof b.token !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(b.token)) return void res.status(400).json({ error: 'bad-token' });
    const doing: Doing = b.doing === 'uk7' || b.doing === 'bj21' ? b.doing : 'menu';
    stats.beat(derivePlayerId(b.token), { name: sanitizeName(b.name), avatar: validateAvatar(b.avatar), doing }, reports(b.matches));
    res.json({ ok: true });
  });

  api.post('/admin/login', (req, res) => {
    if (!gate.enabled) return void res.status(503).json({ error: 'not-set-up' });
    const r = gate.login(obj(req.body).passcode);
    if (typeof r === 'string') return void res.status(r === 'locked' ? 429 : 401).json({ error: r });
    res.json(r);
  });

  api.get('/admin/stats', (req, res) => {
    const signedIn = gate.check((req.headers.authorization ?? '').replace(/^Bearer /, ''));
    if (!signedIn && !open) return void res.status(401).json({ error: 'signed-out' });
    const asked = Number(req.query.day);
    const figures = stats.read(Number.isSafeInteger(asked) ? asked : new Date().setHours(0, 0, 0, 0));
    if (!signedIn) Object.assign(figures, { open: true, online: figures.online.map((p) => ({ ...p, name: p.name && 'Player' })) });
    res.json(figures);
  });

  api.use((_req, res) => void res.status(404).json({ error: 'not-found' }));
  api.use((err: { status?: number }, _req: Request, res: Response, _next: NextFunction) => void res.status(err.status ?? 500).json({ error: 'bad-request' }));
  return api;
}
