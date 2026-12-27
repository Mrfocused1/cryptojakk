// The logo intro. The Crypto Jakk mark is two playing cards, one tucked behind the other, so the logo is DEALT: a deck
// fans into a circle and turns face up, snaps shut, two big cards leap at the camera and slam down as the logo, gold runs
// round their edge, the lettering rises out of the card, the spade lands last, and the camera flies through the spade's
// opening, where the canvas is transparent and the homepage is waiting.
// Every pose is a pure function of time: `seek(t)` draws any moment exactly.
import * as THREE from 'three';
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js';
import { LOGO_PATHS as LG } from '../logoPaths';

/** Moments, in seconds. */
export const T = { fan: 0.3, flip: 1.12, close: 1.86, launch: 2.04, slam1: 2.74, slam2: 2.92, gild: 2.98, rise: 3.1, spade: 3.78, exit: 4.75, end: 5.55 } as const;

const N = 52;
const CW = 0.98;
const CH = CW * 1.565;
const RING = 1.92;
const DEPTH = 0.07; // thickness of the two logo cards
const LETTER = 0.13; // how far the lettering stands proud

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const seg = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const inOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const out3 = (x: number) => 1 - Math.pow(1 - x, 3);
const out5 = (x: number) => 1 - Math.pow(1 - x, 5);
const in3 = (x: number) => x * x * x;
const back = (x: number) => 1 + 2.2 * Math.pow(x - 1, 3) + 1.2 * Math.pow(x - 1, 2);
/** logo pixels to world units, centred */
const X = (px: number) => (px - 569) / 200;
const Y = (py: number) => -(py - 410) / 200;

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Shapes of one traced logo path, in world units round `c`. */
function shapesOf(d: string, c: THREE.Vector2): THREE.Shape[] {
  const svg = new SVGLoader().parse(`<svg xmlns="http://www.w3.org/2000/svg"><path fill-rule="evenodd" d="${d}"/></svg>`);
  const pts = (v: THREE.Vector2[]) => v.map((p) => new THREE.Vector2(X(p.x) - c.x, Y(p.y) - c.y));
  return svg.paths.flatMap((p) => p.toShapes()).map((s) => {
    const e = s.extractPoints(7);
    const o = new THREE.Shape(pts(e.shape));
    o.holes.push(...e.holes.map((h) => new THREE.Path(pts(h))));
    return o;
  });
}

function roundedPoly(corners: [number, number][], r: number, c: THREE.Vector2): THREE.Shape {
  const p = corners.map(([x, y]) => new THREE.Vector2(X(x) - c.x, Y(y) - c.y));
  const s = new THREE.Shape();
  p.forEach((v, i) => {
    const a = p[(i + p.length - 1) % p.length].clone().sub(v).setLength(r).add(v);
    const b = p[(i + 1) % p.length].clone().sub(v).setLength(r).add(v);
    if (i) s.lineTo(a.x, a.y);
    else s.moveTo(a.x, a.y);
    s.quadraticCurveTo(v.x, v.y, b.x, b.y);
  });
  s.closePath();
  return s;
}

function boxUV(g: THREE.BufferGeometry, turn = false): THREE.BufferGeometry {
  g.computeBoundingBox();
  const b = g.boundingBox!;
  const p = g.attributes.position;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const u = (p.getX(i) - b.min.x) / (b.max.x - b.min.x);
    const v = (p.getY(i) - b.min.y) / (b.max.y - b.min.y);
    uv[i * 2] = turn ? v : u;
    uv[i * 2 + 1] = turn ? 1 - u : v;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

const PIP = {
  S: 'M12 1.6C9.2 6 3.6 9.4 3.6 14.2a4.3 4.3 0 0 0 7 3.3c-.1 1.7-.7 3.2-1.9 4.9h6.6c-1.2-1.7-1.8-3.2-1.9-4.9a4.3 4.3 0 0 0 7-3.3C20.4 9.4 14.8 6 12 1.6z',
  H: 'M12 22C4.6 16.4 2 12.6 2 8.9A5 5 0 0 1 12 6.7 5 5 0 0 1 22 8.9c0 3.7-2.6 7.5-10 13.1z',
  C: 'M12 2a4.8 4.8 0 0 1 4.3 6.9 4.8 4.8 0 1 1-3.4 7.2l1.500 6.100H9.600l1.500-6.100a4.800 4.800 0 1 1-3.400-7.200A4.800 4.800 0 0 1 12 2z',
  D: 'M12 1.500 20.500 12 12 22.500 3.500 12z',
};
/** All 52 faces, drawn once: 13 ranks across, suits down. */
function faceAtlas(): THREE.CanvasTexture {
  const w = 126, h = 197;
  const cv = document.createElement('canvas');
  cv.width = w * 13;
  cv.height = h * 4;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#f7f3ea';
  g.fillRect(0, 0, cv.width, cv.height);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  (['S', 'H', 'C', 'D'] as const).forEach((s, row) => {
    const pip = new Path2D(PIP[s]);
    const stamp = (x: number, y: number, k: number) => {
      g.save();
      g.translate(x - 12 * k, y - 12 * k);
      g.scale(k, k);
      g.fill(pip);
      g.restore();
    };
    ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].forEach((r, col) => {
      g.save();
      g.translate(col * w, row * h);
      g.fillStyle = s === 'H' || s === 'D' ? '#c1121f' : '#14110e';
      for (let k = 0; k < 2; k++) {
        g.save();
        if (k) {
          g.translate(w, h);
          g.rotate(Math.PI);
        }
        g.font = `900 ${r === '10' ? 30 : 34}px "Roboto Slab", Georgia, serif`;
        g.fillText(r, 21, 26);
        stamp(21, 56, 1.05);
        g.restore();
      }
      g.font = `900 ${r === '10' ? 30 : 34}px "Roboto Slab", Georgia, serif`;
      g.fillText(r, w - 21, 26);
      stamp(w - 21, 56, 1.05);
      stamp(w / 2, h / 2, 3);
      g.restore();
    });
  });
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Softboxes in a dark room: what the lacquer and the gold reflect. */
function studio(r: THREE.WebGLRenderer): THREE.Texture {
  const s = new THREE.Scene();
  s.background = new THREE.Color(0x020604);
  const box = (x: number, y: number, z: number, w: number, h: number, c: number, i: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  box(-5, 6, 5, 5, 1.4, 0xfff0d2, 13);
  box(6, 2, 4, 1.2, 6, 0xffd9a0, 7);
  box(-7, -3, 3, 1.2, 5, 0xbfffe0, 3);
  box(1, -7, 4, 7, 1, 0xffc070, 5);
  // low, all round: what a bevelled edge sees when you look straight down on it
  box(-8, 3, 0.8, 9, 2.6, 0xffe2a8, 9);
  box(2, 8, 0.8, 11, 2.2, 0xffd48a, 6);
  box(8, -2, 0.8, 8, 1.6, 0xffb75e, 2.6);
  box(-2, -8, 0.8, 9, 1.4, 0xff9d45, 1.5);
  const p = new THREE.PMREMGenerator(r);
  const t = p.fromScene(s, 0.025).texture;
  p.dispose();
  s.traverse((o) => o instanceof THREE.Mesh && (o.geometry.dispose(), (o.material as THREE.Material).dispose()));
  return t;
}

export interface IntroScene {
  ready: Promise<void>;
  seek(t: number): void;
  resize(): void;
  /** Fewer pixels, for a device that cannot keep up. */
  ease(): void;
  dispose(): void;
}

export function createIntro(canvas: HTMLCanvasElement): IntroScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  let dpr = Math.min(devicePixelRatio || 1, 2);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x010a05);
  const env = studio(renderer);
  scene.environment = env;
  const cam = new THREE.PerspectiveCamera(32, 1, 0.02, 120);

  const loader = new THREE.TextureLoader();
  const loads: Promise<unknown>[] = [];
  const tex = (url: string, srgb = true) => {
    const t = new THREE.Texture();
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    loads.push(loader.loadAsync(url).then((x) => ((t.image = x.image), (t.needsUpdate = true))));
    return t;
  };

  // ---- table and light
  const feltTex = tex('/art/felt-grey.webp', false);
  feltTex.wrapS = feltTex.wrapT = THREE.RepeatWrapping;
  feltTex.repeat.set(20, 20);
  const felt = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), new THREE.MeshStandardMaterial({ color: 0x0a6a3c, map: feltTex, bumpMap: feltTex, bumpScale: 2.2, roughness: 1, envMapIntensity: 0.12 }));
  felt.receiveShadow = true;
  scene.add(felt);

  const lamp = new THREE.SpotLight(0xfffaf3, 0, 0, 0.44, 1, 2);
  lamp.position.set(-3.2, 5.2, 13);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(2048, 2048);
  lamp.shadow.camera.near = 5;
  lamp.shadow.camera.far = 24;
  lamp.shadow.bias = -0.0004;
  lamp.shadow.normalBias = 0.012;
  lamp.shadow.radius = 5;
  scene.add(lamp, lamp.target);
  const glint = new THREE.PointLight(0xfff1cf, 0, 0, 2);
  scene.add(glint);

  // ---- the deck
  const cardShape = roundedPoly([[0, 0], [CW * 200, 0], [CW * 200, CH * 200], [0, CH * 200]].map(([x, y]) => [x + 569 - CW * 100, y + 410 - CH * 100]) as [number, number][], 0.075, new THREE.Vector2());
  const cardFace = boxUV(new THREE.ShapeGeometry(cardShape, 5));
  const cardBack = boxUV(new THREE.ShapeGeometry(cardShape, 5)).rotateY(Math.PI);
  const cells = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) {
    cells[i * 2] = i % 13;
    cells[i * 2 + 1] = Math.floor(i / 13);
  }
  cardFace.setAttribute('cell', new THREE.InstancedBufferAttribute(cells, 2));
  const backTex = tex('/art/card-back.webp');
  const paper = { roughness: 0.62, envMapIntensity: 0.25 };
  const faceMat = new THREE.MeshStandardMaterial({ ...paper, map: faceAtlas() });
  faceMat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 cell;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = vec2((uv.x + cell.x) / 13.0, 1.0 - (1.0 - uv.y + cell.y) / 4.0);');
  };
  const backMat = new THREE.MeshStandardMaterial({ ...paper, map: backTex });
  const faces = new THREE.InstancedMesh(cardFace, faceMat, N);
  const backs = new THREE.InstancedMesh(cardBack, backMat, N);
  for (const m of [faces, backs]) {
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(m);
  }

  // ---- the logo: two lacquered cards, gilt edge, raised lettering
  const lacquer = new THREE.MeshPhysicalMaterial({ color: 0x003a22, roughness: 0.7, specularIntensity: 0.35, clearcoat: 0.22, clearcoatRoughness: 0.3, envMapIntensity: 0.45 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xe9b757, metalness: 1, roughness: 0.26, envMapIntensity: 1.9 });
  const edge = gold.clone(); // the cards' own gilt edge: its gold runs off into the frame
  const FRONT = new THREE.Vector2(X(570), Y(450));
  const REAR = new THREE.Vector2(X(500), Y(385));
  const hero = (corners: [number, number][], c: THREE.Vector2) => {
    const g = new THREE.Group();
    const shape = roundedPoly(corners, 0.66, c);
    const body = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: DEPTH, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2, curveSegments: 14 }), [lacquer, edge]);
    const rear = new THREE.Mesh(boxUV(new THREE.ShapeGeometry(shape, 14), true), backMat);
    // the shape seen from behind: same outline, facing down
    (rear.geometry.index!.array as Uint16Array).reverse();
    rear.geometry.computeVertexNormals();
    rear.position.z = -0.016;
    body.castShadow = body.receiveShadow = true;
    g.add(body, rear);
    scene.add(g);
    return g;
  };
  const rearCard = hero([[116, 178], [978, 4], [890, 640], [46, 740]], REAR);
  const frontCard = hero([[106, 292], [1120, 106], [1020, 783], [18, 800]], FRONT);

  // gilding: the frame is revealed clockwise from the fold, white hot at the head
  const uP = { value: 0 };
  const gild = <M extends THREE.Material>(m: M): M => {
    m.onBeforeCompile = (s) => {
      s.uniforms.uP = uP;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vL;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvL = position.xy;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vL;\nuniform float uP;')
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nfloat gA = fract((1.05 - atan(vL.y * 1.35, vL.x)) / 6.2831853);\nfloat gD = uP * 1.35 - gA;\nif (gD < 0.0) discard;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\nfloat gH = exp(-gD * 16.0) * step(uP, 0.999);\ntotalEmissiveRadiance += vec3(5.0, 2.3, 0.55) * gH + vec3(5.0, 4.4, 3.2) * exp(-gD * 90.0) * step(uP, 0.999);');
    };
    return m;
  };
  const ivory = () => new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.45, clearcoat: 0.3, clearcoatRoughness: 0.2, envMapIntensity: 0.16, emissive: 0xffffff, emissiveIntensity: 0 });
  const raised = (d: string, h: number, mats: THREE.Material[], bevel = 0.026, inset = 0.018) => {
    const g = new THREE.ExtrudeGeometry(shapesOf(d, new THREE.Vector2()), { depth: h, bevelEnabled: true, bevelSize: bevel, bevelOffset: -inset, bevelThickness: 0.03, bevelSegments: 3, curveSegments: 8 });
    const m = new THREE.Mesh(g, mats);
    m.castShadow = m.receiveShadow = true;
    return m;
  };
  const mark = new THREE.Group();
  const TOP = DEPTH * 2 + 0.096; // upper face of the front card
  mark.position.z = TOP;
  scene.add(mark);
  const frameFace = gild(ivory());
  const frameEdge = gild(gold.clone());
  // the two traced halves meet on the right-hand side: let one run 10 px into the other so no joint shows
  const fold = LG.frameFold.replace('M1126.2 246.3l-28.7 -6.1', 'M1124.2 257.300l-28.700 -6.100l2 -11');
  for (const d of [LG.frameOuter, fold]) mark.add(raised(d, 0.06, [frameFace, frameEdge], 0.018, 0.004));
  const L = LG as unknown as Record<string, string>;
  const letters = ['C', 'r', 'y', 'p', 't', 'o', 'J', 'k1', 'k2'].map((k, i) => {
    const face = ivory();
    const m = raised(L[k], LETTER, [face, gold]);
    mark.add(m);
    return { m, face, at: T.rise + (i < 6 ? i * 0.055 : 0.16 + (i - 6) * 0.075) };
  });
  const spadeFace = ivory();
  const spade = raised(L.spade, LETTER, [spadeFace, gold]);
  const SP = new THREE.Vector2(X(477), Y(612));
  spade.geometry.translate(-SP.x, -SP.y, 0);
  mark.add(spade);

  // the way out: the spade's own opening, drawn as nothing at all. Its edges run under the raised spade, which hides them
  const opening = new THREE.Shape(([[482, 508], [574, 628], [562, 674], [538, 678], [500, 653], [478, 651], [456, 653], [416, 678], [390, 672], [384, 628]] as const).map(([x, y]) => new THREE.Vector2(X(x) - SP.x, Y(y) - SP.y)));
  const windowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, blending: THREE.NoBlending, toneMapped: false, side: THREE.DoubleSide });
  const win = new THREE.Mesh(new THREE.ShapeGeometry(opening), windowMat);
  win.position.set(SP.x, SP.y, 0.012);
  win.renderOrder = 50;
  mark.add(win);

  // ---- gold dust, thrown up by the two impacts
  const DUST = 170;
  const r = rng(7);
  const dustV = Array.from({ length: DUST }, (_, i) => {
    const a = r() * Math.PI * 2;
    const v = 2 + r() * 7;
    const big = i < 110;
    return { at: big ? T.slam2 : T.spade, x: big ? Math.cos(a) * 2.7 : SP.x + Math.cos(a) * 0.4, y: big ? Math.sin(a) * 1.9 : SP.y + Math.sin(a) * 0.4, vx: Math.cos(a) * v, vy: Math.sin(a) * v, vz: 1.5 + r() * 6, k: 2.2 + r() * 1.6, life: 0.5 + r() * 0.75 };
  });
  const dustG = new THREE.BufferGeometry();
  const dustP = new Float32Array(DUST * 3);
  const dustC = new Float32Array(DUST * 3);
  dustG.setAttribute('position', new THREE.BufferAttribute(dustP, 3));
  dustG.setAttribute('color', new THREE.BufferAttribute(dustC, 3));
  const dotCv = document.createElement('canvas');
  dotCv.width = dotCv.height = 32;
  const dg = dotCv.getContext('2d')!;
  const gr = dg.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, '#fff');
  gr.addColorStop(0.25, 'rgba(255,255,255,.75)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  dg.fillStyle = gr;
  dg.fillRect(0, 0, 32, 32);
  const dotTex = new THREE.CanvasTexture(dotCv);
  const dust = new THREE.Points(dustG, new THREE.PointsMaterial({ size: 0.19, map: dotTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  dust.frustumCulled = false;
  scene.add(dust);

  // where each card of the deck is thrown when the logo lands
  const q = rng(21);
  const thrown = Array.from({ length: N }, (_, i) => {
    const a = (i / N) * Math.PI * 2 + (q() - 0.5) * 0.5;
    const d = 5.4 + q() * 6.5;
    return { x: Math.cos(a) * d, y: Math.sin(a) * d * 0.92, spin: (q() - 0.5) * 9, h: 0.3 + q() * 1.2, turn: q() < 0.45 ? 1 : 0 };
  });

  // ---- posing
  const M = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const Qz = new THREE.Quaternion();
  const Qf = new THREE.Quaternion();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const yAxis = new THREE.Vector3(0, 1, 0);

  function deck(t: number) {
    const open = inOut(seg(t, T.fan, T.flip - 0.02));
    const reach = Math.sqrt(open) * (2 - Math.sqrt(open));
    const shut = in3(seg(t, T.close, T.close + 0.3));
    const burst = t - T.slam1 + 0.03;
    const spread = burst > 0 ? 1 - Math.exp(-burst * 3.1) : 0;
    for (let i = 0; i < N; i++) {
      const k = i / N;
      const flipAt = T.flip + k * 0.42;
      const f = inOut(seg(t, flipAt, flipAt + 0.27));
      const ang = -k * Math.PI * 2 * open * (1 - shut) + 0.5 - seg(t, T.fan, T.close) * 0.55 - shut * 1.2;
      const rad = RING * reach * (1 - shut);
      const th = thrown[i];
      const clear = burst > 0 ? inOut(clamp((Math.hypot(th.x, th.y) * spread - 2.9) / 2)) : 0; // out from under the logo yet?
      const lie = 0.008 + (f > 0.5 ? N - i : i) * 0.0052 * (burst > 0 ? mix(0.12, 0.6, clear) : 1);
      pos.set(-Math.sin(ang) * rad + th.x * spread, Math.cos(ang) * rad + th.y * spread, lie + Math.sin(f * Math.PI) * 0.52 + th.h * Math.sin(clear * Math.PI));
      Qz.setFromAxisAngle(zAxis, ang + th.spin * spread);
      Qf.setFromAxisAngle(yAxis, Math.PI * (1 + f + th.turn * clear));
      M.compose(pos, Qz.multiply(Qf), one);
      faces.setMatrixAt(i, M);
      backs.setMatrixAt(i, M);
    }
    faces.instanceMatrix.needsUpdate = backs.instanceMatrix.needsUpdate = true;
  }

  let D = 20; // camera distance that frames the logo
  function throwCard(g: THREE.Group, t: number, at: number, land: number, c: THREE.Vector2, z: number, side: number) {
    const k = seg(t, at, land);
    g.visible = t > at;
    if (!g.visible) return;
    const up = k < 0.62 ? out3(k / 0.62) : 1 - in3((k - 0.62) / 0.38);
    const go = inOut(clamp(k * 1.15));
    g.position.set(c.x * go + side * Math.sin(k * Math.PI) * 0.9, c.y * go + Math.sin(k * Math.PI) * 0.35, z + up * D * 0.4);
    const spin = 1 - inOut(clamp(k * 1.04));
    g.rotation.set(spin * Math.PI * 3 * side, spin * Math.PI * 0.55 * side, (Math.PI / 2) * spin * side);
    g.scale.setScalar(mix(0.24, 1, out3(clamp(k * 1.7))));
  }

  const look = new THREE.Vector3();
  function camera(t: number) {
    const rise = inOut(seg(t, 0.1, T.launch + 0.5));
    const tilt = mix(1.13, 0, rise);
    const az = mix(-0.75, 0, rise);
    let d = D * mix(0.42, 1, inOut(seg(t, 0, T.launch + 0.35)));
    d *= 1 - 0.035 * seg(t, T.slam2, T.exit); // the slow push that keeps a hold alive
    const e = seg(t, T.exit, T.end);
    const shake = (at: number, amp: number) => (t > at ? amp * Math.exp(-(t - at) * 9) * Math.sin((t - at) * 62) : 0);
    const sh = shake(T.slam1, 0.05) + shake(T.slam2, 0.11) + shake(T.spade, 0.07);
    look.set(0, 0, 0);
    if (e > 0) {
      const g = inOut(clamp(e * 1.5));
      look.set(SP.x * g, (SP.y + 0.1) * g, 0);
      d = mix(d, TOP + 0.03, 1 - Math.pow(1 - Math.pow(e, 2.3), 1.15));
    }
    cam.position.set(look.x + Math.sin(az) * Math.sin(tilt) * d + sh * 0.5, look.y - Math.cos(az) * Math.sin(tilt) * d + sh, look.z + Math.cos(tilt) * d);
    cam.up.set(0, 1, 0);
    cam.lookAt(look);
    if (e > 0) cam.rotateZ(-0.1 * Math.sin(Math.min(1, e) * Math.PI));
  }

  function pose(t: number) {
    deck(t);
    throwCard(rearCard, t, T.launch, T.slam1, REAR, 0.05, -1);
    throwCard(frontCard, t, T.launch + 0.1, T.slam2, FRONT, DEPTH + 0.08, 1);
    mark.visible = t >= T.gild;
    uP.value = inOut(seg(t, T.gild, T.gild + 0.78));
    edge.color.setHex(0xe9b757).lerp(new THREE.Color(0x02301d), uP.value);
    edge.metalness = 1 - uP.value * 0.8;
    for (const { m, face, at } of letters) {
      const k = seg(t, at, at + 0.4);
      m.visible = k > 0;
      m.position.z = -(LETTER + 0.03) * (1 - back(k));
      face.emissive.setHex(k < 1 ? 0xffb545 : 0xffffff);
      face.emissiveIntensity = 1.5 * Math.pow(1 - k, 1.6) + 0.16;
    }
    frameFace.emissiveIntensity = 0.16;
    const s = seg(t, T.spade - 0.3, T.spade);
    spade.visible = s > 0;
    spade.position.set(SP.x, SP.y, (1 - in3(s)) * D * 0.42);
    spade.rotation.set(0, (1 - out3(s)) * Math.PI * 2, 0);
    const hit = t - T.spade;
    spadeFace.emissive.setHex(0xffc766).lerp(new THREE.Color(0xffffff), clamp(hit * 2));
    spadeFace.emissiveIntensity = hit > 0 ? 1.7 * Math.exp(-hit * 5) + 0.08 : 0.25;

    for (let i = 0; i < DUST; i++) {
      const p = dustV[i];
      const a = t - p.at;
      const live = a > 0 && a < p.life;
      const e = live ? (1 - Math.exp(-p.k * a)) / p.k : 0;
      dustP[i * 3] = p.x + p.vx * e;
      dustP[i * 3 + 1] = p.y + p.vy * e;
      dustP[i * 3 + 2] = 0.15 + p.vz * e - 1.6 * a * a;
      const b = live ? Math.pow(1 - a / p.life, 1.5) * 1.6 : 0;
      dustC[i * 3] = b;
      dustC[i * 3 + 1] = b * 0.68;
      dustC[i * 3 + 2] = b * 0.26;
    }
    dustG.attributes.position.needsUpdate = dustG.attributes.color.needsUpdate = true;

    const on = out3(seg(t, 0, 0.55));
    lamp.intensity = 900 * on * (1 + 0.55 * (t > T.slam2 ? Math.exp(-(t - T.slam2) * 7) : 0));
    scene.environmentIntensity = on;
    const w = seg(t, T.spade + 0.12, T.exit + 0.1); // the light that crosses the finished mark
    glint.position.set(mix(-5.5, 5.5, inOut(w)), mix(2.2, -1.2, w), 1.5);
    glint.intensity = 14 * Math.sin(w * Math.PI);
    const open = seg(t, T.exit - 0.05, T.exit + 0.2);
    win.visible = open > 0;
    windowMat.opacity = 1 - open;
    camera(t);
  }

  function resize() {
    const w = canvas.clientWidth || innerWidth;
    const h = canvas.clientHeight || innerHeight;
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    cam.aspect = w / h;
    const half = Math.tan((cam.fov * Math.PI) / 360);
    D = Math.max(5.69 / 0.8 / 2 / cam.aspect / half, 4.1 / 0.66 / 2 / half);
    cam.updateProjectionMatrix();
  }
  resize();

  const ready = Promise.all(loads).then(async () => {
    // compile and upload everything while the screen is still dark, so nothing hitches later
    pose(T.spade + 0.1);
    win.visible = spade.visible = true;
    await renderer.compileAsync(scene, cam);
    renderer.render(scene, cam);
  });

  return {
    ready,
    seek(t) {
      pose(t);
      renderer.render(scene, cam);
    },
    resize,
    ease() {
      dpr = Math.max(1, dpr * 0.7);
      resize();
    },
    dispose() {
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
          o.geometry.dispose();
          for (const m of [o.material].flat() as THREE.MeshStandardMaterial[]) {
            m.map?.dispose();
            m.dispose();
          }
        }
      });
      env.dispose();
      lamp.shadow.map?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
