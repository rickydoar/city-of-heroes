"""Parametric anatomy for the two test creatures. Each builder fills a Sculpt and returns landmarks and a rig."""
import math
import numpy as np
from sculpt import *
R = RIG


def quad_rig(J):
    r = R.Rig(); r.add('root', None, (0, 0, 0), skip=True)
    r.add('hips', 'root', J['hip'], J['spine'], 1.6); r.add('spine', 'hips', J['spine'], J['chest'], 1.6); r.add('chest', 'spine', J['chest'], J['neck'], 1.6)
    r.add('neck', 'chest', J['neck'], J['head'], 1.2); r.add('head', 'neck', J['head'], J['nose'], 1.3); r.add('jaw', 'head', J['jaw'][0], J['jaw'][1], 0.8)
    r.sym(['thigh{}', 'shin{}', 'foot{}'], 'hips', J['rear'], [1.2, 1, 1]); r.sym(['arm{}', 'fore{}', 'hand{}'], 'chest', J['front'], [1.1, 1, 1])
    t = J['tail']; r.chain([f'tail{i}' for i in range(len(t) - 1)], 'hips', t)
    r.meta.update(rig='quad', hipY=float(J['rear'][0][1]), thick=0.2, ext={'fore': (0, 0.6), 'hand': (0.6, 1), 'shin': (0, 0.6), 'foot': (0.6, 1)})
    r.sock('chest', 'chest', lerp(J['chest'], J['neck'], .5)); r.sock('head', 'head', lerp(J['head'], J['nose'], .5)); r.sock('mouth', 'head', J['jaw'][1])
    r.sock('back', 'spine', lerp(J['spine'], J['chest'], .5) + [0, .2, 0]); r.sock('handL', 'handL', J['front'][2]); r.sock('handR', 'handR', mx(J['front'][2]))
    return r


def teeth(s, a, b, n, L, r, d, mat='tooth', curve=None, bend=(0, 0, 0), bone=None, prof=None):
    for i in range(n):
        t = i / max(n - 1, 1); p = lerp(a, b, t) if curve is None else curve(t)
        k = (prof(t) if prof else 1.0) * s.rng.uniform(0.85, 1.15)
        s.horn(p, V(d) + s.rng.normal(0, 0.06, 3), L * k, r * (0.6 + 0.4 * k), bend, mat, n=5, sides=6, bone=bone)


# ------------------------------------------------------------------ hound
def quad(s, tail, bulk=1.0, hunch=0.0, leg=1.0, headk=1.0, musc=1.0, paw=True, waist=1.0, width=1.0, heady=0.0, chestk=1.0, soft=1.0):
    """Heavy-shouldered quadruped body, about 2.3 m long. The head is left to the caller. Returns landmarks."""
    B = bulk; W = width; Y = leg
    hip = V(0, 0.86 * Y, -0.48); spine = V(0, 0.90 * Y + hunch * 0.3, -0.12); chest = V(0, 0.93 * Y + hunch, 0.22); neck = V(0, 0.95 * Y + hunch, 0.50)
    head = V(0, 0.90 * Y + hunch * 0.6 + heady, 0.80)
    H = headk; hd = unit((0, -0.22, 1)); hu = unit(np.cross(hd, (1, 0, 0)))
    hp = lambda x, y, z: head + V(x, 0, 0) * H + hu * y * H + hd * z * H
    rear = [V(0.15 * W, 0.80 * Y, -0.50), V(0.19 * W, 0.50 * Y, -0.30), V(0.17 * W, 0.24 * Y, -0.62), V(0.17 * W, 0.04, -0.50)]
    front = [V(0.19 * W, 0.84 * Y + hunch * 0.5, 0.36), V(0.23 * W, 0.52 * Y, 0.24), V(0.21 * W, 0.17 * Y, 0.36), V(0.21 * W, 0.04, 0.50)]
    tail = [V(*p) for p in tail]
    J = dict(hip=hip, spine=spine, chest=chest, neck=neck, head=head, rear=rear, front=front, tail=tail, hp=hp, hd=hd, hu=hu, H=H)

    s.k = 0.07
    # torso: one loft from rump through a tucked waist to a deep chest
    s.tube([hip + V(0, 0.03, -0.16), hip + V(0, 0.02, 0), lerp(hip, spine, .7) + V(0, 0.04, 0), lerp(spine, chest, .6) + V(0, -0.03, 0), chest + V(0, -0.08, 0.08), neck + V(0, -0.1, -0.06)],
           [0.11 * B, 0.15 * B, 0.125 * B * waist, 0.19 * B, 0.225 * B * chestk, 0.18 * B * chestk], n=16, sy=1.2, sz=0.88 * W, bones=['hips', 'hips', 'spine', 'spine', 'chest', 'chest'])
    s.bone = 'chest'
    s.ell(chest + V(0, 0.13, 0.08), (0.28, 0.14 * B, 0.15 * W * B), ax=(0, 0.1, 1))  # withers hump
    s.ell(neck + V(0, -0.2, -0.02), (0.14, 0.15 * B, 0.12 * B), ax=(0, 0, 1))  # brisket
    s.bone = 'neck'; s.cone(neck + V(0, -0.04, -0.05), hp(0, 0, -0.02), 0.18 * B, 0.115 * H, sy=1.15, sz=0.95)
    s.mus(chest + V(0, 0.2, 0.1), hp(0, 0.08, -0.05), 0.11 * B * musc, k=0.05)
    s.mus(neck + V(0, -0.2, 0.05), hp(0, -0.1, 0.0), 0.09 * B, k=0.05)
    # tail
    s.tube([hip + V(0, 0.04, -0.05)] + tail, [0.1 * B, 0.075 * B, 0.05 * B, 0.03, 0.012], n=14, bones=['hips'] + [f'tail{i}' for i in range(len(tail) - 1)], k=0.05)

    def side(g):
        X = lambda p: mx(p, g); O = lambda x, y, z: V(x * g, y, z)
        th, kn, an, to = [X(p) for p in rear]; sh, el, wr, pw = [X(p) for p in front]
        m = musc * B
        s.bone = 'chest'
        s.mus(chest + O(0.1 * W, 0.2, -0.05), sh + O(0.04, 0, 0.04), 0.12 * m, sy=0.7, up=(g, 0, 0), k=0.04 * soft)  # scapula
        s.mus(sh + O(0.02, -0.05, -0.05), spine + O(0.1, 0.08, -0.1), 0.1 * m, sy=0.6, up=(g, 0, 0), k=0.04 * soft)  # lat
        s.mus(chest + O(0.1, -0.28, 0.2), el + O(-0.02, 0.08, 0.05), 0.09 * m, k=0.04 * soft)  # pec
        s.bone = 'neck'; s.mus(hp(0.08 * g, -0.02, -0.06), sh + O(0, -0.05, 0.1), 0.07 * m, k=0.035 * soft)
        s.b('arm'); s.cone(sh, el, 0.12 * B, 0.08 * B, sz=0.85, up=(0, 0, 1), k=0.05 * soft)
        s.mus(sh + O(0.03, 0.05, -0.08), el + O(0.01, 0.02, -0.07), 0.1 * m, k=0.03 * soft)  # triceps
        s.mus(sh + O(0.02, 0, 0.07), el + O(0, 0.04, 0.05), 0.07 * m, k=0.03 * soft)
        s.ell(el + O(0, 0, -0.06), 0.05 * B, k=0.03 * soft)
        s.b('fore'); s.cone(el, wr, 0.075 * B, 0.048 * B, k=0.03 * soft)
        s.mus(el + O(0.02, 0.03, 0.03), lerp(el, wr, .75) + O(0.01, 0, 0.03), 0.07 * m, taper=0.7, k=0.025 * soft)
        s.mus(el + O(0, 0, -0.05), lerp(el, wr, .8) + O(0, 0, -0.03), 0.055 * m, taper=0.7, k=0.025 * soft)
        s.b('hand'); s.cone(wr, pw + O(0, 0.03, -0.04), 0.048 * B, 0.05 * B, k=0.025 * soft)
        s.bone = 'hips'; s.mus(hip + O(0.08, 0.1, 0.12), th + O(0.04, -0.05, -0.12), 0.12 * m, k=0.05 * soft)
        s.b('thigh'); s.cone(th, kn, 0.15 * B, 0.085 * B, sz=0.8, up=(0, 0, 1), k=0.05 * soft)
        s.mus(th + O(0.04, 0.05, 0.1), kn + O(0.02, 0.03, 0.05), 0.11 * m, k=0.03 * soft)
        s.mus(th + O(0.03, 0.02, -0.14), lerp(kn, an, .3) + O(0.01, 0, -0.06), 0.1 * m, k=0.035 * soft)
        s.b('shin'); s.cone(kn, an, 0.075 * B, 0.042 * B, k=0.03 * soft)
        s.mus(kn + O(0.01, 0, -0.06), lerp(kn, an, .7) + O(0, 0, -0.04), 0.065 * m, taper=0.7, k=0.025 * soft)
        s.cone(lerp(kn, an, .4) + O(0, 0, -0.07), an + O(0, 0.03, -0.04), 0.02, 0.025, k=0.02 * soft)
        s.b('foot'); s.cone(an, to + O(0, 0.03, -0.04), 0.042 * B, 0.045 * B, k=0.025 * soft)
        if paw:
            for bn, p, k in (('hand', pw, 1.15), ('foot', to, 1.0)):
                s.b(bn); k *= B; s.ell(p + O(0, 0.015, -0.02), (0.09 * k, 0.05 * k, 0.075 * k), ax=(0, 0, 1), k=0.03 * soft)
                for i in range(4):
                    o = (i - 1.5) / 1.5; a = p + O(o * 0.05 * k, 0.01, 0.0); b = p + O(o * 0.075 * k, -0.005, (0.11 - abs(o) * 0.03) * k)
                    s.cone(a, b, 0.03 * k, 0.026 * k, k=0.012 * soft)
                    s.horn(b + O(0, 0.005, 0.015), (o * 0.2 * g, -0.1, 1), 0.075 * k, 0.017 * k, (0, -0.45, 0), 'claw', n=6, sides=7, flat=0.7, up=(0, 1, 0))
    s.sym(side)

    return J


# ------------------------------------------------------------------ humanoid
def brute_rig(J, jaw=None):
    t = lambda k: tuple(float(x) for x in J[k])
    r = R.biped(R.Rig(), t('hip'), t('spine'), t('chest'), t('neck'), t('head'), t('top'), t('sh'), t('el'), t('wr'), t('hand'), t('hp'), t('kn'), t('an'), t('toe'), jaw=jaw)
    r.meta.update(thick=0.2); return r


def skull_head(s, c, H=1.0, pitch=0.2, snout=0.25, gape=0.35, wide=1.0, tall=1.0, fang=1.0, mat=None, flesh=None, eye=0.016, crest=1.0, hollow=1.0, saber=1.0, nteeth=8, dome=1.0):
    """Angular predatory skull with brow, cheek arches, hollow temples and a hinged jaw. `flesh` fills the jaw muscles."""
    c = V(c); hd = unit((0, -pitch, 1)); hu = unit(np.cross(hd, (1, 0, 0)))
    hp = lambda x, y, z: c + (V(x * wide, 0, 0) + hu * y * tall + hd * z) * H
    jd = unit(hd * math.cos(gape) - hu * math.sin(gape)); ju = unit(np.cross(jd, (1, 0, 0)))
    j0 = hp(0, -0.05, -0.02); jp = lambda x, y, z: j0 + (V(x * wide, 0, 0) + ju * y * tall + jd * z) * H
    M = mat or s.mat; F = flesh or s.mat; L = 0.12 + snout; k = 0.022 * H
    A = dict(mat=M, k=k)
    s.bone = 'head'
    s.ell(hp(0, 0.035, -0.01), (0.15 * H * dome, 0.105 * H * tall, 0.105 * H * wide), ax=hd - hu * 0.15, up=hu, mat=M, k=0.035 * H)
    # wedge-shaped muzzle with a flat palate
    s.cone(hp(0, 0.01, 0.06), hp(0, -0.03, L), 0.09 * H, 0.05 * H, sy=0.85 * tall, sz=0.95 * wide, up=hu, **A)
    s.cone(hp(0, 0.075, 0.08), hp(0, 0.005, L + 0.01), 0.045 * H, 0.028 * H, sz=0.8, up=hu, **A)
    if crest: s.tube([hp(0, 0.1, -0.15 * dome), hp(0, 0.135, -0.06), hp(0, 0.115, 0.06), hp(0, 0.025, L)], [0.012 * H, 0.026 * H * crest, 0.018 * H * crest, 0.01 * H], sz=0.6, up=hu, mat=M, k=0.02 * H)
    wz = lambda t: 0.075 - 0.04 * t ** 1.3
    for g in (1, -1):
        s.tube([hp(0.015 * g, 0.06, 0.16), hp(0.06 * g, 0.08, 0.145), hp(0.098 * g, 0.088, 0.08), hp(0.09 * g, 0.065, -0.02)], [0.016 * H, 0.024 * H, 0.027 * H, 0.018 * H], sy=0.75, sz=1.2, up=hu, mat=M, k=0.022 * H)  # brow
        s.tube([hp(0.06 * g, -0.015, 0.2), hp(0.112 * g, -0.005, 0.11), hp(0.122 * g, 0.0, 0.02), hp(0.09 * g, 0.0, -0.07)], [0.02 * H, 0.022 * H, 0.02 * H, 0.022 * H], sy=1.3, sz=0.8, up=hu, mat=M, k=0.018 * H)  # cheek arch
        s.tube([hp(g * 0.08, -0.05, 0.06), hp(g * wz(0.5), -0.058, 0.1 + (L - 0.1) * 0.5), hp(g * 0.03, -0.06, L + 0.01)], [0.03 * H, 0.024 * H, 0.022 * H], mat=M, k=0.015 * H)  # maxilla
        s.ell(hp(0.04 * g, -0.035, L - 0.03), (0.035 * H, 0.04 * H, 0.025 * H), ax=hd, up=hu, **A)  # canine root
        s.mus(hp(0.075 * g, 0.05, -0.05), jp(0.075 * g, -0.03, 0.07), 0.045 * H, mat=F, k=0.02 * H)  # masseter
        s.cone(jp(0.09 * g, -0.03, 0.0), jp(0.028 * g, -0.025, L), 0.036 * H, 0.02 * H, sy=1.35 * tall, sz=0.7, up=ju, mat=M, k=0.015 * H, bone='jaw')
        s.ell(jp(0.088 * g, -0.045, 0.04), (0.07 * H, 0.055 * H, 0.022 * H), ax=jd, up=ju, mat=M, k=0.015 * H, bone='jaw')
    s.cone(jp(0, -0.04, 0.03), jp(0, -0.035, L - 0.02), 0.055 * H, 0.025 * H, sy=0.5, sz=1.2 * wide, up=ju, mat=F, k=0.02 * H, bone='jaw')
    s.ell(jp(0, -0.03, L - 0.005), (0.03 * H, 0.024 * H, 0.036 * H * wide), ax=jd, up=ju, mat=M, k=0.012 * H, bone='jaw')
    s.sub('cone', hp(0, -0.105, 0.08), hp(0, -0.1, L + 0.08), 0.07 * H, 0.06 * H, sy=0.42 * tall, sz=1.3 * wide, up=hu, mat='gum', k=0.008)
    s.sub('cone', jp(0, 0.012, 0.09), jp(0, 0.012, L + 0.05), 0.06 * H, 0.035 * H, sy=0.4, sz=1.2 * wide, up=ju, mat='gum', k=0.008)
    s.sub('ell', hp(0, -0.1, 0.08), (0.08 * H, 0.055 * H, 0.065 * H * wide), ax=unit(hd + jd), up=hu, mat='gum', k=0.012)
    s.cone(jp(0, -0.012, 0.06), jp(0, -0.006, L - 0.06), 0.032 * H, 0.02 * H, sy=0.45, sz=1.2, up=ju, mat='gum', k=0.005, bone='jaw')
    eyes = []
    for g in (1, -1):
        e = hp(0.078 * g, 0.04, 0.125); eyes.append(e); ed = unit(V(0.75 * g, 0, 0) + hd * 0.65)
        s.sub('ell', e + ed * 0.015 * H, (0.04 * H, 0.026 * H, 0.04 * H), ax=ed, up=hu - hd * 0.45, mat='socket', k=0.008)
        if eye: s.ball(e - ed * 0.004 * H, eye * H, 'eye', ax=ed, bone='head')
        s.sub('cone', hp(0.016 * g, -0.005, L + 0.05), hp(0.014 * g, 0.015, L - 0.01), 0.014 * H, 0.008 * H, mat='socket', k=0.005)
        if hollow:
            s.sub('ell', hp(0.115 * g, 0.06, -0.03), (0.065 * H, 0.035 * H, 0.03 * H * hollow), ax=hd, up=hu, mat=F if flesh else None, k=0.015 * H)
            if snout > 0.12: s.sub('ell', hp(0.075 * g, 0.0, 0.12 + snout * 0.45), (snout * 0.28 * H, 0.018 * H, 0.022 * H * hollow), ax=hd - hu * 0.15, up=hu, mat=F if flesh else 'socket', k=0.01 * H)
        if fang:
            teeth(s, 0, 0, nteeth, 0.042 * H * fang, 0.011 * H, -hu + V(0.12 * g, 0, 0), curve=lambda t: hp(g * wz(t) * 0.92, -0.072, 0.11 + t * (L - 0.1)), bone='head', prof=lambda t: 0.65 + 0.6 * t, bend=-hd * 0.15)
            teeth(s, 0, 0, nteeth - 1, 0.036 * H * fang, 0.01 * H, ju + V(0.1 * g, 0, 0), curve=lambda t: jp(g * (0.068 - 0.04 * t), -0.005, 0.12 + t * (L - 0.13)), bone='jaw', prof=lambda t: 0.65 + 0.6 * t, bend=-jd * 0.15)
            if saber: s.horn(hp(0.04 * g, -0.065, L - 0.03), -hu + V(0.15 * g, 0, 0.1), 0.1 * H * saber, 0.018 * H, -hd * 0.3, 'tooth', n=8, sides=8, bone='head')
            s.horn(jp(0.03 * g, -0.01, L - 0.02), ju + V(0.35 * g, 0, 0.1), 0.065 * H * fang, 0.014 * H, -jd * 0.2, 'tooth', n=6, sides=8, bone='jaw')
    if fang:
        for i in range(4): s.horn(hp((i - 1.5) * 0.014, -0.07, L + 0.025), -hu, 0.03 * H, 0.008 * H, mat='tooth', n=4, sides=6, bone='head')
    return dict(hp=hp, jp=jp, hd=hd, hu=hu, jd=jd, ju=ju, eyes=eyes, jaw=(tuple(map(float, j0)), tuple(map(float, jp(0, -0.03, L)))), L=L, H=H, nose=hp(0, -0.02, L + 0.04))


# ------------------------------------------------------------------ rigs for other body plans
def sockets(r, chest, head, mouth, back, hand, hb='head', cb='hips', bb='hips', hands=('handL', 'handR')):
    """Fills the six sockets the game reads. `hand` is the left (+x) point."""
    r.sock('chest', cb, chest); r.sock('head', hb, head); r.sock('mouth', hb, mouth); r.sock('back', bb, back)
    r.sock('handL', hands[0], hand); r.sock('handR', hands[1], mx(hand)); return r


def crawler_rig(hip, head, mouth, legs, back=None, abdomen=None, arms=None, claws=None, thick=0.4, stride=1.0, **meta):
    """Many-legged body. legs: list of [hip, knee, ankle, tip] for the left side, front to back -> bones leg<i>L/R + a/b/c.
    abdomen: (root, tip). arms: [shoulder, elbow, wrist, tip] -> arm/fore/hand. claws: (hinge, tip) -> clawL/R under fore."""
    r = R.Rig(); r.add('root', None, (0, 0, 0), skip=True); hip, head, mouth = V(hip), V(head), V(mouth)
    r.add('hips', 'root', hip, head); r.add('head', 'hips', head, mouth)
    if abdomen is not None: r.add('abdomen', 'hips', *abdomen)
    r.meta.update(rig='crawler', hipY=float(hip[1]), thick=thick, stride=stride, legs=[], **meta)
    for g, sd in ((1, 'L'), (-1, 'R')):
        for i, l in enumerate(legs):
            n = f'leg{i}{sd}'; r.chain([n + 'a', n + 'b', n + 'c'], 'hips', [mx(p, g) for p in l]); r.meta['legs'].append(dict(n=n, i=i, sd=-g))
    if arms is not None:
        r.sym(['arm{}', 'fore{}', 'hand{}'], 'hips', [V(p) for p in arms])
        if claws is not None: r.sym(['claw{}'], 'fore{}', [V(p) for p in claws])
    hand = V(arms[2]) if arms is not None else V(legs[0][2])
    return sockets(r, hip, lerp(head, mouth, .5), mouth, V(back) if back is not None else hip + [0, thick, 0], hand, hands=('handL', 'handR') if arms is not None else ('leg0Lb', 'leg0Rb'))


def tentacle_rig(hip, head, mouth, back=None, thick=0.5, stride=1.2, tentAmp=0.45, **meta):
    """Core for a tentacled body. Add arms with tendril(s, extra, 'tentA', 'hips', ...) and add_extra()."""
    r = R.Rig(); r.add('root', None, (0, 0, 0), skip=True); hip, head, mouth = V(hip), V(head), V(mouth)
    r.add('hips', 'root', hip, head); r.add('head', 'hips', head, mouth)
    r.meta.update(rig='crawler', hipY=float(hip[1]), thick=thick, stride=stride, tentAmp=tentAmp, **meta)
    return sockets(r, hip, head, mouth, V(back) if back is not None else head + [0, 0.3, 0], hip + [thick, 0, thick], hands=('hips', 'hips'))


def add_wings(r, pts, parent='chest', **meta):
    """pts: [shoulder, elbow, wrist, tip] of the left wing, spread along +x. Bones wingL, wforeL, whandL."""
    r.sym(['wing{}', 'wfore{}', 'whand{}'], parent, [V(p) for p in pts]); r.meta.update(meta); return r


def flyer_rig(J, wings, flap=0.6, flapRate=5.0, **meta):
    """J needs hip, spine, chest, neck, head, nose, jaw, rear, tail. The body hangs above y=0."""
    r = R.Rig(); r.add('root', None, (0, 0, 0), skip=True)
    r.chain(['hips', 'spine', 'chest', 'neck', 'head'], 'root', [V(J[k]) for k in ('hip', 'spine', 'chest', 'neck', 'head', 'nose')])
    r.add('jaw', 'head', *J['jaw']); r.sym(['thigh{}', 'shin{}', 'foot{}'], 'hips', [V(p) for p in J['rear']])
    t = J.get('tail') or []
    if len(t) > 1: r.chain([f'tail{i}' for i in range(len(t) - 1)], 'hips', t)
    r.meta.update(rig='flyer', hipY=float(J['hip'][1]), thick=0.2, stride=2.0, flap=flap, flapRate=flapRate, **meta)
    add_wings(r, wings)
    return sockets(r, J['chest'], lerp(J['head'], J['nose'], .5), J['jaw'][1], V(J['spine']) + [0, 0.15, 0], J['rear'][2], cb='chest', bb='spine', hands=('footL', 'footR'))


def thero_rig(J, thick=0.3, **meta):
    """Upright-tailed biped (rex). Same landmarks as quad_rig; `front` holds the small arms."""
    r = quad_rig(J); r.meta.update(rig='biped', thero=True, thick=thick, **meta); return r


def body_rig(J, thick=0.25, **meta):
    """Quadruped rig for a custom body. J: hip, spine, chest, neck, head, nose, jaw=(hinge, tip), rear, front (4 points each), tail (may be [])."""
    r = quad_rig(dict(J, tail=J.get('tail') or [])); r.meta.update(thick=thick, **meta); return r


def rebind(s, mark, mapping):
    """Renames bones used since `mark` (from s.mark()), e.g. to give a second skull its own head2/jaw2 bones."""
    q0, p0 = mark
    for q in s.Q[q0:]:
        b = s.bones[int(q[4])]
        if b in mapping: q[4] = s.bid(mapping[b])
    for p in s.parts[p0:]:
        if p['bone'] in mapping: p['bone'] = mapping[p['bone']]
