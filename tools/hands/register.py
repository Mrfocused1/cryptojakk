"""Align generated hand images to the Tan template.
1. if hold-cards.png is not template-sized (or hold-cards-raw.png exists), fit it to the Tan cards (similarity on the card masks)
2. fit hold-empty.png to hold-cards.png on the hand outside the cards
usage: register.py <variant>   (keeps the originals as *-raw.png; alpha PNGs or green-screen photos)"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage as ndi, optimize

sys.path.insert(0, str(Path(__file__).resolve().parent))
from process import card_mask  # noqa: E402

P = Path(__file__).resolve().parent / 'photos'


def alpha(im):
    """hand+card coverage: the alpha channel times the green-screen key (either may be absent)"""
    a = np.asarray(im.convert('RGBA')).astype(np.float32) / 255
    if a[..., 3].min() < 0.5:  # a real cut-out: its alpha is the answer (the hand itself may be green)
        return a[..., 3]
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    return 1 - np.clip((g - np.maximum(r, b) - 0.06) / 0.22, 0, 1)


def warp(im, W, H, s, rot, tx, ty):
    c, sn = np.cos(rot), np.sin(rot)
    # output (x,y) -> input: inverse of  out = s*R*in + t
    a, b, d, e = c / s, sn / s, -sn / s, c / s
    inv = (a, b, -(a * tx + b * ty), d, e, -(d * tx + e * ty))
    return im.transform((W, H), Image.AFFINE, inv, resample=Image.BICUBIC)


def on_green(im):
    im = im.convert('RGBA')
    bg = Image.new('RGBA', im.size, (0, 208, 0, 255))
    bg.alpha_composite(im)
    return np.asarray(bg.convert('RGB')).astype(np.float32) / 255


def fit_cards(d, name='hold-cards'):
    """warp <name>-raw.png so its card(s) land on the Tan template's cards"""
    tim = Image.open(P / 'tan-m' / f'{name}.png')
    W, H = tim.size
    ref = card_mask(np.asarray(tim.convert('RGB')).astype(np.float32) / 255, grow=0)
    raw = Image.open(d / f'{name}-raw.png').convert('RGBA')
    g = on_green(raw)
    mxa, mna = g.max(-1), g.min(-1)
    src = ((mxa - mna) / (mxa + 1e-6) < 0.06) & (mxa > 0.86)  # paper-white only: brushed silver/chrome stays out
    src = ndi.binary_opening(src, iterations=15)  # also drops silver blades lying on or beside the cards
    lab, n = ndi.label(src)
    if n:
        sz = ndi.sum(src, lab, range(1, n + 1))
        src = np.isin(lab, [i + 1 for i, v in enumerate(sz) if v > 4000])
    src = ndi.binary_fill_holes(src)
    ys, xs = np.nonzero(ref); ry, rx = np.nonzero(src)
    s0 = (np.ptp(xs) + np.ptp(ys)) / (np.ptp(rx) + np.ptp(ry))
    k = 4
    refs = ref[::k, ::k].astype(np.float32)
    sm = Image.fromarray(src.astype(np.uint8) * 255)

    def loss(p):
        s, rot, tx, ty = p
        w = np.asarray(warp(sm, W, H, s, rot, tx, ty).resize(refs.shape[::-1])) / 255.0
        return 1 - (w * refs).sum() / np.maximum(w, refs).sum()

    x0 = [s0, 0.0, xs.mean() - s0 * rx.mean(), ys.mean() - s0 * ry.mean()]
    print(f'cards: start scale {s0:.3f}')
    bounds = [(s0 * 0.7, s0 * 1.4), (-0.4, 0.4), (x0[2] - W * 0.4, x0[2] + W * 0.4), (x0[3] - H * 0.4, x0[3] + H * 0.4)]
    r = optimize.minimize(loss, x0, method='Powell', bounds=bounds, options=dict(xtol=1e-3, ftol=1e-6, maxiter=6000))
    s, rot, tx, ty = r.x
    out = warp(raw, W, H, s, rot, tx, ty)
    if name == 'reach':  # a shrunk arm stops short of the bottom: continue its last full row down (the game fades it)
        a = np.asarray(out).copy()
        rows = np.nonzero(a[..., 3].max(1) > 200)[0]
        last = rows.max() - 14  # skip the soft resampled edge rows
        k = a.shape[0] - last
        a[last:] = a[last - k:last][::-1]  # mirror the sleeve above the cut: texture runs on, the game fades it
        out = Image.fromarray(a)
    out.save(d / f'{name}.png')
    print(f'{name}: scale {s:.4f} rot {np.degrees(rot):.2f} deg t ({tx:.1f},{ty:.1f})  card IoU {1 - r.fun:.3f}')
    return (s, rot, tx, ty), raw.size


def main(v):
    d = P / v
    if not (d / 'hold-cards-raw.png').exists() and Image.open(d / 'hold-cards.png').size != Image.open(P / 'tan-m' / 'hold-cards.png').size:
        (d / 'hold-cards.png').rename(d / 'hold-cards-raw.png')
    starts = []
    if (d / 'hold-cards-raw.png').exists():
        t, size = fit_cards(d)
        starts.append((t, size))
    if (d / 'reach-raw.png').exists():
        fit_cards(d, 'reach')
    raw = d / 'hold-empty-raw.png'
    if not raw.exists():
        (d / 'hold-empty.png').rename(raw)
    cards_im = Image.open(d / 'hold-cards.png')
    W, H = cards_im.size
    emp = Image.open(raw).convert('RGBA')
    ac = alpha(cards_im) > 0.5
    tmpl = P / 'tan-m' / 'hold-cards.png'
    cards = card_mask(np.asarray(Image.open(tmpl).convert('RGB')).astype(np.float32) / 255, grow=6)
    ref = ac & ~ndi.binary_dilation(cards, iterations=8)  # hand pixels the cards do not cover
    k = 4
    refs = ref[::k, ::k].astype(np.float32)
    ea = Image.fromarray((alpha(emp) * 255).astype(np.uint8))
    valid = ~ndi.binary_dilation(cards, iterations=8)[::k, ::k]

    def loss(p):
        s, rot, tx, ty = p
        w = np.asarray(warp(ea, W, H, s, rot, tx, ty).resize((W // k + (W % k > 0), H // k + (H % k > 0))))[: refs.shape[0], : refs.shape[1]] / 255.0
        w = w * valid
        inter = (w * refs).sum(); uni = np.maximum(w, refs).sum()
        return 1 - inter / uni

    # start: match bounding boxes of the forearm-bottom region
    s0 = H / emp.height
    x0s = [list(t) for t, size in starts if size == emp.size]  # same framing as the raw hold-cards: start from its fit
    for s in (s0 * 0.95, s0, s0 * 1.05, 1.0):
        for tx in (0, (W - emp.width * s) / 2):
            x0s.append([s, 0.0, tx, H - emp.height * s])
    best = None
    for x0 in x0s:
        r = optimize.minimize(loss, x0, method='Powell', options=dict(xtol=1e-3, ftol=1e-5, maxiter=4000))
        if best is None or r.fun < best.fun:
            best = r
    s, rot, tx, ty = best.x
    out = warp(emp, W, H, s, rot, tx, ty)
    out.save(d / 'hold-empty.png')
    print(f'{v}: scale {s:.4f} rot {np.degrees(rot):.2f} deg t ({tx:.1f},{ty:.1f})  IoU outside cards {1 - best.fun:.3f}')


if __name__ == '__main__':
    main(sys.argv[1])
