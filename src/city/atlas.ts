import * as THREE from 'three';
import { Rng } from './util';

export type Rect = [number, number, number, number]; // u0 v0 u1 v1
const S = 2048;
export const ATLAS: Record<string, Rect> = {};
let tex: THREE.CanvasTexture | null = null;
let noise: THREE.DataTexture | null = null;

type G = CanvasRenderingContext2D;

function text(g: G, s: string, x: number, y: number, size: number, col: string, weight = 'bold', maxW?: number, font = 'Arial, Helvetica, sans-serif') {
  g.font = `${weight} ${size}px ${font}`;
  g.fillStyle = col; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(s, x, y, maxW);
}
function rr(g: G, x: number, y: number, w: number, h: number, r: number, col: string) {
  g.fillStyle = col; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill();
}
function grime(g: G, w: number, h: number, rng: Rng, a = 0.08) {
  for (let i = 0; i < 160; i++) {
    g.fillStyle = rng.chance(0.5) ? `rgba(0,0,0,${a * rng.next()})` : `rgba(255,255,255,${a * rng.next()})`;
    g.fillRect(rng.range(0, w), rng.range(0, h), rng.range(2, 30), rng.range(1, 12));
  }
}

export const STREETS = ['Market', 'Embarcadero', 'Mission', 'Howard', 'Folsom', 'California', 'Pine', 'Bush', 'Sutter', 'Post', 'Geary', 'Montgomery', 'Kearny', 'Grant', 'Powell', 'Columbus'];
export const ROUTES = ['38 GEARY', '14 MISSION', '30 STOCKTON', '1 CALIFORNIA', '5 FULTON', '49 VAN NESS'];

export function getAtlas(): THREE.Texture {
  if (tex) return tex;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const rng = new Rng(77);
  let x = 0, y = 0, rowH = 0;
  const cell = (name: string, w: number, h: number, fn: (w: number, h: number) => void, pad = 4) => {
    if (x + w + pad > S) { x = 0; y += rowH + pad; rowH = 0; }
    g.save(); g.translate(x, y); g.beginPath(); g.rect(0, 0, w, h); g.clip();
    fn(w, h); g.restore();
    ATLAS[name] = [(x + 1.5) / S, 1 - (y + h - 1.5) / S, (x + w - 1.5) / S, 1 - (y + 1.5) / S];
    x += w + pad; rowH = Math.max(rowH, h);
  };
  cell('white', 32, 32, (w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); });
  ATLAS.white = [16 / S, 1 - 16 / S, 16 / S, 1 - 16 / S];

  // foliage clumps
  const leaves = (name: string, base: [number, number, number], n: number, len: number) => cell(name, 384, 384, (w, h) => {
    g.strokeStyle = '#4a3b2a'; g.lineCap = 'round';
    const tips: [number, number][] = [];
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + rng.sym(0.3), l = w * rng.range(0.22, 0.36);
      const tx = w / 2 + Math.cos(a) * l, ty = h / 2 + Math.sin(a) * l;
      g.lineWidth = 4; g.beginPath(); g.moveTo(w / 2, h / 2); g.quadraticCurveTo(w / 2 + Math.cos(a + 0.4) * l * 0.5, h / 2 + Math.sin(a + 0.4) * l * 0.5, tx, ty); g.stroke();
      tips.push([tx, ty]);
    }
    for (let i = 0; i < n; i++) {
      const t = tips[i % tips.length], f = rng.range(0.2, 1.1);
      const px = w / 2 + (t[0] - w / 2) * f + rng.sym(46), py = h / 2 + (t[1] - h / 2) * f + rng.sym(46);
      if (Math.hypot(px - w / 2, py - h / 2) > w * 0.46) continue;
      const k = 0.55 + 0.6 * (i / n) + rng.sym(0.15);
      g.fillStyle = `rgb(${base[0] * k + rng.sym(12)},${base[1] * k + rng.sym(12)},${base[2] * k})`;
      g.beginPath(); g.ellipse(px, py, len * rng.range(0.7, 1.3), len * 0.5, rng.range(0, 6.3), 0, 6.3); g.fill();
    }
  });
  leaves('leaf0', [92, 118, 52], 1500, 11);
  leaves('leaf1', [70, 100, 50], 1800, 8);
  leaves('leaf2', [120, 124, 56], 1300, 13);
  cell('palm', 512, 192, (w, h) => {
    for (let i = 0; i < 70; i++) {
      const t = i / 70, px = 10 + t * (w - 30), l = (Math.sin(Math.min(1, t * 1.15 + 0.08) * Math.PI) * 0.9 + 0.1) * h * 0.46;
      for (const s of [-1, 1]) {
        const k = rng.range(0.75, 1.15);
        g.strokeStyle = `rgb(${96 * k},${112 * k},${50 * k})`; g.lineWidth = 6;
        g.beginPath(); g.moveTo(px, h / 2); g.quadraticCurveTo(px + 18, h / 2 + s * l * 0.6, px + 34, h / 2 + s * l); g.stroke();
      }
    }
    g.strokeStyle = '#8a8448'; g.lineWidth = 7; g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w - 20, h / 2); g.stroke();
  });

  // surfaces
  cell('bark', 128, 256, (w, h) => {
    g.fillStyle = '#6b5a48'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 300; i++) { g.fillStyle = rng.chance(0.5) ? 'rgba(30,22,15,.35)' : 'rgba(170,150,120,.25)'; g.fillRect(rng.range(0, w), rng.range(0, h), rng.range(2, 7), rng.range(10, 50)); }
  });
  cell('palmbark', 128, 256, (w, h) => {
    g.fillStyle = '#7a6a55'; g.fillRect(0, 0, w, h);
    for (let j = 0; j < 32; j++) for (let i = 0; i < 9; i++) {
      g.fillStyle = `rgba(40,30,20,${rng.range(0.3, 0.6)})`;
      g.beginPath(); g.ellipse(i * 16 + (j % 2) * 8, j * 8, 8, 3, 0, 0, 3.2); g.fill();
    }
  });
  cell('crate', 192, 192, (w, h) => {
    g.fillStyle = '#9a7448'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 6; i++) { g.fillStyle = `rgba(${rng.chance(0.5) ? '60,35,15' : '220,180,120'},${rng.range(0.05, 0.25)})`; g.fillRect(0, i * 32, w, 32); g.fillStyle = 'rgba(40,25,10,.7)'; g.fillRect(0, i * 32, w, 2); }
    for (let i = 0; i < 120; i++) { g.fillStyle = 'rgba(60,35,15,.18)'; g.fillRect(rng.range(0, w), rng.range(0, h), rng.range(20, 80), 1.5); }
    g.strokeStyle = '#7d5a34'; g.lineWidth = 22; g.strokeRect(11, 11, w - 22, h - 22);
    g.beginPath(); g.moveTo(20, 20); g.lineTo(w - 20, h - 20); g.stroke();
    g.strokeStyle = 'rgba(40,25,10,.6)'; g.lineWidth = 2; g.strokeRect(22, 22, w - 44, h - 44);
    g.fillStyle = '#333'; for (const [a, b] of [[11, 11], [w - 11, 11], [11, h - 11], [w - 11, h - 11]]) g.fillRect(a - 2, b - 2, 4, 4);
  });
  cell('cardboard', 192, 192, (w, h) => {
    g.fillStyle = '#a98458'; g.fillRect(0, 0, w, h); grime(g, w, h, rng, 0.12);
    g.fillStyle = 'rgba(200,170,120,.8)'; g.fillRect(w / 2 - 14, 0, 28, 50);
    g.fillStyle = '#e8e4da'; g.fillRect(20, 110, 70, 50);
    g.fillStyle = '#222'; for (let i = 0; i < 20; i++) g.fillRect(26 + i * 3, 135, rng.range(1, 2.5), 18);
    text(g, '↑↑', 150, 130, 40, '#3a2a1a');
  });
  cell('wood', 192, 64, (w, h) => {
    g.fillStyle = '#8a5c38'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) { g.fillStyle = rng.chance(0.5) ? 'rgba(50,28,12,.25)' : 'rgba(200,150,100,.2)'; g.fillRect(rng.range(-20, w), rng.range(0, h), rng.range(30, 120), 1.5); }
  });
  cell('concrete', 192, 192, (w, h) => {
    g.fillStyle = '#9c978e'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) { g.fillStyle = rng.chance(0.5) ? 'rgba(0,0,0,.08)' : 'rgba(255,255,255,.1)'; const s = rng.range(1, 8); g.fillRect(rng.range(0, w), rng.range(0, h), s, s); }
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0.6, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(40,35,30,.4)'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  cell('asphalt', 192, 192, (w, h) => {
    g.fillStyle = '#3c3c3e'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2000; i++) { const v = rng.range(30, 110); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(rng.range(0, w), rng.range(0, h), 2, 2); }
    g.fillStyle = 'rgba(220,170,40,.85)'; g.fillRect(0, 84, w, 10); g.fillRect(0, 102, w, 10);
  });
  cell('grille', 128, 64, (w, h) => {
    g.fillStyle = '#0c0c0d'; g.fillRect(0, 0, w, h); g.fillStyle = '#55585c';
    for (let i = 4; i < h; i += 10) g.fillRect(0, i, w, 3);
    for (let i = 4; i < w; i += 12) g.fillRect(i, 0, 2, h);
  });
  cell('plate', 128, 64, (w, h) => {
    rr(g, 0, 0, w, h, 6, '#ecebe4'); text(g, 'California', w / 2, 12, 15, '#b3202a', 'italic bold', 110, 'Georgia, serif');
    text(g, '8GMA417', w / 2, 40, 30, '#1d2a6b', 'bold', 116);
  });
  cell('slats', 128, 128, (w, h) => {
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < w; i += 16) { g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(i, 0, 5, h); g.fillStyle = 'rgba(0,0,0,.15)'; g.fillRect(i + 5, 0, 3, h); }
  });
  cell('corrugate', 256, 128, (w, h) => {
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < w; i += 16) { g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(i, 0, 6, h); }
    for (let i = 0; i < 60; i++) { g.fillStyle = 'rgba(90,40,10,.18)'; g.fillRect(rng.range(0, w), rng.range(0, h), rng.range(2, 10), rng.range(10, 60)); }
  });
  cell('hazard', 128, 64, (w, h) => {
    g.fillStyle = '#eee'; g.fillRect(0, 0, w, h); g.fillStyle = '#e0601a';
    for (let i = -64; i < w; i += 40) { g.beginPath(); g.moveTo(i, h); g.lineTo(i + 20, h); g.lineTo(i + 60, 0); g.lineTo(i + 40, 0); g.fill(); }
  });
  cell('checker', 256, 32, () => { g.fillStyle = '#eee'; g.fillRect(0, 0, 256, 32); g.fillStyle = '#111'; for (let i = 0; i < 16; i++) g.fillRect(i * 16, (i % 2) * 16, 16, 16); });

  // signs
  cell('stop', 160, 160, (w, h) => {
    const oct = (r: number, col: string) => { g.fillStyle = col; g.beginPath(); for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + (i * Math.PI) / 4; g.lineTo(w / 2 + Math.cos(a) * r, h / 2 + Math.sin(a) * r); } g.fill(); };
    oct(80, '#f2f2f2'); oct(74, '#b3121b'); text(g, 'STOP', w / 2, h / 2 + 3, 54, '#fff', 'bold', 120);
  });
  cell('nopark', 96, 144, (w, h) => {
    rr(g, 0, 0, w, h, 8, '#f0f0ec'); g.strokeStyle = '#c0181f'; g.lineWidth = 4; g.strokeRect(6, 6, w - 12, h - 12);
    text(g, 'NO', w / 2, 32, 30, '#c0181f'); text(g, 'STOPPING', w / 2, 64, 18, '#c0181f', 'bold', 80); text(g, 'ANY TIME', w / 2, 88, 16, '#c0181f', 'bold', 80); text(g, '←→', w / 2, 118, 26, '#c0181f');
  });
  cell('speed', 96, 128, (w, h) => {
    rr(g, 0, 0, w, h, 8, '#f0f0ec'); g.strokeStyle = '#111'; g.lineWidth = 4; g.strokeRect(6, 6, w - 12, h - 12);
    text(g, 'SPEED', w / 2, 24, 20, '#111'); text(g, 'LIMIT', w / 2, 46, 20, '#111'); text(g, '25', w / 2, 88, 52, '#111');
  });
  cell('crossing', 128, 128, (w, h) => {
    const d = (r: number, col: string) => { g.fillStyle = col; g.beginPath(); g.moveTo(64, 64 - r); g.lineTo(64 + r, 64); g.lineTo(64, 64 + r); g.lineTo(64 - r, 64); g.fill(); };
    d(64, '#111'); d(59, '#e8c21a');
    g.fillStyle = '#111'; g.strokeStyle = '#111'; g.lineWidth = 8; g.lineCap = 'round';
    g.beginPath(); g.arc(66, 38, 7, 0, 7); g.fill();
    g.beginPath(); g.moveTo(64, 50); g.lineTo(62, 70); g.lineTo(52, 92); g.moveTo(62, 70); g.lineTo(76, 92); g.moveTo(50, 64); g.lineTo(64, 54); g.lineTo(78, 64); g.stroke();
  });
  cell('busstop', 96, 160, (w, h) => {
    rr(g, 0, 0, w, h, 6, '#f2f2f2'); g.fillStyle = '#c8102e'; g.fillRect(0, 0, w, 60);
    text(g, 'MUNI', w / 2, 32, 28, '#fff', 'italic 900', 84); text(g, '38', w / 2, 92, 40, '#222'); text(g, 'BUS STOP', w / 2, 136, 16, '#222', 'bold', 84);
  });
  cell('meter', 64, 96, (w, h) => { g.fillStyle = '#2a2d30'; g.fillRect(0, 0, w, h); g.fillStyle = '#8fa58a'; g.fillRect(12, 12, 40, 22); text(g, '1:24', 32, 24, 16, '#111'); g.fillStyle = '#999'; for (let i = 0; i < 6; i++) g.fillRect(14 + (i % 3) * 13, 46 + Math.floor(i / 3) * 14, 9, 9); });
  cell('aframe', 128, 192, (w, h) => {
    g.fillStyle = '#6b4a2e'; g.fillRect(0, 0, w, h); g.fillStyle = '#23282a'; g.fillRect(10, 10, w - 20, h - 20);
    text(g, 'COFFEE', w / 2, 40, 26, '#f3e9d2', 'bold', 100, 'Georgia, serif'); text(g, '& pastries', w / 2, 70, 18, '#e8b86a', 'italic', 100, 'Georgia, serif');
    g.strokeStyle = '#eee'; g.lineWidth = 3; g.strokeRect(44, 100, 36, 34); g.beginPath(); g.arc(82, 116, 9, -1.5, 1.5); g.stroke();
    text(g, 'OPEN', w / 2, 160, 22, '#9fd0c0');
  });
  const papers = [['#1f4e9a', 'CHRONICLE'], ['#b3261e', 'EXAMINER'], ['#d9a514', 'WEEKLY'], ['#2d7a46', 'BAY GUARD']];
  papers.forEach(([col, n], i) => cell('news' + i, 128, 160, (w, h) => {
    g.fillStyle = col; g.fillRect(0, 0, w, h); grime(g, w, h, rng, 0.15);
    text(g, n, w / 2, 18, 20, '#fff', 'bold', 116, 'Georgia, serif');
    g.fillStyle = '#15181a'; g.fillRect(12, 36, w - 24, 84); g.fillStyle = '#dcd8cc'; g.fillRect(18, 44, w - 36, 72);
    text(g, 'HEROES!', w / 2, 56, 18, '#111'); g.fillStyle = '#777'; g.fillRect(24, 70, 40, 36);
    for (let j = 0; j < 7; j++) g.fillRect(70, 70 + j * 6, 34, 2);
    g.fillStyle = '#bbb'; g.fillRect(44, 132, 40, 10);
  }));
  cell('mail', 128, 160, (w, h) => { g.fillStyle = '#1d3f8a'; g.fillRect(0, 0, w, h); grime(g, w, h, rng); g.fillStyle = '#0b0d12'; g.fillRect(20, 20, 88, 18); g.fillStyle = '#ddd'; g.fillRect(34, 60, 60, 40); text(g, 'U.S. MAIL', w / 2, 124, 20, '#fff', 'bold', 110); });
  cell('recycle', 96, 128, (w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); grime(g, w, h, rng, 0.2); text(g, '♻', w / 2, 60, 64, '#555'); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(0, 110, w, 18); });
  const ads = [['#c8452d', '#f6d9a8', 'GOLDEN', 'GATE', 'FERRY CO.'], ['#123c5a', '#f2b134', 'SOURDOUGH', 'SINCE 1849', 'BAKERY'], ['#2b2b30', '#e8e8e8', 'SEE THE', 'CITY', 'BY CABLE CAR']];
  ads.forEach(([a, b, t1, t2, t3], i) => cell('ad' + i, 192, 288, (w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, a); gr.addColorStop(1, '#111'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = b; g.beginPath(); g.arc(w / 2, 170, 60, 0, 7); g.fill();
    g.fillStyle = a; for (let k = 0; k < 9; k++) { const hh = rng.range(20, 80); g.fillRect(k * 22, 240 - hh, 20, hh + 50); }
    text(g, t1, w / 2, 44, 34, b, '900', 170); text(g, t2, w / 2, 82, 30, '#fff', '900', 170); text(g, t3, w / 2, 264, 20, '#fff', 'bold', 170);
  }));
  cell('banner', 96, 256, (w, h) => { g.fillStyle = '#8e1f2f'; g.fillRect(0, 0, w, h); g.fillStyle = '#e0b04a'; g.fillRect(0, 220, w, 8); g.save(); g.translate(w / 2, 110); g.rotate(-Math.PI / 2); text(g, 'SAN FRANCISCO', 0, 0, 26, '#f4e6c8', 'bold', 200, 'Georgia, serif'); g.restore(); });
  cell('menu', 192, 128, (w, h) => { g.fillStyle = '#f1e6c8'; g.fillRect(0, 0, w, h); g.fillStyle = '#c0392b'; g.fillRect(0, 0, w, 34); text(g, 'TACOS EL SOL', w / 2, 18, 24, '#fff', '900', 180); for (let i = 0; i < 5; i++) { text(g, ['Carne asada', 'Al pastor', 'Carnitas', 'Burrito', 'Horchata'][i], 70, 50 + i * 16, 14, '#333'); text(g, '$' + (4 + i), 160, 50 + i * 16, 14, '#333'); } });

  STREETS.forEach((s, i) => cell('st' + i, 192, 40, (w, h) => { g.fillStyle = '#1d6b45'; g.fillRect(0, 0, w, h); g.strokeStyle = '#eee'; g.lineWidth = 2; g.strokeRect(3, 3, w - 6, h - 6); text(g, s, w / 2, h / 2 + 1, 26, '#fff', 'bold', 176); }));
  ROUTES.forEach((s, i) => cell('route' + i, 256, 48, (w, h) => { g.fillStyle = '#0a0806'; g.fillRect(0, 0, w, h); text(g, s, w / 2, h / 2 + 2, 32, '#ffae2a', 'bold', 240, 'monospace'); g.fillStyle = 'rgba(0,0,0,.35)'; for (let k = 0; k < w; k += 4) g.fillRect(k, 0, 1, h); }));
  cell('muni', 384, 64, (w, h) => { g.fillStyle = '#a3161f'; g.fillRect(0, 0, w, h); text(g, 'Muni', 70, 33, 44, '#fff', 'italic 900'); text(g, 'San Francisco Municipal Railway', 250, 34, 20, '#fff', 'bold', 230); });
  cell('cable', 512, 48, (w, h) => { g.fillStyle = '#2a1a14'; g.fillRect(0, 0, w, h); text(g, 'POWELL & HYDE Sts.', w / 2, 26, 36, '#d9b25a', 'bold', 490, 'Georgia, serif'); });
  cell('cable2', 512, 52, (w, h) => { g.fillStyle = '#8e9ea2'; g.fillRect(0, 0, w, h); text(g, 'SAN FRANCISCO MUNICIPAL RAILWAY', w / 2, 28, 28, '#5a1a16', 'bold', 496, 'Georgia, serif'); });
  cell('cablenum', 96, 96, (w, h) => { g.fillStyle = '#5e1a18'; g.fillRect(0, 0, w, h); text(g, '27', w / 2, h / 2, 56, '#d9b25a', 'bold', 90, 'Georgia, serif'); });
  cell('police', 256, 64, (w, h) => { g.fillStyle = '#f2f2f2'; g.fillRect(0, 0, w, h); g.fillStyle = '#c9a227'; g.beginPath(); for (let i = 0; i < 14; i++) { const r = i % 2 ? 14 : 26, a = (i / 14) * 6.283; g.lineTo(34 + Math.cos(a) * r, 32 + Math.sin(a) * r); } g.fill(); text(g, 'POLICE', 150, 34, 44, '#14285a', '900', 180); });
  cell('taxi', 128, 48, (w, h) => { g.fillStyle = '#f5e7b0'; g.fillRect(0, 0, w, h); text(g, 'TAXI', w / 2, 26, 36, '#111', '900'); });
  cell('auto', 256, 64, (w, h) => { g.fillStyle = '#f4f5f6'; g.fillRect(0, 0, w, h); g.strokeStyle = '#1aa39a'; g.lineWidth = 8; g.beginPath(); g.moveTo(20, 16); g.lineTo(34, 48); g.lineTo(46, 24); g.lineTo(58, 48); g.lineTo(72, 16); g.stroke(); text(g, 'WAYFARER', 164, 34, 30, '#2a3036', 'bold', 160); });
  cell('truck', 384, 160, (w, h) => { g.fillStyle = '#eeeeea'; g.fillRect(0, 0, w, h); grime(g, w, h, rng); g.fillStyle = '#d4601e'; g.fillRect(0, 110, w, 22); g.fillStyle = '#1d3557'; g.fillRect(0, 134, w, 8); text(g, 'BAY FREIGHT', w / 2, 56, 52, '#1d3557', '900', 350); text(g, 'Oakland · San Francisco', w / 2, 94, 18, '#555'); });
  cell('ferry', 384, 64, (w, h) => { g.fillStyle = '#f4f4f0'; g.fillRect(0, 0, w, h); text(g, 'SAN FRANCISCO BAY FERRY', w / 2, 34, 30, '#0d4c8b', '900', 370); });
  cell('windows', 256, 64, (w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); for (let i = 0; i < 8; i++) rr(g, i * 32 + 4, 12, 24, 40, 6, '#1b2630'); });
  cell('airwin', 256, 32, (w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); for (let i = 0; i < 16; i++) rr(g, i * 16 + 4, 8, 8, 14, 3, '#222a33'); });
  cell('sail', 128, 192, (w, h) => { g.fillStyle = '#f2efe6'; g.fillRect(0, 0, w, h); g.strokeStyle = 'rgba(0,0,0,.12)'; g.lineWidth = 2; for (let i = 0; i < h; i += 32) { g.beginPath(); g.moveTo(0, i); g.lineTo(w, i + 20); g.stroke(); } });

  tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Tileable RGBA value-noise fbm. */
export function getNoise(): THREE.DataTexture {
  if (noise) return noise;
  const N = 256, d = new Uint8Array(N * N * 4), rng = new Rng(5);
  for (let ch = 0; ch < 4; ch++) {
    const acc = new Float32Array(N * N);
    let amp = 0.5, tot = 0;
    for (let f = ch === 3 ? 16 : 4; f <= 64; f *= 2) {
      const lat = new Float32Array(f * f).map(() => rng.next());
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const fx = (i / N) * f, fy = (j / N) * f, ix = Math.floor(fx), iy = Math.floor(fy);
        let tx = fx - ix, ty = fy - iy; tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
        const a = lat[iy * f + ix], b = lat[iy * f + ((ix + 1) % f)], c = lat[((iy + 1) % f) * f + ix], e = lat[((iy + 1) % f) * f + ((ix + 1) % f)];
        acc[j * N + i] += amp * (a + (b - a) * tx + (c - a) * ty + (a - b - c + e) * tx * ty);
      }
      tot += amp; amp *= 0.55;
    }
    for (let i = 0; i < N * N; i++) d[i * 4 + ch] = Math.max(0, Math.min(255, ((acc[i] / tot - 0.5) * 1.9 + 0.5) * 255));
  }
  noise = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
  noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
  noise.magFilter = THREE.LinearFilter; noise.minFilter = THREE.LinearMipmapLinearFilter;
  noise.generateMipmaps = true; noise.needsUpdate = true;
  return noise;
}
