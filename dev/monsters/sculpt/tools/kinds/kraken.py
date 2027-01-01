"""Tide Horror: Carapace."""
from kinds._late import *
from styles import carapace as S

STYLE = 'carapace'
BUDGET = 'medium'
VOXEL = 0.008
FIT = 0.82
META = dict(stride=1.5, smooth=24)
LOOK = dict(wet=0.8, wetPatch=0.3, grime=0.05, sss=0x40c0c0, sssAmt=0.5)
GLOW = 0x50f0c0
SHELL_C = V(0, 1.4, -0.15)


def shade(sf):
    m = sf.is_('coil'); M0 = sf.M; sf.M = np.where(m > 0, sf.mats.index('plate'), M0)
    r = S.shade(sf, 'kraken'); sf.M = M0
    # flame stripes across the mantle
    q = sf.P - SHELL_C; n = sf.nz(6, 3)
    st = ss(0.3, 0.7, np.sin((q[:, 1] - q[:, 2]) * 22 + np.abs(q[:, 0]) * 16 + n * 5))
    r['alb'] = mix(r['alb'], r['alb'] * 0.7 + C(0x9a90a0) * 0.25, m * st * 0.7)
    # pale undersides and glowing freckles on the arms
    t = sf.on('tent') * sf.is_('skin')
    r['alb'] = mix(r['alb'], r['alb'] * 1.6 + C(0x302838), t * ss(0.0, -0.7, sf.up) * 0.7)
    fr = ss(0.22, 0.12, sf.nz(22, 1, 2)) * ss(0.6, 0.7, sf.nz(22, 1, 4)) * t * ss(-0.2, 0.4, sf.up)
    return recolor(r, fr, alb=GLOW, emi=C(GLOW) * 0.5)


PARTS = dict(horn=grad_part(0x10143a, 0x1c3c70, 0x90b0b0, 0.3, 'chitin', amt=0.5, bump=0.6, metal=0.2),
             claw=grad_part(0x141c40, 0x101828, 0xa0c0c0, 0.28, 'chitin', amt=0.4, metal=0.2),
             eye=lambda u, v: dict(alb=C(0x103028), rough=0.08, emi=sc(GLOW, (0.1 + 0.9 * ss(0.55, 0.95, v)) * (1 - 0.9 * ss(0.12, 0.05, np.abs(np.sin(u * 6.283)) * (v > 0.7) + (v <= 0.7))))),
             sac=lambda u, v: dict(alb=C(0x206050), rough=0.15, emi=sc(GLOW, 0.25 + 0.6 * np.sin(v * 3.14) * pnoise(u, v, 3, 2) * 1.5)),
             sucker=lambda u, v: dict(alb=ramp3(0x40304a, 0x9a8098, 0x30203a, v), rough=0.3, emi=sc(GLOW, ss(0.8, 1, v) * 0.4)))


def arm(s, ex, name, pts, r0, segs=5, plates=True):
    P, T = along(pts, 25); names = [f'{name}{i}' for i in range(segs)]
    rad = r0 * (1 - np.linspace(0, 1, 25)) ** 0.9 + 0.016
    s.tube(P, rad, n=25, bones=names, k=0.04)
    ex.append((names, 'hips', [P[i * 24 // segs] for i in range(segs + 1)]))
    _, u, _ = frame(T[0], (0, 1, 0))
    for i in range(2, 23):
        d = T[i]; u = unit(u - d * (u @ d)); v = np.cross(d, u); bn = names[min(segs - 1, i * segs // 24)]; r = rad[i]
        if plates and i % 3 == 0 and i < 20:
            s.cone(P[i] + u * r * 0.7, P[i + 2] + u * r * 0.85, r * 0.75, r * 0.6, sy=0.45, sz=1.2, up=u, bone=bn, mat='plate', k=0.008)
            spike(s, P[i + 1] + u * r, u + d * 0.8, r * 1.8 + 0.03, r * 0.35 + 0.008, d * 0.4, n=5, sides=6, bone=bn)
        if i % 2 == 0 and i < 19:
            for q in ((1 if i % 4 else -1),):
                o = unit(-u + v * q * 0.6)
                s.ball(P[i] + o * r * 0.95, r * 0.32 + 0.006, 'sucker', ax=o, sc=(0.5, 1, 1), n=5, bone=bn)
    spike(s, P[23], T[23], 0.14, 0.025, u * 0.5, 'claw', bone=names[-1])


def build(h):
    s = grid(h, 1.5, 2.6, -1.6, 1.6, seed=5); ex = []
    s.opt.update(shell=(0x181848, 0x143c78, 0x0e6a78), edge=0x70a0c8, membrane=(0x16121e, 0x3a3044, 0x6e6078), glow=GLOW)
    hip = V(0, 0.75, 0); hc = V(0, 1.02, 0.3)
    s.ell(hip, (0.42, 0.3, 0.42), k=0.1, bone='hips')
    s.ell(hc, (0.36, 0.3, 0.34), ax=(0, 0, 1), k=0.1, bone='head')
    s.cone(hip, hc, 0.3, 0.28, k=0.1, bone='head')
    # swept, armored mantle
    mp = [hc + V(0, 0.1, -0.15), SHELL_C, SHELL_C + V(0, 0.4, -0.3), SHELL_C + V(0, 0.62, -0.62), SHELL_C + V(0, 0.62, -0.95)]
    mr = [0.3, 0.4, 0.33, 0.2, 0.05]
    P, T = along(mp, 12); R_ = np.interp(np.linspace(0, 4, 12), range(5), mr)
    s.tube(P, R_, n=12, sz=0.9, mat='coil', k=0.06, bone='head')
    for i in range(1, 11):
        d = T[i]; out = unit(np.cross(d, (1, 0, 0))); r = R_[i]
        if out[1] + out[2] < 0: out = -out
        s.cone(P[i] - d * 0.06, P[i] + d * 0.08, r * 1.12, r * 0.98, sz=0.95, up=out, mat='coil', k=0.006, bone='head')
        spike(s, P[i] + out * r, out + d * 0.7, 0.2 + r * 0.7, 0.03 + r * 0.16, d * 0.4, flat=0.4, bone='head')
        if i % 2 == 0:
            for g, _ in SIDES: spike(s, P[i] + out * r * 0.4 + V(g * r * 0.85, 0, 0), out * 0.4 + V(g, 0, 0) + d * 0.8, 0.12 + r * 0.5, 0.025 + r * 0.1, d * 0.3, n=6, sides=6, bone='head')
    spike(s, P[11], T[11], 0.3, 0.06, (0, -0.6, 0), bone='head')
    # coiled side shells
    for g, _ in SIDES:
        cc = SHELL_C + V(0.3 * g, -0.08, 0.02)
        for i in range(16):
            u = i / 15; a = u * 2 * math.pi * 1.6; R = 0.04 + 0.2 * u
            q = lambda a, R: cc + V(-g * R * 0.3, math.sin(a) * R, math.cos(a) * R)
            s.cone(q(a, R), q(a + 0.7, R + 0.013), 0.03 + 0.07 * u, 0.035 + 0.07 * u, mat='plate', k=0.015, bone='head')
        s.ball(cc + V(0.06 * g, 0, 0), 0.06, 'sac', ax=(g, 0, 0), sc=(0.6, 1, 1), bone='head')
        for i in range(4):
            j = 3 + i * 2; out = unit(np.cross(T[j], (1, 0, 0)))
            if out[1] + out[2] < 0: out = -out
            s.ball(P[j] - out * R_[j] * 0.35 + V(g * R_[j] * 0.92, 0, 0), 0.045 - 0.006 * i, 'sac', n=6, bone='head')
    # hood over the face
    s.cone(hc + V(0, 0.22, -0.05), hc + V(0, 0.14, 0.38), 0.24, 0.06, sy=0.4, sz=1.3, mat='plate', k=0.03, bone='head')
    s.tube([hc + V(0, 0.32, -0.05), hc + V(0, 0.27, 0.2), hc + V(0, 0.17, 0.4)], [0.05, 0.04, 0.015], sz=0.6, mat='plate', k=0.02, bone='head')
    spike(s, hc + V(0, 0.16, 0.36), (0, 0.3, 1), 0.25, 0.06, (0, -0.5, 0), bone='head')
    # maw and beak
    mc = hc + V(0, -0.15, 0.3)
    s.sub('ell', mc + V(0, 0, 0.05), (0.16, 0.13, 0.16), mat='gum', k=0.02)
    for i in range(14):
        a = i / 14 * 6.283; d = V(math.cos(a), math.sin(a) * 0.85, 0)
        s.horn(mc + d * 0.15, -d + V(0, 0, 0.5), 0.09, 0.018, (0, 0, 0.3), 'tooth', n=4, sides=6, bone='head')
    s.sweep(spline([mc + V(0, 0.08, -0.05), mc + V(0, 0.06, 0.1), mc + V(0, -0.04, 0.17)], 8), [0.07, 0.05, 0.004], 'claw', sides=8, bone='head')
    s.sweep(spline([mc + V(0, -0.08, -0.05), mc + V(0, -0.07, 0.08), mc + V(0, -0.01, 0.13)], 8), [0.06, 0.04, 0.004], 'claw', sides=8, bone='head')
    for g, _ in SIDES:
        e = hc + V(0.3 * g, 0.02, 0.14); ed = unit((g, 0.1, 0.7))
        s.ell(e - ed * 0.05, 0.13, k=0.05, bone='head')
        s.sub('ell', e + ed * 0.06, (0.08, 0.07, 0.1), ax=ed, mat='socket', k=0.01)
        s.ball(e + ed * 0.01, 0.075, 'eye', ax=ed, sc=(1, 0.8, 1.2), n=12, bone='head')
        s.cone(e + V(-0.05 * g, 0.1, 0.12), e + V(0.05 * g, 0.12, -0.15), 0.04, 0.07, sy=0.5, sz=1.4, mat='plate', k=0.02, bone='head')
        S.eyes(s, hc + V(0.14 * g, 0.03, 0.33), (g * 0.5, 0.1, 1), 0.028, 2, 0.06)
    # eight arms: six planted, the front pair raised
    for i in range(8):
        a = (i + 0.5) / 8 * 2 * math.pi; d = V(math.sin(a), 0, math.cos(a)); t = V(d[2], 0, -d[0]) * (1 if d[0] > 0 else -1)
        r0 = hip + d * 0.2 - [0, 0.05, 0]; name = 'tent' + 'ABCDEFGH'[i]
        if i in (0, 7):
            pts = [r0, hip + d * 0.6 - [0, 0.3, 0], hip + d * 0.95 + t * 0.15 + [0, -0.15, 0], hip + d * 1.05 + t * 0.3 + [0, 0.35, 0], hip + d * 0.95 + t * 0.2 + [0, 0.75, 0], hip + d * 1.15 + t * 0.05 + [0, 0.9, 0]]
            arm(s, ex, name, pts, 0.15)
        else:
            w = 0.12 * (1 if i % 2 else -1)
            pts = [r0, hip + d * 0.55 + [0, 0.0, 0], (hip + d * 0.85 + t * w) * [1, 0, 1] + [0, 0.4, 0], (d * 1.05 - t * w) + [0, 0.1, 0], (d * 1.22 + t * 0.15) + [0, 0.06, 0], (d * 1.25 + t * 0.4) + [0, 0.16, 0]]
            arm(s, ex, name, pts, 0.16)
    # feelers around the maw
    for i in range(8):
        a = math.pi * (1.05 + 0.9 * i / 7) ; d = V(math.cos(a), math.sin(a), 0); p = mc + d * 0.2 - [0, 0, 0.03]
        s.sweep(spline([p, p + d * 0.08 + [0, -0.05, 0.12], p + d * 0.1 + jit(s, 0.04) + [0, -0.25, 0.18]], 8), [0.025, 0.018, 0.004], 'claw', sides=6, bone='head')
    r = tentacle_rig(hip, hc, mc + V(0, 0, 0.15), back=SHELL_C + V(0, 0.6, -0.3), thick=0.5, tentAmp=0.6)
    r.sock('handL', 'hips', hip + V(0.5, 0.3, 0.8)); r.sock('handR', 'hips', hip + V(-0.5, 0.3, 0.8))
    ground(s); trim(s, 14000)
    return s, add_extra(r, ex)
