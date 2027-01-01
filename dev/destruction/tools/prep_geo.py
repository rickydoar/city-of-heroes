"""Cut a small patch of real footprints for the standalone harness. Usage: prep_geo.py <geodata dir> <out.json>"""
import gzip, json, sys, math
G, out = sys.argv[1:3]
d = json.load(gzip.open(G + '/core/buildings.json.gz'))
s = json.load(open(G + '/core/streets.json'))
CX, CZ, R = 560, -1010, 230
def cen(r): return sum(r[0::2]) / (len(r) / 2), sum(r[1::2]) / (len(r) / 2)
def rel(r): return [round(v - (CX if i % 2 == 0 else CZ), 1) for i, v in enumerate(r)]
def area(r):
    p = list(zip(r[0::2], r[1::2])); return abs(sum(p[i-1][0]*p[i][1]-p[i][0]*p[i-1][1] for i in range(len(p)))) / 2
B = []
for r in d['rows']:
    x, z = cen(r[12])
    if math.hypot(x - CX, z - CZ) < R and area(r[12]) > 40 and r[0] > 4:
        B.append({'h': r[0], 'y': r[4], 's': r[10], 'r': rel(r[12])})
K = [rel(b['ring']) for b in s['blocks'] if math.hypot(cen(b['ring'])[0] - CX, cen(b['ring'])[1] - CZ) < R + 150]
g = s['roadGraph']; N = g['nodes']; L = []
for l in g['links']:
    pts = [N[l[0]*2], N[l[0]*2+1]] + l[6] + [N[l[1]*2], N[l[1]*2+1]]
    x, z = cen(pts)
    if math.hypot(x - CX, z - CZ) < R + 100 and l[3] > 8: L.append({'w': l[3], 'p': rel(pts)})
json.dump({'origin': [CX, CZ], 'buildings': B, 'blocks': K, 'roads': L}, open(out, 'w'), separators=(',', ':'))
print(len(B), len(K), len(L))
