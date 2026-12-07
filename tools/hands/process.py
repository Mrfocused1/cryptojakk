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
    # ---- stylised-art clean-up (all off by default; the photographic variants never use them)
    'clean': False,            # master switch for the options below
    'clean_open': 13,          # diameter (source px) of the opening that deletes thin protrusions (glitch bars outside)
    'clean_bars': True,        # replace bright flat horizontal dashes inside the silhouette by the vertical median
    'clean_bar_median': 25,    # height of the vertical median (must exceed 2x the tallest bar)
    'clean_bar_len': 16,       # a bar must survive a horizontal opening of this length
    'clean_bar_flat': 0.08,    # max channel step between neighbouring pixels along a bar
    'clean_bar_thr': 0.12,     # ... and be this much brighter than the vertical median
    'clean_erode': 1.5,        # alpha erosion (px) before the colour bleed
    'clean_bleed': 6.0,        # pixels this close to the edge take the colour of the nearest interior pixel
    'clean_card_band': 14.0,    # near-edge band (px) where bright low-saturation card remnants are dropped
    'clean_card_grow': 16,     # ... and only next to where the card mask was (dilated by this many px)
    'clean_dark_band': 24.0,    # near-edge band (px) where very dark pixels fade out (navy shards)
    'clean_dark_lo': 0.10,
    'clean_dark_hi': 0.16,
    # write <layer>-halo.webp (own colours, heavily blurred, extended past the silhouette) next to the shadows
    'reach_blue_from': 0.62,   # fraction of the reach height where the forearm is pulled towards blue/violet
    'halo': False,
    'halo_sigma': 22,
    'halo_alpha': 0.55,
    'halo_sat': 1.5,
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


def _disk(r):
    y, x = np.ogrid[-r:r + 1, -r:r + 1]
    return (x * x + y * y) <= r * r + 0.5


def _smooth(lo, hi, x):
    t = np.clip((x - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def _vfill(rgb, mask):
    """fill masked runs column by column with a linear blend between the nearest unmasked pixels above and below"""
    out = rgb.copy()
    h = rgb.shape[0]
    for x in np.where(mask.any(0))[0]:
        col = mask[:, x]
        ys = np.where(col)[0]
        starts = ys[np.r_[True, np.diff(ys) > 1]]
        ends = ys[np.r_[np.diff(ys) > 1, True]]
        for y0, y1 in zip(starts, ends):
            ya, yb = max(y0 - 1, 0), min(y1 + 1, h - 1)
            n = y1 - y0 + 2
            t = (np.arange(y0, y1 + 1) - ya)[:, None] / max(yb - ya, 1)
            out[y0:y1 + 1, x] = rgb[ya, x] * (1 - t) + rgb[yb, x] * t
    return out


def clean_layer(rgb, alpha, cfg, card=None):
    """Clean one stylised layer. Returns (rgb, alpha). Order matters:
    interior bars -> protrusions -> card remnants -> dark shards -> erode + edge colour bleed."""
    rgb = rgb.copy()
    alpha = np.clip(alpha, 0, 1)
    solid = alpha > 0.5
    # 1. interior bars: bright, flat, wide, thin dashes -> colour of the vertical median
    if cfg['clean_bars']:
        med = np.stack([ndi.median_filter(rgb[..., k], size=(cfg['clean_bar_median'], 1)) for k in range(3)], -1)
        bright = ((rgb - med).max(-1) > cfg['clean_bar_thr']) & solid  # brighter in any channel (cyan/pink dashes on purple)
        # the glitch bars are FLAT colour along their length (nodes, lines and rims are not)
        flat = np.abs(rgb - np.roll(rgb, 1, axis=1)).max(-1) < cfg['clean_bar_flat']
        bars = ndi.binary_opening(bright, structure=np.ones((3, cfg['clean_bar_len']), bool))
        # short stubs on the rim are cut by the silhouette: accept a shorter run there (still flat and 3 rows tall)
        near = ndi.distance_transform_edt(solid) <= 14
        bars |= ndi.binary_opening(bright & flat & near, structure=np.ones((3, 9), bool))
        bars = ndi.binary_dilation(bars, structure=np.ones((7, 5), bool))
        if bars.any():
            rgb = _vfill(rgb, bars)
    # 2. protruding bars: opening of the alpha with a round element deletes everything thinner than it, then re-feather
    r = max(1, int(cfg['clean_open']) // 2)
    opened = ndi.binary_opening(solid, structure=_disk(r))
    # keep the original soft edge where the shape survived, drop what the opening removed
    keep = ndi.binary_dilation(opened, structure=_disk(2))
    alpha = alpha * keep
    solid = opened
    # 3. card remnants: the card is removed, and so are bright low-saturation pixels (its shaded edge, the pale lavender
    #    rim it leaves on the thumb) within a band of the hand's edge next to where the card was
    if card is not None:
        hand = (alpha > 0.5) & ~card
        sat, mx = whiteness(rgb)
        d_hand = ndi.distance_transform_edt(hand)
        band = ndi.binary_dilation(card, structure=_disk(int(cfg['clean_card_grow']))) & (d_hand <= cfg['clean_card_band'])
        white = (sat < 0.27) & (mx > 0.68) & band
        white = ndi.binary_dilation(white, structure=_disk(1)) & band
        alpha = np.where(white | card, 0, alpha)
    # 4. dark shards near the edge
    d_in = ndi.distance_transform_edt(alpha > 0.5)
    lum = rgb.max(-1)
    near = d_in <= cfg['clean_dark_band']
    dark = 1 - _smooth(cfg['clean_dark_lo'], cfg['clean_dark_hi'], lum)
    alpha = alpha * np.where(near, 1 - dark, 1)
    # drop specks the removals left behind
    lab, n = ndi.label(alpha > 0.5)
    if n:
        sizes = ndi.sum(alpha > 0.5, lab, range(1, n + 1))
        alpha = alpha * np.isin(lab, [i + 1 for i, z in enumerate(sizes) if z > 400])
    # 5. erode, then bleed the colour of the solid interior outwards over the edge band
    m = alpha > 0.5
    d_in = ndi.distance_transform_edt(m)
    ero = cfg['clean_erode']
    alpha = alpha * _smooth(ero - 0.5, ero + 0.5, d_in + 0.5)
    interior = d_in >= cfg['clean_bleed']
    _, idx = ndi.distance_transform_edt(~interior, return_indices=True)
    src = rgb[idx[0], idx[1]]
    w = (1 - _smooth(cfg['clean_bleed'] * 0.5, cfg['clean_bleed'], d_in))[..., None]
    w = np.where(m[..., None], w, 1.0)  # everything outside the solid core is bled
    # partly transparent pixels deeper inside (glow fades) carry green spill too: bleed those as well
    w = np.maximum(w, ((alpha < 0.9) & (alpha > 0))[..., None].astype(np.float32) * (d_in[..., None] < 12))
    rgb = rgb * (1 - w) + src * w
    # final despill guard: never greener than blue/red
    mxrb = np.maximum(rgb[..., 0], rgb[..., 2])
    rgb[..., 1] = np.minimum(rgb[..., 1], mxrb * 1.0 + 0.01)
    alpha = ndi.gaussian_filter(alpha, 0.6)
    return rgb, alpha


def halo(rgb, alpha, size, cfg):
    """the hand's own colours, heavily blurred and extended past the silhouette; alpha = blurred silhouette * k"""
    a = Image.fromarray((np.clip(alpha, 0, 1) * 255).astype(np.uint8)).resize(size, Image.LANCZOS)
    a = np.asarray(a).astype(np.float32) / 255
    c = np.asarray(Image.fromarray((np.clip(rgb, 0, 1) * 255).astype(np.uint8)).resize(size, Image.LANCZOS)).astype(np.float32) / 255
    sg = cfg['halo_sigma'] * size[0] / alpha.shape[1]
    ba = ndi.gaussian_filter(a, sg)
    bc = np.stack([ndi.gaussian_filter(c[..., k] * a, sg) for k in range(3)], -1) / np.maximum(ba, 1e-4)[..., None]
    grey = bc.mean(-1, keepdims=True)
    bc = np.clip(grey + (bc - grey) * cfg['halo_sat'], 0, 1)
    out = np.clip(bc * 1.0, 0, 1)
    return to_rgba(out, np.clip(ba * cfg['halo_alpha'], 0, 1), blur=0)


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
    if cfg['clean']:
        e, ae = clean_layer(e, ae, cfg)
        c0, ac0 = c, ac  # the picker thumbnail keeps the white cards
        c, ac = clean_layer(c, ac, cfg, card=card_mask(ac_rgb, grow=3))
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
    if cfg['halo']:
        save(halo(e, ae, (size[0] // 2, size[1] // 2), cfg), out / 'hold-halo.webp', 80)

    # picker thumbnail: hand holding the fan (white cards kept), cropped square
    if cfg['clean']:
        c, ac = c0, ac0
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
    if cfg['clean']:
        a, al = clean_layer(a, al, cfg, card=w)  # before the fade, so spill never reaches the faded forearm
        # the forearm fades out over green-screen spill (olive/yellow nodes, teal haze): keep it blue/violet all the way
        t = _smooth(cfg['reach_blue_from'], 1.0, np.arange(H2, dtype=np.float32) / H2)[:, None]
        mx = a.max(-1)
        a = a.copy()
        a[..., 2] = a[..., 2] * (1 - t) + np.maximum(a[..., 2], mx * 0.97) * t
        a[..., 1] = a[..., 1] * (1 - t) + np.minimum(a[..., 1], a[..., 2] * 0.8) * t
        a[..., 0] = a[..., 0] * (1 - t) + np.minimum(a[..., 0], a[..., 2] * 0.9) * t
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
    if cfg['halo']:
        save(halo(a, skin, (size2[0] // 2, size2[1] // 2), cfg), out / 'reach-halo.webp', 80)


if __name__ == '__main__':
    ids = sys.argv[1:] or sorted(p.name for p in PHOTOS.iterdir() if p.is_dir())
    for i in ids:
        process(i)
