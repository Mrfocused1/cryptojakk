"""Align a mis-sized hold-empty.png to hold-cards.png (similarity transform fitted on the hand outside the cards).
usage: register.py <variant>   (keeps the original as hold-empty-raw.png; alpha PNGs or green-screen photos)"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage as ndi, optimize

sys.path.insert(0, str(Path(__file__).resolve().parent))
from process import card_mask  # noqa: E402

P = Path(__file__).resolve().parent / 'photos'


def alpha(im):
    a = np.asarray(im.convert('RGBA')).astype(np.float32) / 255
    if a[..., 3].min() < 0.5:
        return a[..., 3]
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    return 1 - np.clip((g - np.maximum(r, b) - 0.06) / 0.22, 0, 1)


def warp(im, W, H, s, rot, tx, ty):
    c, sn = np.cos(rot), np.sin(rot)
    # output (x,y) -> input: inverse of  out = s*R*in + t
    a, b, d, e = c / s, sn / s, -sn / s, c / s
    inv = (a, b, -(a * tx + b * ty), d, e, -(d * tx + e * ty))
    return im.transform((W, H), Image.AFFINE, inv, resample=Image.BICUBIC)


def main(v):
    d = P / v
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
    best = None
    for s in (s0 * 0.95, s0, s0 * 1.05, 1.0):
        for tx in (0, (W - emp.width * s) / 2):
            r = optimize.minimize(loss, [s, 0.0, tx, H - emp.height * s], method='Powell',
                                  options=dict(xtol=1e-3, ftol=1e-5, maxiter=4000))
            if best is None or r.fun < best.fun:
                best = r
    s, rot, tx, ty = best.x
    out = warp(emp, W, H, s, rot, tx, ty)
    out.save(d / 'hold-empty.png')
    print(f'{v}: scale {s:.4f} rot {np.degrees(rot):.2f} deg t ({tx:.1f},{ty:.1f})  IoU outside cards {1 - best.fun:.3f}')


if __name__ == '__main__':
    main(sys.argv[1])
