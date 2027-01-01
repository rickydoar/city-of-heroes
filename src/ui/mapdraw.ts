import type { GameContext, Objective } from '@/contracts';
import { safe } from '@/game/util';
import { KIND_CSS } from './dom';

let styled: HTMLCanvasElement | null = null;
/** Restyle the world's map into the UI palette once. */
export function mapImage(ctx: GameContext): HTMLCanvasElement {
  if (styled) return styled;
  const src = safe('getMapCanvas', () => ctx.world.getMapCanvas());
  const b = ctx.world.bounds, c = document.createElement('canvas');
  const W = src?.width || 1024, H = src?.height || Math.round((1024 * (b.maxZ - b.minZ)) / (b.maxX - b.minX));
  const k = Math.min(1, 4096 / Math.max(W, H));
  c.width = Math.max(1, Math.round(W * k)); c.height = Math.max(1, Math.round(H * k));
  const g = c.getContext('2d')!;
  g.fillStyle = '#0d1822'; g.fillRect(0, 0, c.width, c.height);
  if (src && src.width) {
    // Probe brightness so both light and dark source maps end up dark and legible.
    let lum = 0.3;
    try { const t = document.createElement('canvas'); t.width = t.height = 16; const tg = t.getContext('2d')!; tg.drawImage(src, 0, 0, 16, 16); const d = tg.getImageData(0, 0, 16, 16).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += (d[i] + d[i + 1] + d[i + 2]) / 765; lum = s / 256; } catch { /* tainted */ }
    g.filter = lum > 0.5 ? 'invert(1) hue-rotate(180deg) saturate(0.6) brightness(0.95) contrast(1.05)' : 'saturate(0.55) brightness(0.9) contrast(1.1)';
    g.drawImage(src, 0, 0, c.width, c.height); g.filter = 'none';
    g.globalCompositeOperation = 'color'; g.fillStyle = 'rgba(40,80,120,0.35)'; g.fillRect(0, 0, c.width, c.height); g.globalCompositeOperation = 'source-over';
  }
  return (styled = c);
}

export function drawMarker(g: CanvasRenderingContext2D, kind: string, x: number, y: number, s: number, active = true, t = 0) {
  const c = KIND_CSS[kind] ?? '#fff';
  g.save(); g.translate(x, y); g.lineJoin = 'round';
  if (active && kind !== 'waypoint') { const p = (t * 0.8) % 1; g.strokeStyle = c; g.globalAlpha = 1 - p; g.lineWidth = 2; g.beginPath(); g.arc(0, 0, s + p * s * 1.6, 0, 7); g.stroke(); g.globalAlpha = 1; }
  g.fillStyle = active ? c : 'rgba(10,16,24,.85)'; g.strokeStyle = active ? '#0a0f16' : c; g.lineWidth = active ? 2 : 2;
  g.beginPath();
  if (kind === 'main' || kind === 'waypoint') { g.moveTo(0, -s * 1.25); g.lineTo(s, 0); g.lineTo(0, s * 1.25); g.lineTo(-s, 0); g.closePath(); }
  else if (kind === 'event') { g.moveTo(0, -s * 1.2); g.lineTo(s * 1.15, s * 0.9); g.lineTo(-s * 1.15, s * 0.9); g.closePath(); }
  else if (kind === 'boss') { for (let i = 0; i < 16; i++) { const r = i % 2 ? s * 0.8 : s * 1.35, a = (i / 16) * 6.283; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); }
  else { for (let i = 0; i < 6; i++) { const a = (i / 6) * 6.283 + 0.5236; g.lineTo(Math.cos(a) * s * 1.1, Math.sin(a) * s * 1.1); } g.closePath(); }
  g.fill(); g.stroke();
  g.fillStyle = active ? '#0a0f16' : c;
  if (kind === 'event' || kind === 'boss') { g.font = `600 ${s * 1.5}px "GT Display","Barlow Condensed",sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('!', 0, s * 0.2); }
  else { g.beginPath(); g.arc(0, 0, s * 0.35, 0, 7); g.fill(); }
  g.restore();
}
export function drawPlayer(g: CanvasRenderingContext2D, x: number, y: number, ang: number, s: number) {
  g.save(); g.translate(x, y); g.rotate(ang);
  g.fillStyle = '#fff'; g.strokeStyle = '#0a0f16'; g.lineWidth = 2.5; g.shadowColor = '#000'; g.shadowBlur = 6;
  g.beginPath(); g.moveTo(0, -s * 1.3); g.lineTo(s, s); g.lineTo(0, s * 0.45); g.lineTo(-s, s); g.closePath(); g.stroke(); g.fill(); g.restore();
}
export function allMarkers(active: Objective[], extra: Objective[]) {
  const ids = new Set(active.map((o) => o.id));
  return [...extra.filter((o) => o.position && !ids.has(o.id)).map((o) => ({ o, active: false })), ...active.filter((o) => o.position).map((o) => ({ o, active: true }))];
}
