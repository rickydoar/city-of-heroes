#!/usr/bin/env python3
"""Storefront records (invented names) and their sign atlas. One record drives
sign, awning, blade sign, interior and light colour."""
import os, json, glob
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from common import *

F = '/usr/share/fonts/truetype/'
FONTS = {'serif': F + 'croscore/Tinos-Bold.ttf', 'sans': F + 'croscore/Arimo-Bold.ttf', 'italic': F + 'croscore/Tinos-BoldItalic.ttf',
         'light': F + 'liberation/LiberationSans-Regular.ttf', 'cjk': (glob.glob(F + 'wqy/*') or [F + 'droid/DroidSansFallbackFull.ttf'])[0]}

# name, trade(0 cafe,1 restaurant,2 retail,3 market,4 bar,5 lobby), font, bg, fg, awning
SHOPS = [
    ('FOG LINE COFFEE', 0, 'sans', '#23302b', '#e8dcc0', 1), ('Harbor & Pine Bakery', 0, 'italic', '#5a2a22', '#f0e2c8', 1),
    ('TIDEWATER DELI', 1, 'sans', '#7a2420', '#f4ecd8', 1), ('Osteria Lanterna', 1, 'serif', '#1f2a24', '#d8b878', 1),
    ('MARLOW BOOKS', 2, 'serif', '#1e2c44', '#e6d6b0', 1), ('CORNER MARKET', 3, 'sans', '#2c5a34', '#f2e6a0', 1),
    ('The Brass Anchor', 4, 'serif', '#1a1a1c', '#c9a45a', 0), ('NORTHPOINT PHARMACY', 3, 'sans', '#e8e6e0', '#a3262a', 0),
    ('Juniper Florist', 2, 'italic', '#3e4a3a', '#f0e8dc', 1), ('PACIFIC TAILORS', 2, 'serif', '#2a2622', '#d9c7a0', 0),
    ('SALTBOX RAMEN', 1, 'sans', '#202020', '#e8e0d0', 1), ('BAYVIEW CLEANERS', 2, 'sans', '#dfe6ea', '#23467a', 0),
    ('Little Fern Cafe', 0, 'italic', '#e9e1cf', '#3a4a36', 1), ('KEARNY WINE BAR', 4, 'serif', '#4a1c26', '#e8cfa0', 1),
    ('MISSION OPTICAL', 2, 'light', '#f0f0ee', '#222222', 0), ('GOLDEN CRUMB', 0, 'sans', '#b8862e', '#2a1c10', 1),
    ('Taqueria Sol', 1, 'italic', '#a8442a', '#f6e7c1', 1), ('ALDER & ASH', 2, 'light', '#2b2b2b', '#e0e0e0', 0),
    ('UNION HARDWARE', 3, 'sans', '#8a3a1e', '#f0e0c0', 0), ('Blue Door Bistro', 1, 'serif', '#24406a', '#f0ead8', 1),
    ('MERIDIAN TRUST', 5, 'serif', '#1c1e22', '#c8a860', 0), ('HALCYON CAPITAL', 5, 'light', '#30343a', '#e8e8e8', 0),
    ('ONE HARBOR PLAZA', 5, 'serif', '#3a3632', '#e0d4bc', 0), ('SUMMIT SAVINGS', 5, 'sans', '#1e3a5a', '#ffffff', 0),
    ('金龍酒家 GOLDEN DRAGON', 1, 'cjk', '#8e1c18', '#f2c85a', 1), ('福記茶莊 TEA HOUSE', 0, 'cjk', '#1f5a44', '#f0e0b0', 1),
    ('永安藥房 HERBS', 3, 'cjk', '#e8dcc0', '#8e1c18', 1), ('美華餅家 BAKERY', 0, 'cjk', '#c89a2a', '#6a1410', 1),
    ('新華市場 MARKET', 3, 'cjk', '#1e4a7a', '#ffffff', 1), ('寶光珠寶 JEWELRY', 2, 'cjk', '#1a1a1a', '#e0b850', 0),
    ('PIZZA VESUVIA', 1, 'serif', '#f0ece0', '#a02020', 1), ('Caffe Notte', 0, 'italic', '#203a2c', '#e8d8b0', 1),
]
BLADES = ['HOTEL', 'BAR', 'CAFE', 'DELI', 'BOOKS', 'PARK', '酒家', '茶莊', 'DINER', 'JAZZ', 'SUSHI', 'GIFTS', '藥房', '餅家', 'INN', 'RAMEN']


def font(k, s):
    return ImageFont.truetype(FONTS[k], s)


def fit(d, text, k, w, h):
    s = int(h)
    while s > 10:
        f = font(k, s)
        b = d.textbbox((0, 0), text, font=f)
        if b[2] - b[0] <= w and b[3] - b[1] <= h:
            return f, b
        s -= 2
    return f, b


def main():
    # 2048x2048: top 1536 = 32 signs (2 cols x 16 rows of 1024x96); bottom = 16 blades 128x512
    W = 2048
    im = Image.new('RGB', (W, W)); mask = Image.new('L', (W, W))
    d, m = ImageDraw.Draw(im), ImageDraw.Draw(mask)
    recs = []
    for i, (name, trade, fk, bg, fg, awn) in enumerate(SHOPS):
        x, y = (i % 2) * 1024, (i // 2) * 96
        d.rectangle([x, y, x + 1023, y + 95], fill=bg)
        d.rectangle([x + 6, y + 6, x + 1017, y + 89], outline=fg, width=2)
        f, b = fit(d, name, fk, 820, 54)
        pos = (x + 512 - (b[2] + b[0]) / 2, y + 48 - (b[3] + b[1]) / 2)
        d.text(pos, name, font=f, fill=fg); m.text(pos, name, font=f, fill=255)
        recs.append(dict(trade=trade, bg=int(bg[1:], 16), fg=int(fg[1:], 16), awning=awn))
    pal = [('#5a1a1a', '#f0d8a0'), ('#1a2a3a', '#f0f0f0'), ('#e8e0c8', '#8a1a1a'), ('#1a1a1a', '#f0b040')]
    for i, t in enumerate(BLADES):
        x, y = i * 128, 1536
        bg, fg = pal[i % 4]
        d.rectangle([x, y, x + 127, y + 511], fill=bg); d.rectangle([x + 6, y + 6, x + 121, y + 505], outline=fg, width=4)
        fk = 'cjk' if ord(t[0]) > 255 else 'sans'
        step = min(110, 460 / len(t))
        f = font(fk, int(step * 0.85))
        for j, ch in enumerate(t):
            c = (x + 64, y + 256 + (j - (len(t) - 1) / 2) * step)
            d.text(c, ch, font=f, fill=fg, anchor='mm'); m.text(c, ch, font=f, fill=255, anchor='mm')
    a = np.asarray(im, np.float32)
    rng = np.random.default_rng(3)
    n = np.asarray(Image.fromarray((rng.random((128, 128)) * 255).astype(np.uint8)).resize((W, W), Image.BICUBIC), np.float32) / 255
    a = a * (0.86 + 0.14 * n[..., None])
    Image.fromarray(a.astype(np.uint8)).save(os.path.join(OUT, 'tex', 'signs.webp'), quality=90)
    mask.resize((1024, 1024), Image.LANCZOS).save(os.path.join(OUT, 'tex', 'signmask.webp'), quality=85)
    json.dump(recs, open(os.path.join(OUT, 'tex', 'shops.json'), 'w'))


if __name__ == '__main__':
    main()
