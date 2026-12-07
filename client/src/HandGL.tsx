import { useEffect, useRef, useState } from 'react';
import { type HandLayer, handImage } from './hands';
import { HandFx } from './HandFx';
import { useReduce } from './prefs';

/**
 * GPU version of the animated "digital" hand layer (see HandVariant.fx). One WebGL1 canvas per held-hand layer
 * (hold-back / hold-thumb); every instance is driven by ONE requestAnimationFrame loop and ONE clock, so the back and
 * thumb layers are always in phase. The shader works in the layer's uv space (both layers share the same box), so the
 * effects line up across the two canvases:
 *   twinkle (per node), energy wavefronts running from the forearm to the fingers, rim breathing, hue drift and a rare
 *   ~140 ms glitch. Falls back to <img> + <HandFx> (CSS) when WebGL is missing, fails, is lost, or motion is reduced.
 */

const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); // uv (0,0) = top-left of the picture
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vUv;
uniform sampler2D uBase;   // premultiplied
uniform sampler2D uGlow;   // premultiplied: rgb = line colour * strength, a = strength
uniform float uTime;
uniform float uAspect;     // width / height of the picture

float hash21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  return vnoise(p) * 0.65 + vnoise(p * 2.03 + 7.1) * 0.35;
}

// sparkle of one grid corner: random phase and speed per cell
float cellTwinkle(vec2 cell, float t) {
  float ph = hash21(cell) * 6.2831853;
  float sp = 0.7 + hash21(cell + 17.31) * 2.1;
  return 0.55 + 0.45 * sin(t * sp + ph);
}

vec3 hueRot(vec3 c, float a) {
  const vec3 k = vec3(0.57735026);
  float ca = cos(a);
  float sa = sin(a);
  return c * ca + cross(k, c) * sa + k * dot(k, c) * (1.0 - ca);
}

void main() {
  float t = uTime;
  vec2 uv = vUv;

  // ---- glitch: one ~140 ms event per 8 s slot, at a hashed moment (both layers agree: same uTime, same hash)
  float slot = floor(t / 8.0);
  float start = slot * 8.0 + 3.0 + hash21(vec2(slot, 1.7)) * 2.0;
  float lt = t - start;
  float g = 0.0;
  if (lt > 0.0 && lt < 0.14) g = smoothstep(0.0, 0.04, lt) * (1.0 - smoothstep(0.10, 0.14, lt));
  float dx = 0.0;
  if (g > 0.0) {
    float nb = 3.0 + floor(hash21(vec2(slot, 9.1)) * 3.0); // 3..5 bands
    for (int i = 0; i < 5; i++) {
      float fi = float(i);
      if (fi < nb) {
        float by = hash21(vec2(slot * 3.0 + fi, 4.4));
        float bh = 0.004 + hash21(vec2(slot * 3.0 + fi, 5.5)) * 0.010; // half height, thin
        float bo = (hash21(vec2(slot * 3.0 + fi, 6.6)) - 0.5) * 2.0;
        if (abs(uv.y - by) < bh) dx += bo * 0.012 * g;
      }
    }
  }
  vec2 uvg = vec2(uv.x + dx, uv.y);
  float split = 0.004 * g;

  vec4 bm = texture2D(uBase, uvg);
  vec3 base = vec3(texture2D(uBase, uvg + vec2(split, 0.0)).r, bm.g, texture2D(uBase, uvg - vec2(split, 0.0)).b);
  vec4 gw = texture2D(uGlow, uvg);
  float ga = gw.a;

  // ---- per-node twinkle: smooth blend of 4 random cells (about 40 across), strongest on the bright nodes
  vec2 cp = uvg * vec2(40.0, 40.0 / uAspect);
  vec2 ci = floor(cp);
  vec2 cf = cp - ci;
  cf = cf * cf * (3.0 - 2.0 * cf);
  float tw = mix(mix(cellTwinkle(ci, t), cellTwinkle(ci + vec2(1.0, 0.0), t), cf.x),
                 mix(cellTwinkle(ci + vec2(0.0, 1.0), t), cellTwinkle(ci + vec2(1.0, 1.0), t), cf.x), cf.y);
  float twAmt = mix(0.35, tw, smoothstep(0.0, 0.7, ga));

  // ---- rim breathing: ~4 s, +-15 %
  float breath = 1.0 + 0.15 * sin(t * 1.5707963);

  // ---- energy flow from the forearm (bottom-left) toward the fingers: curved, organic wavefronts
  vec2 q = vec2(uvg.x * uAspect, uvg.y);
  vec2 dir = normalize(vec2(0.35, -0.94));
  float warpA = fbm(q * 2.6 + vec2(0.0, t * 0.04)) - 0.5;
  float warpB = fbm(q * 4.1 + vec2(13.7, -t * 0.03)) - 0.5;
  float aA = dot(q, dir) * 7.0 - t * 0.9 + warpA * 5.5;
  float aB = dot(q, dir) * 3.7 - t * 0.5 + warpB * 6.5 + 2.0;
  float fA = pow(0.5 + 0.5 * sin(aA), 10.0);
  float fB = pow(0.5 + 0.5 * sin(aB), 10.0);
  // colour along a front: cyan on the leading side, white at the crest, magenta behind
  vec3 cyan = vec3(0.25, 0.85, 1.0);
  vec3 mag = vec3(1.0, 0.30, 0.85);
  vec3 cA = mix(mix(cyan, mag, smoothstep(-0.5, 0.5, -cos(aA))), vec3(1.0), fA * 0.75);
  vec3 cB = mix(mix(cyan, mag, smoothstep(-0.5, 0.5, -cos(aB))), vec3(1.0), fB * 0.75);
  vec3 flow = (cA * fA * 0.8 + cB * fB * 0.5) * ga;
  // the whole hand brightens very slightly as a front passes (<= 8 %)
  float fill = 0.045 * pow(0.5 + 0.5 * sin(aA), 3.0) + 0.03 * pow(0.5 + 0.5 * sin(aB), 3.0);

  vec3 rgb = base * (1.0 + fill) + gw.rgb * twAmt * breath * 0.85 + flow;
  rgb = hueRot(rgb, 0.2618 * sin(t * 0.9)); // +-15 degrees, ~7 s
  rgb = min(rgb, vec3(1.0));
  gl_FragColor = vec4(rgb, bm.a); // premultiplied; rgb may exceed alpha on purpose (bloom on the edges)
}`;

// ------------------------------------------------------------------------------------------ shared loop and clock
interface Inst {
  draw(t: number): void;
}
const insts = new Set<Inst>();
let raf = 0;
let t0 = -1;

function frame(now: number) {
  raf = 0;
  if (document.hidden || insts.size === 0) return;
  if (t0 < 0) t0 = now;
  const t = (now - t0) / 1000; // one clock for every instance
  for (const i of insts) i.draw(t);
  raf = requestAnimationFrame(frame);
}
function kick() {
  if (!raf && !document.hidden && insts.size) raf = requestAnimationFrame(frame);
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', kick);

function addInst(i: Inst) {
  insts.add(i);
  kick();
}
function removeInst(i: Inst) {
  insts.delete(i);
  if (!insts.size && raf) {
    cancelAnimationFrame(raf);
    raf = 0;
  }
}

let glOk: boolean | undefined;
/** true when this browser can make a WebGL1 context (probed once) */
export function glAvailable(): boolean {
  if (glOk === undefined) {
    try {
      const c = document.createElement('canvas');
      const g = c.getContext('webgl');
      glOk = !!g;
      g?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      glOk = false;
    }
  }
  return glOk;
}

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    console.error('HandGL shader compile error:', gl.getShaderInfoLog(s));
    gl.deleteShader(s);
    return null;
  }
  return s;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error(`HandGL: cannot load ${src}`));
    im.src = src;
  });
}

/** One canvas for one hand layer. Calls `onFail` (once) on any GL problem so the caller can use the <img> path. */
export function HandGL({ id, layer, className, onFail }: { id: string; layer: 'hold-back' | 'hold-thumb'; className: string; onFail: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const failRef = useRef(onFail);
  failRef.current = onFail;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let dead = false;
    let failed = false;
    const fail = () => {
      if (failed) return;
      failed = true;
      failRef.current();
    };
    const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
    if (!gl) {
      fail();
      return;
    }
    const vs = compile(gl, gl.VERTEX_SHADER, VERT);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    const prog = gl.createProgram();
    if (!vs || !fs || !prog) {
      fail();
      return;
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error('HandGL program link error:', gl.getProgramInfoLog(prog));
      fail();
      return;
    }
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const uTime = gl.getUniformLocation(prog, 'uTime');
    const uAspect = gl.getUniformLocation(prog, 'uAspect');
    gl.uniform1i(gl.getUniformLocation(prog, 'uBase'), 0);
    gl.uniform1i(gl.getUniformLocation(prog, 'uGlow'), 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);

    const tex: WebGLTexture[] = [];
    let ready = false;
    let aspect = 1;
    let cw = 0;
    let ch = 0;
    const size = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (w !== cw || h !== ch) {
        cw = canvas.width = w;
        ch = canvas.height = h;
      }
    };
    const inst: Inst = {
      draw(t) {
        if (!ready || gl.isContextLost()) return;
        size();
        gl.viewport(0, 0, cw, ch);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform1f(uTime, t);
        gl.uniform1f(uAspect, aspect);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      },
    };
    const ro = new ResizeObserver(size);
    ro.observe(canvas);
    const onLost = (e: Event) => {
      e.preventDefault();
      removeInst(inst);
      fail();
    };
    canvas.addEventListener('webglcontextlost', onLost);

    Promise.all([loadImage(handImage(id, layer)), loadImage(handImage(id, `${layer}-glow`))])
      .then(([base, glow]) => {
        if (dead) return;
        [base, glow].forEach((im, k) => {
          const t = gl.createTexture();
          if (!t) throw new Error('HandGL: no texture');
          tex.push(t);
          gl.activeTexture(gl.TEXTURE0 + k);
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
        });
        aspect = base.naturalWidth / base.naturalHeight;
        ready = true;
        size();
        inst.draw(t0 < 0 ? 0 : (performance.now() - t0) / 1000); // first frame immediately, no blank flash
        addInst(inst);
      })
      .catch((err) => {
        if (dead) return;
        console.error(err);
        fail();
      });

    return () => {
      dead = true;
      removeInst(inst);
      ro.disconnect();
      canvas.removeEventListener('webglcontextlost', onLost);
      tex.forEach((t) => gl.deleteTexture(t));
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      // do not force-lose the context: React re-runs this effect on the same canvas (StrictMode, id change)
    };
  }, [id, layer]);

  return <canvas ref={ref} className={className} aria-hidden="true" />;
}

/**
 * One held-hand layer of a `fx: 'digital'` variant: the WebGL canvas when possible, otherwise the plain <img> plus the
 * CSS overlay (also what reduced motion gets, with its CSS animations switched off).
 */
export function HeldHandLayer({ id, layer, cls }: { id: string; layer: Extract<HandLayer, 'hold-back' | 'hold-thumb'>; cls: 'back' | 'thumb' }) {
  const reduced = useReduce();
  const [failed, setFailed] = useState(false);
  if (reduced || failed || !glAvailable()) {
    return (
      <>
        <img className={`fan-img ${cls}`} src={handImage(id, layer)} alt="" draggable={false} />
        <HandFx id={id} layer={layer} className={`fan-fx ${cls}`} />
      </>
    );
  }
  return <HandGL id={id} layer={layer} className={`fan-img ${cls}`} onFail={() => setFailed(true)} />;
}
