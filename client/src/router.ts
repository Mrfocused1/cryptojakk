import { useSyncExternalStore } from 'react';

export type Route =
  | { name: 'landing' }
  | { name: 'friends' }
  | { name: 'ai' }
  | { name: 'how' }
  | { name: 'bj21' }
  | { name: 'career'; game: 'uk7' | 'bj21' }
  | { name: 'progress' }
  | { name: 'hands' }
  | { name: 'profile' }
  | { name: 'admin' }
  | { name: 'join'; code: string }
  | { name: 'play' }
  | { name: 'loading' };

export function parsePath(path: string): Route {
  const p = path.replace(/\/+$/, '') || '/';
  const join = /^\/r\/([^/]+)$/i.exec(p);
  if (join) return { name: 'join', code: decodeURIComponent(join[1]) };
  switch (p) {
    case '/friends':
      return { name: 'friends' };
    case '/ai':
      return { name: 'ai' };
    case '/blackjack-21':
      return { name: 'bj21' };
    case '/career':
      return { name: 'career', game: 'uk7' };
    case '/career/21':
      return { name: 'career', game: 'bj21' };
    case '/progress':
      return { name: 'progress' };
    case '/hands':
      return { name: 'hands' };
    case '/how-to-play':
      return { name: 'how' };
    case '/profile':
      return { name: 'profile' };
    case '/admin':
      return { name: 'admin' };
    case '/play':
      return { name: 'play' };
    case '/loading':
      // Design preview of the loading screen: dev builds only.
      return import.meta.env.DEV ? { name: 'loading' } : { name: 'landing' };
    default:
      return { name: 'landing' };
  }
}

const listeners = new Set<() => void>();
let current = typeof location !== 'undefined' ? location.pathname : '/';

function emit() {
  current = location.pathname;
  for (const l of listeners) l();
}
if (typeof window !== 'undefined') window.addEventListener('popstate', emit);

export function navigate(path: string, opts: { replace?: boolean } = {}): void {
  if (location.pathname === path) return;
  if (opts.replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  emit();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function usePath(): string {
  return useSyncExternalStore(subscribe, () => current, () => '/');
}

export function useRoute(): Route {
  return parsePath(usePath());
}
