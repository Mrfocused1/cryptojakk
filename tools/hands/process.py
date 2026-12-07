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
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage as ndi
from scipy.spatial import ConvexHull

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
    # a variant whose directory only holds reference pictures of a procedural (3D) hand is not processed
    'skip': False,
    # for edits of another variant's photos (same pose and cards, different hand: e.g. a sparkly glove that is as bright
    # and grey as the cards): take the cards' shape from that variant's photos instead of finding white pixels, and cut
    # the thumb layer straight from hold-cards (the hand's texture differs between hold-empty and hold-cards)
    'cards_from': None,
    # with cards_from: the front (thumb) layer = the visible hand of hold-cards inside this polygon (source px), cut with
    # a crisp occlusion edge; and hold-back reuses hold-cards' pixels wherever the hand is visible there, so both layers
    # carry the same texture and no seam can show where they meet
    'front_poly': None,
    'front_feather': 3,
    'clip_poly': None,
    'front_mask': None,
    'front_grow': 0,
    'front_grow_from': 0,
    'front_add_poly': None,
    'front_grow_under': 60,
    'front_ink': 0,
    'front_open': 0,
    'from_empty': False,
    'back_from_empty': False,
    'back_open': 0,
    'back_empty_poly': None,
    'front_no_paper': 0,
    'use_alpha': False,
    'reach_top_fade': 0,
    'reach_clip_poly': None,
    'back_behind_cards': 0,
    'front_min_lum': 0,
    'own_cards': False,  # also cut the photo's own white cards (only for hands that are never white)
    'reach_own_card': 0,  # grow (px) of the photo's own reach card cut, for generated hands that drift
}


def load(p):
    im = Image.open(p)
    if im.mode in ('RGBA', 'LA', 'P'):
        im = im.convert('RGBA')
        if im.getchannel('A').getextrema()[0] < 128:  # cut-out PNG: put it on the green screen key() expects
            bg = Image.new('RGBA', im.size, (0, 208, 0, 255))
            bg.alpha_composite(im)
            im = bg
    return np.asarray(im.convert('RGB')).astype(np.float32) / 255


def load_rgba(p):
    """a cut-out PNG as (rgb, alpha); rgb is zeroed where fully transparent (generators leave glow colours there)"""
    a = np.asarray(Image.open(p).convert('RGBA')).astype(np.float32) / 255
    al = a[..., 3]
    return a[..., :3] * (al > 0.01)[..., None], al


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


def paper_mask(a, grow=2):
    """the blank cards only, for hands with silver parts: paper is brighter (>0.89) than brushed silver and comes in
    wide shapes, so thin bright highlights drop out; a blade lying on a card stays out of the mask"""
    sat, mx = whiteness(a)
    paper = (sat < 0.08) & (mx > 0.89)
    m = ndi.binary_opening(paper, iterations=15)
    lab, n = ndi.label(m)
    if n:
        sizes = ndi.sum(m, lab, range(1, n + 1))
        m = np.isin(lab, [i + 1 for i, v in enumerate(sizes) if v > 4000])
    m = ndi.binary_dilation(m, iterations=16, mask=paper | ndi.binary_dilation(m, iterations=1))  # regrow over paper
    m = ndi.binary_fill_holes(ndi.binary_closing(m, iterations=8))  # the grey edge lines between fanned cards
    return ndi.binary_dilation(m, iterations=grow)


def outlined_cards(a, near, reach=10):
    """cartoon cards on a white hand: the white areas the ink lines enclose that lie mostly on the template's cards
    (near), plus the ink around them that is not the hand's own outline (ink within reach px of the hand's white)"""
    sat, mx = whiteness(a)
    white = (sat < 0.12) & (mx > 0.75)
    lab, n = ndi.label(white)
    if not n:
        return near
    idx = np.arange(1, n + 1)
    size = ndi.sum(white, lab, idx)
    on = ndi.sum(white & near, lab, idx)
    m = np.isin(lab, idx[(on > 0.6 * size) & (size > 300)])
    hand = white & ~m
    d_card = ndi.distance_transform_edt(~m)
    d_hand = ndi.distance_transform_edt(~hand)
    ink = ~white
    thin = ink & ~ndi.binary_opening(ink, iterations=3)  # a card's hairline edge, not the glove's thick outline
    return m | (ink & (d_card <= reach) & ((d_hand > reach) | thin))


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
    if grow < 1:  # scipy dilates until nothing changes when iterations < 1
        return white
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


def save(im, path, q, lossless=False):
    """cwebp via a temp PNG (Pillow's webp saver is fine too, but cwebp gives -alpha_q control)"""
    with tempfile.NamedTemporaryFile(suffix='.png', delete=False) as t:
        im.save(t.name)
    mode = ['-lossless', '-z', '9'] if lossless else ['-q', str(q), '-alpha_q', '90', '-m', '6']
    subprocess.run(['cwebp', '-quiet', *mode, t.name, '-o', str(path)], check=True)
    Path(t.name).unlink()
    print(f'  {path.relative_to(ROOT)}  {path.stat().st_size / 1024:.0f} KB  {im.size[0]}x{im.size[1]}')


def poly_mask(shape, poly, feather):
    from PIL import ImageDraw
    m = Image.new('L', (shape[1], shape[0]), 0)
    ImageDraw.Draw(m).polygon([tuple(p) for p in poly], fill=255)
    m = m.filter(ImageFilter.GaussianBlur(feather))
    return np.asarray(m).astype(np.float32) / 255


def process(vid):
    cfg = dict(DEFAULTS)
    pj = PHOTOS / vid / 'process.json'
    if pj.exists():
        cfg.update(json.loads(pj.read_text()))
    if cfg['skip']:
        print(f'{vid}: skipped (procedural 3D hand, see tools/hands3d/render.ts)')
        return
    src, out = PHOTOS / vid, OUT / vid
    out.mkdir(parents=True, exist_ok=True)
    q = cfg['quality']
    print(vid)

    # ---------------------------------------------------------------- hold
    ae_rgb = load(src / 'hold-empty.png')
    ac_rgb = load(src / 'hold-cards.png')
    e, ae = key(ae_rgb)
    c, ac = key(ac_rgb)
    if cfg['use_alpha']:  # cut-out PNGs of a hand that is itself green: trust the alpha, never key
        e2, ae2 = load_rgba(src / 'hold-empty.png')
        r_, g_, b_ = e2[..., 0], e2[..., 1], e2[..., 2]
        screen = ((g_ > 0.6) & (r_ < 0.12) & (b_ < 0.12) & (ae2 > 0.5)).mean()  # pure chroma green, not a green hand
        if screen < 0.02:  # a true cut-out; a generated green-screen empty hand keeps its key
            e, ae, ae_rgb = e2, ae2, e2
        c, ac = load_rgba(src / 'hold-cards.png')
        ac_rgb = c
    H, W = ae.shape
    size = (cfg['hold_width'], round(H * cfg['hold_width'] / W))
    sc = size[0] / W

    def rs(im):
        return im.resize(size, Image.LANCZOS)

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
    thumb_col = e
    tmpl = PHOTOS / cfg['cards_from'] if cfg['cards_from'] else None
    if tmpl:
        cards = card_mask(load(tmpl / 'hold-cards.png'), grow=3)
        if cfg['own_cards'] == 'outlined':
            cards = outlined_cards(ac_rgb, ndi.binary_dilation(cards, iterations=6))
        elif cfg['own_cards'] == 'paper':  # silver parts on the hand: find the cards by shape as well as colour
            cards = paper_mask(ac_rgb)
        elif cfg['own_cards']:  # hand never white (bone, skin): use this photo's own cards, which sit a few px off the
            cards = card_mask(ac_rgb, grow=3)  # template's (whose thumb is smaller than a generated one)
        vis = ndi.binary_fill_holes((ac > 0.5) & ~cards)
        front = ndi.binary_erosion(vis, iterations=1)
        if cfg['front_min_lum']:  # drop deep shadow (the palm seen past the card edge), keep the lit thumb in one piece
            lit = front & (c.max(-1) > cfg['front_min_lum'])
            lab, n = ndi.label(lit)
            if n:
                sizes = ndi.sum(lit, lab, range(1, n + 1))
                lit = lab == (int(np.argmax(sizes)) + 1)
            front = front & ndi.binary_fill_holes(lit)
        if cfg['front_no_paper']:  # card flecks the paper mask missed (shadowed paper between cards) must not ride on the thumb
            paper = np.median(c[ndi.binary_erosion(cards, iterations=8)], axis=0)  # the photo's own paper colour, shaded paper included
            near = (np.abs(c - paper).max(-1) < cfg['front_no_paper']) | ((np.abs(c - c.mean(-1, keepdims=True)).max(-1) < 0.04) & (c.mean(-1) > 0.6))
            scrap = ndi.binary_dilation(near & ndi.binary_dilation(cards, iterations=40), iterations=2)
            front = ndi.binary_opening(front & ~scrap, iterations=2)
        if cfg['front_open']:  # shave thin slivers (shadow between card edges) off the front layer
            front = ndi.binary_opening(front, iterations=cfg['front_open'])
        if cfg['front_mask']:  # drawn in Affinity (photos/<id>/*.af), exported as a white-on-transparent PNG
            fm = Image.open(PHOTOS / vid / cfg['front_mask']).convert('RGBA').getchannel('A')
            pm = np.asarray(fm.filter(ImageFilter.GaussianBlur(cfg['front_feather']))).astype(np.float32) / 255
            if cfg['front_grow']:  # a shared mask follows a slim thumb: let it reach out over a fatter one's upper-left side
                m = np.asarray(fm) > 128
                edge = np.argwhere(cards & ~ndi.binary_erosion(cards))[::7]
                hull = Image.new('L', (W, H), 0)
                ImageDraw.Draw(hull).polygon([(int(x), int(y)) for y, x in edge[ConvexHull(edge).vertices]], fill=1)
                yy, xx = np.mgrid[:H, :W]
                (bx, by), (tx, ty) = (250, 850), (685, 625)  # thumb axis, base to tip (template px)
                upper = (tx - bx) * (yy - by) - (ty - by) * (xx - bx) < 0
                over = np.zeros_like(cards)  # a card lies just up-left of the pixel: it is thumb lying on the fan, not a finger beside it
                for k in range(2, 100, 2):
                    over |= np.roll(cards, (int(round(0.89 * k)), int(round(0.46 * k))), (0, 1))
                along = ((xx - bx) * (tx - bx) + (yy - by) * (ty - by)) / np.hypot(tx - bx, ty - by)  # px along the axis from the base
                strip = (along >= cfg['front_grow_from']) & front & over & ~m & ndi.binary_dilation(m, iterations=cfg['front_grow']) & (np.asarray(hull) > 0) & upper
                under = np.zeros_like(cards)  # same on the lower side: a card just down-right means thumb on the fan, not a fingertip below it
                for k in range(2, cfg['front_grow_under'], 2):
                    under |= np.roll(cards, (-int(round(0.89 * k)), -int(round(0.46 * k))), (0, 1))
                strip |= (along >= cfg['front_grow_from']) & front & under & ~m & ndi.binary_dilation(m, iterations=cfg['front_grow']) & (np.asarray(hull) > 0) & ~upper
                lab, n = ndi.label(strip)
                if n:
                    sizes = ndi.sum(strip, lab, range(1, n + 1))
                    strip = np.isin(lab, 1 + np.flatnonzero(sizes > 150))
                grown = m | ndi.binary_opening(m | strip, iterations=9)  # opened with the mask, so a thin outline band stays and spikes go
                if cfg['front_add_poly']:  # a stretch of thumb edge no rule reaches (beside a finger, not a card)
                    grown |= front & (poly_mask((H, W), cfg['front_add_poly'], 0) > 0.5)
                pm = np.maximum(pm, ndi.gaussian_filter(grown.astype(np.float32), cfg['front_feather']))
                if cfg['front_ink']:  # cartoon: the art's outline thins to nothing where the thumb lies on the cards; ink that edge
                    rim = ndi.binary_dilation(cards, iterations=cfg['front_ink'] + 2)  # only where the thumb meets a card: no line across the palm
                    band = ndi.gaussian_filter((front & grown & upper & (along >= cfg['front_grow_from']) & rim).astype(np.float32), 0.8)[..., None]
                    c = c * (1 - band) + 0.03 * band
        elif cfg['front_poly']:
            pm = poly_mask((H, W), cfg['front_poly'], cfg['front_feather'])
        thumb_alpha = ndi.gaussian_filter(front.astype(np.float32), 1.0) * pm
        thumb_col = c
        if cfg['from_empty']:  # empty hand in the very same pose: take every pixel from it (no card edges come along)
            region = ndi.gaussian_filter(ndi.binary_dilation(front, iterations=6).astype(np.float32), 1.0)
            thumb_alpha = ae * region * pm
            thumb_col = e
        # hold-back: hold-cards wherever the hand shows there, hold-empty only behind the photo's cards
        if not cfg['from_empty'] and not cfg['back_from_empty']:
            visb = ndi.binary_opening(vis, iterations=cfg['back_open']) if cfg['back_open'] else vis  # drop stray card ink lines
            if cfg['front_no_paper']:
                visb = ndi.binary_opening(visb & ~scrap, iterations=2)
            if cfg['back_empty_poly']:  # here the empty hand's own art (whole fingers) beats the photo's, cut off at its card edge
                visb = visb & ~(poly_mask((H, W), cfg['back_empty_poly'], 0) > 0.5)
            wv = ndi.gaussian_filter(ndi.binary_erosion(visb, iterations=3).astype(np.float32), 1.5)[..., None]
            e = c * wv + e * (1 - wv)
            ae = np.maximum(ae, ac * visb)
        if cfg['back_behind_cards']:  # generated empty hand in another pose: keep it only where the photo's cards hid it
            behind = vis | ndi.binary_dilation(cards, iterations=cfg['back_behind_cards'])
            ae = ae * ndi.gaussian_filter(behind.astype(np.float32), 1.0)
        if cfg['clip_poly']:  # trim bits of the photo's grip (fingertips curled under its cards) that hang out in game
            keep = 1 - poly_mask((H, W), cfg['clip_poly'], 2)
            ae = ae * keep
            thumb_alpha = thumb_alpha * keep
    save(rs(to_rgba(e, ae)), out / 'hold-back.webp', q)
    save(rs(to_rgba(thumb_col, thumb_alpha, blur=0.5)), out / 'hold-thumb.webp', q)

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
    if cfg['use_alpha']:
        a, al = load_rgba(src / 'reach.png')
        r_rgb = a
    H2, W2 = al.shape
    w = card_mask(load(tmpl / 'reach.png') if tmpl else r_rgb, rect=cfg['card_rect'], grow=2)
    if tmpl and cfg['reach_own_card']:  # generated hands drift a few px: also cut whitish card-edge pixels just outside it
        sat, mx = whiteness(r_rgb)
        near = ndi.binary_dilation(w, iterations=cfg['reach_own_card']) & ~ndi.binary_erosion(w, iterations=2)
        thumb = poly_mask((H2, W2), cfg['reach_thumb_poly'], 0) > 0.5
        w = w | (near & ~thumb & (sat < 0.12) & (mx > 0.55))
    if tmpl and cfg['own_cards'] == 'outlined':
        w = outlined_cards(r_rgb, ndi.binary_dilation(w, iterations=6))
    elif tmpl and cfg['own_cards'] == 'paper':  # registered to the template card: cut only its own (blades on it stay)
        w = paper_mask(r_rgb)
    elif tmpl and cfg['own_cards']:
        w = w | card_mask(r_rgb, grow=3)
    skin = al * (~w)
    if cfg['reach_clip_poly']:  # trim a generated card's edge that overhangs the template card
        skin = skin * (1 - poly_mask((H2, W2), cfg['reach_clip_poly'], 1))
    if tmpl and cfg['reach_own_card']:  # drop stray card-edge slivers that are not attached to the hand
        lab, n = ndi.label(skin > 0.1)
        if n > 1:
            sizes = ndi.sum(skin > 0.1, lab, range(1, n + 1))
            keep = np.isin(lab, [i + 1 for i, sz in enumerate(sizes) if sz >= sizes.max() * 0.02])
            skin = skin * ndi.binary_dilation(keep, iterations=2)
    fade = np.ones(H2, np.float32)
    n = round(H2 * cfg['reach_fade'])
    fade[H2 - n:] = np.linspace(1, 0, n) ** 1.3
    if cfg['reach_top_fade']:  # parts above the card that run off the top of the frame fade out instead of cutting
        n2 = cfg['reach_top_fade']
        fade[:n2] = np.minimum(fade[:n2], np.linspace(0, 1, n2) ** 1.5)
    skin = skin * fade[:, None]
    size2 = (cfg['reach_width'], round(H2 * cfg['reach_width'] / W2))
    save(to_rgba(a, skin).resize(size2, Image.LANCZOS), out / 'reach.webp', q)
    tm = poly_mask((H2, W2), cfg['reach_thumb_poly'], cfg['reach_thumb_feather'])
    save(to_rgba(a, skin * tm, blur=0.5).resize(size2, Image.LANCZOS), out / 'reach-thumb.webp', q)
    save(shadow(skin, (size2[0] // 2, size2[1] // 2), 16, (12, 16), 0.5), out / 'reach-shadow.webp', 70)


if __name__ == '__main__':
    ids = sys.argv[1:] or sorted(p.name for p in PHOTOS.iterdir() if p.is_dir())
    for i in ids:
        process(i)
