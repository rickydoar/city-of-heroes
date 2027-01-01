"""Extracts glyph outlines for the extruded Ferry Building roof lettering (needs fontTools).
Usage: python3 bake_glyphs.py <bold sans font.ttf>"""
import json, os, sys
from fontTools.ttLib import TTFont
from fontTools.pens.basePen import BasePen

class Flat(BasePen):
    def __init__(self, gs): super().__init__(gs); self.rings = []
    def _moveTo(self, p): self.rings.append([p])
    def _lineTo(self, p): self.rings[-1].append(p)
    def _qCurveToOne(self, a, b):
        p = self._getCurrentPoint()
        for i in (1, 2, 3, 4):
            t = i / 4; u = 1 - t
            self.rings[-1].append((u * u * p[0] + 2 * u * t * a[0] + t * t * b[0], u * u * p[1] + 2 * u * t * a[1] + t * t * b[1]))
    def _curveToOne(self, a, b, c):
        p = self._getCurrentPoint()
        for i in range(1, 6):
            t = i / 5; u = 1 - t
            self.rings[-1].append(tuple(u**3 * p[k] + 3 * u * u * t * a[k] + 3 * u * t * t * b[k] + t**3 * c[k] for k in (0, 1)))
    def _closePath(self): pass

f = TTFont(sys.argv[1]); gs = f.getGlyphSet(); cmap = f.getBestCmap(); cap = f['OS/2'].sCapHeight or 1400
area = lambda r: sum(r[i][0] * r[(i + 1) % len(r)][1] - r[(i + 1) % len(r)][0] * r[i][1] for i in range(len(r))) / 2
out = {}
for ch in sorted(set('PORTOFSANFRANCISCO')):
    g = gs[cmap[ord(ch)]]; pen = Flat(gs); g.draw(pen)
    rings = [[(round(x / cap * 0.82, 3), round(y / cap, 3)) for x, y in (r[:-1] if r[0] == r[-1] else r)] for r in pen.rings]
    sgn = 1 if area(max(rings, key=lambda r: abs(area(r)))) > 0 else -1
    out[ch] = {'w': round(g.width / cap * 0.82, 3), 'o': [r for r in rings if area(r) * sgn > 0], 'h': [r for r in rings if area(r) * sgn < 0]}
json.dump(out, open(os.path.join(os.path.dirname(__file__), '../../../src/landmarks/glyphs.json'), 'w'), separators=(',', ':'))
