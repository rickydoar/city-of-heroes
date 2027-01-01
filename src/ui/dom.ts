import type { DamageType, GameContext, Quality } from '@/contracts';
import type { Game } from '@/game/game';
import type { Powers } from '@/game/powers';
import { store } from '@/game/util';
import { icon } from './icons';

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = '', parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; parent?.appendChild(e); return e;
}
export const $ = <T extends HTMLElement = HTMLElement>(root: ParentNode, sel: string) => root.querySelector(sel) as T;
export const $$ = <T extends HTMLElement = HTMLElement>(root: ParentNode, sel: string) => [...root.querySelectorAll(sel)] as T[];
export function text(e: HTMLElement, s: string) { if (e.textContent !== s) e.textContent = s; }
export function html(e: HTMLElement & { _h?: string }, s: string) { if (e._h !== s) { e._h = s; e.innerHTML = s; } }
export function retrigger(e: HTMLElement, cls: string) { e.classList.remove(cls); void e.offsetWidth; e.classList.add(cls); }

export const fmtNum = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(1) + 'k' : Math.round(n).toLocaleString());
export const fmtDist = (m: number) => (m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m');
export const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const DMG_COLOR: Record<DamageType, string> = { physical: '#e8d5b5', kinetic: '#ffd84a', force: '#c99bff', fire: '#ff7a3d', cold: '#8fdcff', electric: '#7fb2ff', energy: '#4ff0e0', shadow: '#b48ad9', radiation: '#8dff6a' };
export const KIND_CSS: Record<string, string> = { main: '#ffc04a', challenge: '#4cc3ff', event: '#ff7a45', boss: '#ff4560', waypoint: '#f2f2f2' };
export const dmgChip = (t: DamageType, mode: '' | 'weak' | 'res' = '') => `<span class="chip ${mode}" style="--c:${DMG_COLOR[t] ?? '#ccc'}">${icon(t)}${cap(t)}</span>`;

export interface Settings {
  quality: Quality; master: number; music: number; sfx: number; ambience: number; sensitivity: number; invertY: boolean; fov: number;
  uiScale: number; damageNumbers: boolean; enemyBars: boolean; minimapRotate: boolean; subtitles: boolean; shake: number; difficulty: number; showFps: boolean;
}
const SKEY = 'superhuman.settings.v1';
export function loadSettings(ctx: GameContext): Settings {
  const cam = ctx.cam as any;
  const d: Settings = { quality: ctx.quality ?? 'high', master: 0.8, music: 0.6, sfx: 0.9, ambience: 0.7, sensitivity: 1, invertY: false, fov: Math.round(cam?.baseFov ?? cam?.fov ?? ctx.camera?.fov ?? 65), uiScale: 1, damageNumbers: true, enemyBars: true, minimapRotate: true, subtitles: true, shake: 1, difficulty: 1, showFps: false };
  defaults = d;
  const saved = store(SKEY) ?? {};
  return { ...d, ...saved };
}
let defaults: Partial<Settings> = {};
/** Persist only what the player changed, so engine defaults keep applying. */
export const saveSettings = (s: Settings) => { const prev = store(SKEY) ?? {}; const out: any = { ...prev }; for (const k in s) if ((s as any)[k] !== (defaults as any)[k] || k in prev) out[k] = (s as any)[k]; store(SKEY, out); };
export const isCustom = (k: keyof Settings) => k in (store(SKEY) ?? {});

export type ScreenId = 'none' | 'pause' | 'talents' | 'loadout' | 'map' | 'bestiary' | 'settings' | 'journal' | 'credits';
export interface UI {
  ctx: GameContext; game: Game; pw: Powers; root: HTMLElement; settings: Settings;
  open(s: ScreenId, arg?: any): void; close(): void; sfx(n: string): void; applySettings(): void;
  tip(html: string | null, x?: number, y?: number): void;
  confirm(title: string, body: string, ok: string, fn: () => void): void;
}
export interface Screen { el: HTMLElement; show(arg?: any): void; hide?(): void; update?(dt: number): void; key?(e: KeyboardEvent): boolean }
