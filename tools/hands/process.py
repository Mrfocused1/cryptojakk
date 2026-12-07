#!/usr/bin/env python3
"""Turns every tools/hands/photos/<id>/ into client/public/hands/<id>/ (WebP with alpha).

Inputs per variant (same pose and registration for every variant):
  hold-cards.png  left hand holding a fan of blank cards (thumb across them)   1199x1312
  hold-empty.png  same hand, no cards, pixel-registered with the above          1199x1312
  reach.png       right hand pinching one blank card, forearm running down      1024x1536
Outputs: hold-back, hold-thumb, hold-shadow, reach, reach-thumb, reach-shadow, thumb  (.webp)
Layering in the game: shadow, back, card(s), thumb (the thumb is in front of the card in both photos).

Run:  python3 tools/hands/process.py [id ...]     (no ids = every folder under photos/)
Optional per-variant overrides: photos/<id>/process.json  (keys of DEFAULTS below).
Anchors used by the game (pivot, card size ...) live in client/src/hands.ts, in SOURCE pixels, so the
outputs may be rescaled freely.
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage as ndi

def _selftest():
    """numpy 2.2 on Python 3.14 can corrupt `x - y` / `x + c` temporaries (in-place elision bug); refuse to run there."""
    a = np.random.rand(600, 600, 3).astype(np.float32)

    def f(a):
        mx = np.max(a, axis=2)
        mn = np.min(a, axis=2)
        return (mx - mn) / (mx + 1e-6), mx

    if not np.array_equal(f(a)[1], np.max(a, axis=2)):
        sys.exit('This python/numpy combination miscomputes array temporaries (numpy 2.2 + Python 3.14). '
                 'Run with another interpreter, e.g. /usr/bin/python3 tools/hands/process.py')


_selftest()
ROOT = Path(__file__).resolve().parents[2]
PHOTOS = ROOT / 'tools/hands/photos'
OUT = ROOT / 'client/public/hands'

DEFAULTS = {
    'hold_width': 900,
    'reach_width': 700,
    'quality': 85,
    # region of hold-cards.png (source px): the thumb and the thenar it joins. The knuckles/fingers on the left are
    # excluded on purpose (cards, including a wider fan, pass over them); the lower edge is feathered into hold-back
    'thumb_poly': [[395, 880], [395, 790], [420, 730], [480, 690], [540, 640], [590, 580], [700, 570], [710, 700], [610, 770], [545, 800], [545, 880]],
    'thumb_feather': 12,
    'same_tol': 0.11,
    # region of reach.png that holds the blank card (x0, y0, x1, y1)
    'card_rect': [340, 30, 670, 470],
    'reach_fade': 0.12,
    # the thumb in reach.png is in FRONT of the card, the fingers are behind it: this polygon (source px) keeps the thumb
    'reach_thumb_poly': [[452, 360], [562, 360], [562, 437], [551, 438], [551, 470], [562, 471], [562, 520], [452, 520], [452, 471], [461, 470], [461, 438], [452, 437]],
    'reach_thumb_feather': 3,
    # stylised (non-photo) hands: hold-empty's texture never matches hold-cards pixel for pixel, so the thumb layer is
    # cut straight from hold-cards (hand pixels inside thumb_poly) instead of from the empty/cards difference
    'thumb_from_cards': False,
    # also write <layer>-glow.webp: just the bright lines/nodes of each hand layer, which the game animates on top
    'glow': False,
    'glow_lo': 0.035,
    'glow_hi': 0.20,
}


def load(p):
    return np.asarray(Image.open(p).convert('RGB')).astype(np.float32) / 255


def key(a):
    """chroma key: returns despilled rgb and alpha (1 = hand/card)"""
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    mx = np.maximum(r, b)
    green = np.clip((g - mx - 0.06) / 0.22, 0, 1)
    alpha = 1 - green
    out = a.copy()
    out[..., 1] = np.minimum(g, mx * 1.02 + 0.02)  # despill
    # also pull remaining green tint out of the semi-transparent edge pixels
    edge = (alpha > 0) & (alpha < 1)
    out[..., 1] = np.where(edge, np.minimum(out[..., 1], (r + b) * 0.5 * 0.95), out[..., 1])
    return out, alpha


def whiteness(a):
    mxa, mna = a.max(-1), a.min(-1)
    sat = (mxa - mna) / (mxa + 1e-6)
    return sat, mxa


def card_mask(a, rect=None, grow=2):
    """the blank white card(s): low-saturation bright pixels, grown a little into whitish edge pixels only"""
    sat, mx = whiteness(a)
    white = (sat < 0.10) & (mx > 0.80)
    if rect is not None:
        m = np.zeros_like(white)
        x0, y0, x1, y1 = rect
        m[y0:y1, x0:x1] = True
        white &= m
    lab, n = ndi.label(white)
    if n:
        sizes = ndi.sum(white, lab, range(1, n + 1))
        white = np.isin(lab, [i + 1 for i, s in enumerate(sizes) if s > 4000])
    white = ndi.binary_fill_holes(white)
    # grow only into pixels that are not clearly skin, so the thumb edge is never eaten
    skin = (sat > 0.16) & (a[..., 0] > a[..., 2])
    grown = ndi.binary_dilation(white, iterations=grow) & ~skin
    return white | grown


def to_rgba(rgb, alpha, blur=0.7):
    al = Image.fromarray((np.clip(alpha, 0, 1) * 255).astype(np.uint8))
    if blur:
        al = al.filter(ImageFilter.GaussianBlur(blur))
    im = Image.fromarray((np.clip(rgb, 0, 1) * 255).astype(np.uint8)).convert('RGBA')
    im.putalpha(al)
    return im


def shadow(alpha, size, blur, off, k):
    """black layer whose alpha is the blurred silhouette (rendered at `size`)"""
    s = Image.fromarray((np.clip(alpha, 0, 1) * 255).astype(np.uint8)).resize(size, Image.LANCZOS)
    sc = size[0] / alpha.shape[1]
    s = s.filter(ImageFilter.GaussianBlur(blur * sc))
    a = np.asarray(s).astype(np.float32) * k
    out = np.zeros((size[1], size[0]), np.float32)
    dx, dy = round(off[0] * sc), round(off[1] * sc)
    h, w = a.shape
    out[max(dy, 0):h + min(dy, 0), max(dx, 0):w + min(dx, 0)] = a[max(-dy, 0):h - max(dy, 0), max(-dx, 0):w - max(dx, 0)]
    im = Image.new('RGBA', size, (0, 0, 0, 0))
    im.putalpha(Image.fromarray(out.astype(np.uint8)))
    return im


def save(im, path, q, lossless_alpha=False):
    """cwebp via a temp PNG (Pillow's webp saver is fine too, but cwebp gives -alpha_q control)"""
    with tempfile.NamedTemporaryFile(suffix='.png', delete=False) as t:
        im.save(t.name)
    subprocess.run(['cwebp', '-quiet', '-q', str(q), '-alpha_q', '90', '-m', '6', t.name, '-o', str(path)], check=True)
    Path(t.name).unlink()
    print(f'  {path.relative_to(ROOT)}  {path.stat().st_size / 1024:.0f} KB  {im.size[0]}x{im.size[1]}')


def poly_mask(shape, poly, feather):
    from PIL import ImageDraw
    m = Image.new('L', (shape[1], shape[0]), 0)
    ImageDraw.Draw(m).polygon([tuple(p) for p in poly], fill=255)
    m = m.filter(ImageFilter.GaussianBlur(feather))
    return np.asarray(m).astype(np.float32) / 255


def glow_layer(rgb, alpha, cfg):
    """bright lines and nodes only (local contrast + near-white peaks), alpha = their strength"""
    lum = rgb.max(-1)
    hp = lum - ndi.gaussian_filter(lum, 5)
    g = np.clip((hp - cfg['glow_lo']) / (cfg['glow_hi'] - cfg['glow_lo']), 0, 1)
    g = np.maximum(g, np.clip((lum - 0.82) / 0.15, 0, 1))
    g = g * np.clip(alpha, 0, 1)
    col = np.clip(rgb / np.maximum(lum, 1e-3)[..., None] * 0.55 + 0.45, 0, 1)  # the line's hue, pushed toward white
    return col, g


def process(vid):
    cfg = dict(DEFAULTS)
    pj = PHOTOS / vid / 'process.json'
    if pj.exists():
        cfg.update(json.loads(pj.read_text()))
    src, out = PHOTOS / vid, OUT / vid
    out.mkdir(parents=True, exist_ok=True)
    q = cfg['quality']
    print(vid)

    # ---------------------------------------------------------------- hold
    ae_rgb = load(src / 'hold-empty.png')
    ac_rgb = load(src / 'hold-cards.png')
    e, ae = key(ae_rgb)
    c, ac = key(ac_rgb)
    H, W = ae.shape
    size = (cfg['hold_width'], round(H * cfg['hold_width'] / W))
    sc = size[0] / W

    def rs(im):
        return im.resize(size, Image.LANCZOS)

    save(rs(to_rgba(e, ae)), out / 'hold-back.webp', q)

    # front layer: everything of the hand that is IN FRONT of the cards. hold-empty is pixel-registered with
    # hold-cards, so a pixel that is the same skin in both photos is in front of (or clear of) the cards, while the
    # knuckles/fingers the cards hide differ and drop out by themselves (a wider fan passes over them).
    # The polygon only keeps the arm out and feathers the join; hold-back underneath is identical skin there.
    diff = np.maximum(np.maximum(np.abs(e[..., 0] - c[..., 0]), np.abs(e[..., 1] - c[..., 1])), np.abs(e[..., 2] - c[..., 2]))
    same = (diff < cfg['same_tol']) & (ac > 0.5) & (ae > 0.5)
    same = ndi.binary_closing(same, iterations=2)
    same = ndi.binary_fill_holes(same)
    lab, nl = ndi.label(same)
    if nl:
        sizes = ndi.sum(same, lab, range(1, nl + 1))
        same = np.isin(lab, [k + 1 for k, z in enumerate(sizes) if z > 1500])
    same = ndi.binary_erosion(same, iterations=1)
    pm = poly_mask((H, W), cfg['thumb_poly'], cfg['thumb_feather'])
    thumb_alpha = ndi.gaussian_filter(same.astype(np.float32), 1.0) * pm
    col = e
    if cfg['thumb_from_cards']:
        front = (ac > 0.5) & ~card_mask(ac_rgb, grow=3)
        front = ndi.binary_erosion(ndi.binary_fill_holes(front), iterations=1)
        thumb_alpha = ndi.gaussian_filter(front.astype(np.float32), 1.0) * pm
        col = c
    save(rs(to_rgba(col, thumb_alpha, blur=0.5)), out / 'hold-thumb.webp', q)
    if cfg['glow']:
        save(rs(to_rgba(*glow_layer(e, ae, cfg), blur=0)), out / 'hold-back-glow.webp', q)
        save(rs(to_rgba(*glow_layer(col, thumb_alpha, cfg), blur=0)), out / 'hold-thumb-glow.webp', q)

    save(shadow(ae, (size[0] // 2, size[1] // 2), 18, (14, 18), 0.5), out / 'hold-shadow.webp', 70)

    # picker thumbnail: hand holding the fan (white cards kept), cropped square
    ys, xs = np.where(ac > 0.5)
    x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
    full = to_rgba(c, ac).crop((x0, y0, x1 + 1, y1 + 1))
    side = max(full.size)
    sq = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    sq.alpha_composite(full, ((side - full.width) // 2, (side - full.height) // 2))
    save(sq.resize((160, 160), Image.LANCZOS), out / 'thumb.webp', 85)

    # ---------------------------------------------------------------- reach
    r_rgb = load(src / 'reach.png')
    a, al = key(r_rgb)
    H2, W2 = al.shape
    w = card_mask(r_rgb, rect=cfg['card_rect'], grow=2)
    skin = al * (~w)
    fade = np.ones(H2, np.float32)
    n = round(H2 * cfg['reach_fade'])
    fade[H2 - n:] = np.linspace(1, 0, n) ** 1.3
    skin = skin * fade[:, None]
    size2 = (cfg['reach_width'], round(H2 * cfg['reach_width'] / W2))
    save(to_rgba(a, skin).resize(size2, Image.LANCZOS), out / 'reach.webp', q)
    tm = poly_mask((H2, W2), cfg['reach_thumb_poly'], cfg['reach_thumb_feather'])
    save(to_rgba(a, skin * tm, blur=0.5).resize(size2, Image.LANCZOS), out / 'reach-thumb.webp', q)
    if cfg['glow']:
        save(to_rgba(*glow_layer(a, skin, cfg), blur=0).resize(size2, Image.LANCZOS), out / 'reach-glow.webp', q)
        save(to_rgba(*glow_layer(a, skin * tm, cfg), blur=0).resize(size2, Image.LANCZOS), out / 'reach-thumb-glow.webp', q)
    save(shadow(skin, (size2[0] // 2, size2[1] // 2), 16, (12, 16), 0.5), out / 'reach-shadow.webp', 70)


if __name__ == '__main__':
    ids = sys.argv[1:] or sorted(p.name for p in PHOTOS.iterdir() if p.is_dir())
    for i in ids:
        process(i)
