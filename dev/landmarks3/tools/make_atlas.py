"""Bake the 4x4 decal atlas used by KIND.decal. usage: python3 make_atlas.py out.webp"""
import sys, math, random, glob
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

S = 512
R = random.Random(7)
def font(sz, serif=False):
    name = 'DejaVuSerif-Bold.ttf' if serif else 'DejaVuSans-Bold.ttf'
    f = glob.glob('/usr/share/fonts/**/' + name, recursive=True)
    return ImageFont.truetype(f[0], sz) if f else ImageFont.load_default(sz)

def noise(n, seed, oct=5):
    rs = np.random.RandomState(seed); out = np.zeros((n, n))
    for o in range(oct):
        k = 4 << o
        a = rs.rand(k, k)
        im = Image.fromarray((a * 255).astype(np.uint8)).resize((n, n), Image.BICUBIC)
        out += np.asarray(im) / 255 / (1.6 ** o)
    out -= out.min(); return out / out.max()

def shade(h, base=(200, 190, 175), k=6.0):
    """Shade a height field into a relief albedo with cavity darkening."""
    gy, gx = np.gradient(h)
    l = np.clip(0.75 + (-gx * 0.5 - gy) * k * S / 64, 0.3, 1.25)
    cav = np.asarray(Image.fromarray((np.clip(h, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(10))) / 255
    ao = np.clip(0.85 + (h - cav) * 2.2, 0.45, 1.1) * (0.7 + 0.3 * h)
    n = noise(S, 3) * 0.15 + 0.92
    c = np.array(base)[None, None, :] * (l * ao * n)[..., None]
    return Image.fromarray(np.clip(c, 0, 255).astype(np.uint8))

def hmap(draw_fn, blur=4):
    im = Image.new('L', (S, S), 40); d = ImageDraw.Draw(im); draw_fn(d)
    return np.asarray(im.filter(ImageFilter.GaussianBlur(blur))) / 255

def figure(d, x, y, s, pose):
    v = 200
    lean = R.uniform(-0.15, 0.15) * s
    hx, hy = x + lean, y - s
    d.ellipse((hx - s * .07, hy - s * .08, hx + s * .07, hy + s * .08), fill=v + 30)
    d.polygon([(hx - s * .13, hy + s * .12), (hx + s * .13, hy + s * .12), (x + s * .1, y - s * .5), (x - s * .1, y - s * .5)], fill=v)
    d.polygon([(x - s * .11, y - s * .55), (x + s * .11, y - s * .55), (x + s * .2, y), (x - s * .18, y)], fill=v - 30)
    for i in range(5):
        o = (i - 2) * s * .05
        d.line((x + o * .6, y - s * .55, x + o * 1.5, y), fill=v - 80 if i % 2 else v, width=max(2, int(s * .025)))
    for sg in (-1, 1):
        sx, sy = hx + sg * s * .12, hy + s * .15
        a = R.uniform(-1.2, 1.4) if pose else R.uniform(0.6, 1.4)
        ex, ey = sx + sg * math.cos(a) * s * .2, sy + math.sin(a) * s * .2
        d.line((sx, sy, ex, ey), fill=v + 10, width=int(s * .07))
        d.line((ex, ey, ex + sg * s * .12, ey + R.uniform(-.15, .15) * s), fill=v + 10, width=int(s * .055))

def clock(dark):
    bg, fg = ((30, 34, 38), (225, 190, 110)) if dark else ((228, 224, 212), (28, 28, 30))
    im = Image.new('RGB', (S, S), bg); d = ImageDraw.Draw(im); c = S / 2
    d.ellipse((8, 8, S - 8, S - 8), outline=fg, width=14)
    d.ellipse((70, 70, S - 70, S - 70), outline=fg, width=4)
    for i in range(60):
        a = i / 60 * 2 * math.pi; r0 = 222 if i % 5 else 212
        d.line((c + math.sin(a) * r0, c - math.cos(a) * r0, c + math.sin(a) * 232, c - math.cos(a) * 232), fill=fg, width=8 if i % 5 == 0 else 3)
    f = font(44, serif=True)
    nums = ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI']
    for i, t in enumerate(nums):
        a = i / 12 * 2 * math.pi
        g = Image.new('L', (140, 80)); ImageDraw.Draw(g).text((70, 40), t, font=f, fill=255, anchor='mm')
        g = g.resize((100, 80)).rotate(-i * 30, expand=True, resample=Image.BICUBIC)
        im.paste(fg, (int(c + math.sin(a) * 160 - g.width / 2), int(c - math.cos(a) * 160 - g.height / 2)), g)
    for a, L, w in ((math.radians(305), 120, 14), (math.radians(60), 190, 9)):
        d.line((c, c, c + math.sin(a) * L, c - math.cos(a) * L), fill=fg, width=w)
    d.ellipse((c - 16, c - 16, c + 16, c + 16), fill=fg)
    return im

def frieze(d):
    d.rectangle((0, 0, S, 26), fill=230); d.rectangle((0, S - 26, S, S), fill=230)
    for i in range(4): figure(d, 70 + i * 124, S - 50, 380 + R.uniform(-40, 20), True)

def panel(d):
    d.rectangle((0, 0, S, S), outline=240, width=30); d.rectangle((44, 44, S - 44, S - 44), outline=150, width=8)
    figure(d, 256, 450, 390, True); figure(d, 140, 450, 300, False); figure(d, 372, 450, 300, False)

def pediment(d):
    for i in range(-4, 5):
        s = 440 * (1 - abs(i) / 5.2)
        figure(d, 256 + i * 56, 490, s, True)

def rosette(d):
    c = S / 2
    d.rectangle((0, 0, S, S), outline=240, width=28)
    d.ellipse((60, 60, S - 60, S - 60), outline=200, width=22)
    for i in range(12):
        a = i / 12 * 2 * math.pi
        for k in range(8):
            r = 60 + k * 14; w = 22 - abs(k - 3) * 4
            x, y = c + math.cos(a) * r, c + math.sin(a) * r
            d.ellipse((x - w, y - w, x + w, y + w), fill=150 + k * 8)
    d.ellipse((c - 50, c - 50, c + 50, c + 50), fill=250)

def coffer(d):
    for i in range(6):
        m = i * 22; d.rectangle((m, m, S - m, S - m), fill=240 - i * 38)
    c = S / 2
    for i in range(8):
        a = i / 8 * 2 * math.pi; x, y = c + math.cos(a) * 50, c + math.sin(a) * 50
        d.ellipse((x - 30, y - 30, x + 30, y + 30), fill=170)
    d.ellipse((c - 30, c - 30, c + 30, c + 30), fill=230)

def swag(d):
    d.rectangle((0, 0, S, S), outline=230, width=24)
    for k in range(40):
        t = k / 39; x = 70 + t * 372; y = 150 + math.sin(t * math.pi) * 190
        w = 20 + 26 * math.sin(t * math.pi)
        d.ellipse((x - w, y - w + R.uniform(-10, 10), x + w, y + w), fill=R.randint(150, 240))
    for x in (70, 442):
        d.ellipse((x - 40, 100, x + 40, 180), fill=250); d.rectangle((x - 14, 170, x + 14, 330), fill=180)
    d.ellipse((206, 110, 306, 210), fill=220)

def scoreboard():
    im = Image.new('RGB', (S, S), (12, 16, 18)); d = ImageDraw.Draw(im)
    d.rectangle((0, 0, S, 300), fill=(40, 70, 110))
    for y in range(300):
        d.line((0, y, S, y), fill=(int(50 + y * .3), int(90 + y * .3), int(150 + y * .2)))
    d.rectangle((0, 190, S, 300), fill=(50, 110, 45)); d.polygon([(256, 290), (420, 230), (256, 200), (92, 230)], fill=(160, 110, 70))
    d.rectangle((0, 160, S, 192), fill=(30, 50, 40))
    for i in range(500): d.point((R.randrange(S), R.randrange(120, 165)), fill=(R.randrange(80, 255),) * 3)
    d.ellipse((220, 70, 290, 140), fill=(200, 150, 120)); d.pieslice((214, 60, 296, 130), 180, 360, fill=(20, 20, 20))
    d.polygon([(170, 300), (190, 170), (256, 145), (322, 170), (342, 300)], fill=(235, 228, 210))
    d.text((256, 230), '25', font=font(70), fill=(20, 20, 20), anchor='mm')
    f = font(30)
    d.text((20, 318), '    1 2 3 4 5 6 7 8 9  R H E', font=font(26), fill=(240, 200, 90))
    d.text((20, 360), 'VIS 0 1 0 0 2 0        3 6 0', font=font(26), fill=(235, 235, 235))
    d.text((20, 400), 'SF  1 0 0 3 0 1        5 9 1', font=font(26), fill=(255, 130, 50))
    d.text((256, 470), 'BALL 2  STRIKE 1  OUT 2', font=f, fill=(120, 220, 140), anchor='mm')
    return im

def garage():
    im = Image.new('RGB', (S, S), (205, 200, 190)); d = ImageDraw.Draw(im)
    for j in range(4):
        y = j * 128; d.line((0, y, S, y), fill=(90, 88, 84), width=5)
        for i in range(4):
            x = i * 128
            if j == 0: d.rectangle((x + 16, y + 26, x + 112, y + 100), fill=(40, 46, 52), outline=(120, 118, 112), width=4)
            else:
                d.rectangle((x + 14, y + 20, x + 114, y + 108), outline=(150, 146, 138), width=5)
                d.line((x + 18, y + 104, x + 110, y + 104), fill=(235, 232, 225), width=3)
    return im

def door():
    im = Image.new('RGB', (S, S), (92, 52, 36)); d = ImageDraw.Draw(im)
    d.rectangle((90, 40, S - 90, 230), fill=(36, 42, 48), outline=(60, 34, 24), width=10)
    d.line((256, 40, 256, 230), fill=(80, 46, 32), width=10)
    for x in (90, 276):
        for y in (270, 390):
            d.rectangle((x, y, x + 146, y + 95), outline=(55, 30, 22), width=8); d.rectangle((x + 18, y + 16, x + 128, y + 79), fill=(104, 60, 42))
    d.ellipse((440, 280, 470, 310), fill=(190, 160, 90))
    return im

def bronze_door():
    im = Image.new('RGB', (S, S), (48, 44, 38)); d = ImageDraw.Draw(im)
    for x in (0, 256):
        d.rectangle((x + 10, 10, x + 246, S - 10), outline=(120, 100, 60), width=8)
        d.rectangle((x + 40, 40, x + 216, 360), fill=(26, 30, 34))
        for i in range(1, 4): d.line((x + 40 + i * 44, 40, x + 40 + i * 44, 360), fill=(110, 92, 58), width=6)
        for j in range(1, 6): d.line((x + 40, 40 + j * 53, x + 216, 40 + j * 53), fill=(110, 92, 58), width=6)
        d.rectangle((x + 40, 390, x + 216, 470), outline=(110, 92, 58), width=6)
    return im

def ad():
    im = Image.new('RGB', (S, S), (20, 60, 45)); d = ImageDraw.Draw(im)
    cols = [((150, 30, 30), 'BAY COLA'), ((25, 50, 110), 'FOG CITY'), ((220, 120, 30), 'GOLDEN AIR'), ((230, 230, 225), 'PACIFIC BANK')]
    for i, (c, t) in enumerate(cols):
        d.rectangle((0, i * 128, S, i * 128 + 124), fill=c)
        d.text((256, i * 128 + 64), t, font=font(64), fill=(20, 30, 60) if i == 3 else (245, 240, 230), anchor='mm')
    return im

def leaves():
    im = Image.new('RGB', (S, S), (22, 34, 16)); d = ImageDraw.Draw(im)
    for i in range(2600):
        x, y = R.randrange(S), R.randrange(S); l = R.uniform(.5, 1.3) * (0.6 + 0.6 * i / 2600)
        c = (int(52 * l), int(78 * l), int(34 * l)); a = R.uniform(0, 6.28); L = R.uniform(8, 18)
        for ox in (-S, 0, S):
            for oy in (-S, 0, S):
                if -20 < x + ox < S + 20 and -20 < y + oy < S + 20:
                    d.line((x + ox, y + oy, x + ox + math.cos(a) * L, y + oy + math.sin(a) * L), fill=c, width=7)
    return im

def usflag():
    im = Image.new('RGB', (S, S)); d = ImageDraw.Draw(im)
    for i in range(13): d.rectangle((0, i * S / 13, S, (i + 1) * S / 13), fill=(160, 40, 50) if i % 2 == 0 else (230, 228, 222))
    d.rectangle((0, 0, 210, S * 7 / 13), fill=(40, 48, 90))
    for j in range(9):
        for i in range(6 if j % 2 == 0 else 5):
            x = 18 + i * 35 + (17 if j % 2 else 0); y = 16 + j * 30; d.ellipse((x - 6, y - 8, x + 6, y + 8), fill=(235, 235, 230))
    return im

def pennant():
    im = Image.new('RGB', (S, S), (24, 24, 26)); d = ImageDraw.Draw(im)
    d.rectangle((0, 0, S, 70), fill=(220, 95, 40)); d.rectangle((0, S - 70, S, S), fill=(220, 95, 40))
    d.text((256, 256), 'SF', font=font(260, serif=True), fill=(225, 100, 40), anchor='mm')
    return im

cells = [clock(False), clock(True), shade(hmap(frieze)), shade(hmap(panel)), scoreboard(), garage(), door(), shade(hmap(coffer, 3)),
         shade(hmap(rosette)), bronze_door(), ad(), leaves(), shade(hmap(swag)), shade(hmap(pediment)), usflag(), pennant()]
atlas = Image.new('RGB', (S * 4, S * 4))
for i, c in enumerate(cells): atlas.paste(c, ((i % 4) * S, (i // 4) * S))
atlas.save(sys.argv[1], quality=85)
