// The logo intro over the homepage. Plays when the site is opened on the homepage, never when moving round inside it and
// never on a room link. Any tap or key skips ahead. Nobody waits for it: if it cannot start quickly, the homepage shows.
import { useEffect, useRef, useState } from 'react';
import { introSound } from '../sound';
import './intro.css';

/** A phone on a slow connection goes straight to the homepage after this long. */
const PATIENCE_MS = 3500;

type Mode = 'wait' | 'play' | 'still' | 'out' | 'done';

const calm = () => document.documentElement.dataset.reduce === '1' || matchMedia('(prefers-reduced-motion: reduce)').matches;

export function introWanted(): boolean {
  return document.documentElement.classList.contains('intro');
}

export function Intro({ onDone }: { onDone: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<Mode>(() => (calm() ? 'still' : 'wait'));
  const [played, setPlayed] = useState(false);
  const skip = useRef<() => void>(() => undefined);

  useEffect(() => {
    let raf = 0;
    let over = false;
    let clean: () => void = () => undefined;
    const root = document.documentElement;
    const finish = () => {
      if (over) return;
      over = true;
      cancelAnimationFrame(raf);
      root.classList.remove('intro', 'intro-open');
      setMode('done');
      onDone();
    };
    const fade = () => {
      if (over) return;
      setMode('out');
      root.classList.remove('intro');
      timers.push(setTimeout(finish, 450));
    };
    const timers: ReturnType<typeof setTimeout>[] = [];
    skip.current = fade;

    if (calm()) {
      timers.push(setTimeout(fade, 1300));
    } else {
      let playing = false;
      timers.push(setTimeout(() => !playing && fade(), PATIENCE_MS));
      void (async () => {
        try {
          const [{ createIntro, T }] = await Promise.all([import('./scene'), document.fonts.load('900 30px "Roboto Slab"').catch(() => undefined)]);
          if (over || !canvas.current) return;
          const s = createIntro(canvas.current);
          clean = s.dispose;
          await s.ready;
          if (over || root.classList.contains('intro') === false) return;
          playing = true;
          setMode('play');
          setPlayed(true);
          const hush = introSound(T);
          let t = 0;
          let last = performance.now();
          let frames = 0;
          let slow = 0;
          let eased = 0;
          let opened = false;
          const lost = () => fade();
          canvas.current.addEventListener('webglcontextlost', lost);
          addEventListener('resize', s.resize);
          clean = () => {
            removeEventListener('resize', s.resize);
            canvas.current?.removeEventListener('webglcontextlost', lost);
            hush();
            s.dispose();
          };
          skip.current = () => {
            if (t < T.exit) {
              hush();
              // enough of the logo is on the table: leave through the spade. Too early for that: a plain fade.
              if (t > T.spade) t = T.exit;
              else fade();
            }
          };
          const tick = (now: number) => {
            if (over) return;
            const dt = (now - last) / 1000;
            last = now;
            t += Math.min(dt, 0.05); // a stutter slows the film down rather than skipping part of it
            if (++frames > 6 && dt > 0.03) slow++;
            if (slow > 7 && eased < 2) {
              eased++;
              slow = 0;
              s.ease();
            }
            if (t >= T.exit && !opened) {
              opened = true;
              root.classList.remove('intro');
              root.classList.add('intro-open');
            }
            if (t >= T.end) return finish();
            s.seek(t);
            raf = requestAnimationFrame(tick);
          };
          raf = requestAnimationFrame((n) => {
            last = n;
            tick(n);
          });
        } catch {
          fade(); // no WebGL, or the file did not arrive
        }
      })();
    }
    const key = (e: KeyboardEvent) => {
      if (['Tab', 'Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      e.preventDefault();
      skip.current();
    };
    addEventListener('keydown', key);
    return () => {
      over = true;
      cancelAnimationFrame(raf);
      timers.forEach(clearTimeout);
      removeEventListener('keydown', key);
      root.classList.remove('intro', 'intro-open');
      clean();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (mode === 'done') return null;
  return (
    <div className={`intro-film ${mode} ${played ? 'played' : ''}`} data-testid="intro" onPointerDown={() => skip.current()}>
      {mode === 'still' || (mode === 'out' && calm()) ? <img src="/logo-white.png" alt="Crypto Jakk" /> : <canvas ref={canvas} role="img" aria-label="Crypto Jakk" />}
      <button type="button" className="intro-skip" onClick={() => skip.current()}>
        Skip
      </button>
    </div>
  );
}
