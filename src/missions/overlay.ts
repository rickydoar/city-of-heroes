import * as THREE from 'three';
import type { GameContext, Vec3 } from '@/contracts';

const CSS = `
.mx-root{position:absolute;inset:0;pointer-events:none;overflow:hidden;font-family:"Inter","Helvetica Neue","Segoe UI",Roboto,Arial,sans-serif;color:#f1ede6;z-index:5;-webkit-font-smoothing:antialiased}
.mx-root *{box-sizing:border-box}
.mx-bar{position:absolute;left:0;right:0;height:11vh;background:#000;transition:transform .9s cubic-bezier(.7,0,.2,1);z-index:3}
.mx-bar.t{top:0;transform:translateY(-101%)}.mx-bar.b{bottom:0;transform:translateY(101%)}
.mx-cine .mx-bar{transform:none}
.mx-fade{position:absolute;inset:0;background:#000;opacity:0;z-index:2}
.mx-vig{position:absolute;inset:0;opacity:0;z-index:1;background:radial-gradient(ellipse at center,transparent 45%,rgba(0,0,0,.75) 100%)}
.mx-lids{position:absolute;inset:0;z-index:2;opacity:0}
.mx-sub{position:absolute;left:50%;bottom:9vh;transform:translateX(-50%);width:min(860px,86vw);text-align:center;font-size:clamp(15px,2.1vh,22px);line-height:1.4;font-weight:500;color:#fff;text-shadow:0 1px 2px #000;z-index:6;transition:opacity .25s,bottom .6s}
.mx-cine .mx-sub{bottom:13.5vh}
.mx-sub .box{display:inline-block;padding:6px 16px 8px;background:rgba(8,9,10,.72);border-radius:4px;box-shadow:0 0 18px 6px rgba(8,9,10,.35)}
.mx-sub .who{display:block;font-size:.68em;letter-spacing:.16em;text-transform:uppercase;font-weight:700;margin-bottom:3px;color:#e9b872}
.mx-sub.radio .txt{font-style:italic;color:#dfe8ee}
.mx-sub.radio .who::before{content:"";display:inline-block;width:6px;height:6px;border-radius:50%;background:currentColor;margin-right:7px;vertical-align:middle;animation:mx-blink 1s infinite}
.mx-title{position:absolute;left:6vw;bottom:30vh;z-index:4;opacity:0;transition:opacity 1.2s;text-shadow:0 1px 3px rgba(0,0,0,.8),0 2px 18px rgba(0,0,0,.7)}
.mx-title::before{content:"";position:absolute;inset:-40% -25%;z-index:-1;background:radial-gradient(closest-side,rgba(0,0,0,.45),transparent)}
.mx-title .k{font-size:clamp(11px,1.4vh,14px);letter-spacing:.42em;text-transform:uppercase;color:#e9b872;font-weight:600;margin-bottom:10px;display:flex;align-items:center;gap:14px}
.mx-title .k::before{content:"";width:42px;height:1px;background:currentColor}
.mx-title .h{font-size:clamp(28px,5.6vh,60px);font-weight:250;letter-spacing:.06em;text-transform:uppercase;line-height:1.05}
.mx-title .s{margin-top:10px;font-size:clamp(13px,1.8vh,18px);opacity:.8;letter-spacing:.04em;max-width:46ch}
.mx-title.center{left:50%;bottom:auto;top:24vh;transform:translateX(-50%);text-align:center;width:90vw}
.mx-title.center .k{justify-content:center}.mx-title.center .k::after{content:"";width:42px;height:1px;background:currentColor}
.mx-title.center .s{margin:12px auto 0}
.mx-title.boss .k{color:#ff6a50}
.mx-skip{position:absolute;right:3vw;bottom:3.6vh;z-index:6;font-size:12px;letter-spacing:.14em;text-transform:uppercase;opacity:0;transition:opacity .4s;display:flex;align-items:center;gap:10px;pointer-events:none;cursor:pointer;color:#ddd}
.mx-skip.on{opacity:.85;pointer-events:auto}
.mx-key{display:inline-grid;place-items:center;min-width:24px;height:24px;padding:0 6px;border:1px solid rgba(255,255,255,.7);border-radius:4px;font-weight:700;font-size:12px;letter-spacing:0;background:rgba(0,0,0,.35);position:relative;overflow:hidden}
.mx-key i{position:absolute;left:0;bottom:0;width:100%;background:rgba(255,255,255,.45);height:0}
.mx-goal{position:absolute;left:3vw;top:6vh;z-index:4;opacity:0;transition:opacity .6s;text-shadow:0 1px 4px #000;max-width:340px}
.mx-goal .k{font-size:11px;letter-spacing:.24em;text-transform:uppercase;color:#e9b872;font-weight:700}
.mx-goal .h{font-size:18px;font-weight:500;margin-top:4px}
.mx-goal .s{font-size:13px;opacity:.75;margin-top:4px}
.mx-prompt{position:absolute;left:50%;top:62%;transform:translateX(-50%);z-index:4;display:none;align-items:center;gap:10px;padding:8px 14px 8px 8px;background:linear-gradient(90deg,rgba(12,12,12,.72),rgba(12,12,12,.4));border-radius:4px;font-size:15px;font-weight:500;backdrop-filter:blur(4px)}
.mx-prompt.on{display:flex}
.mx-prompt small{display:block;font-size:12px;opacity:.7;font-weight:400}
.mx-meter{position:absolute;left:50%;top:9vh;transform:translateX(-50%);width:min(380px,60vw);z-index:4;display:none;text-align:center;text-shadow:0 1px 3px #000}
.mx-meter.on{display:block}
.mx-meter .l{font-size:11px;letter-spacing:.2em;text-transform:uppercase;font-weight:700;margin-bottom:6px;display:flex;justify-content:space-between}
.mx-meter .tr{height:5px;background:rgba(255,255,255,.18);box-shadow:0 0 0 1px rgba(0,0,0,.35)}
.mx-meter .f{height:100%;background:#e9b872;width:50%;transition:width .2s}
.mx-marks{position:absolute;inset:0;z-index:0}
.mx-mark{position:absolute;left:0;top:0;display:flex;flex-direction:column;align-items:center;will-change:transform;font-size:11px;font-weight:600;text-shadow:0 1px 3px #000;white-space:nowrap}
.mx-mark .d{width:12px;height:12px;transform:rotate(45deg);border:2px solid currentColor;background:rgba(0,0,0,.35);margin-bottom:6px;box-shadow:0 0 6px rgba(0,0,0,.5)}
.mx-mark .d::after{content:"";position:absolute;inset:2px;background:currentColor}
.mx-mark .n{opacity:.9;margin-top:1px;font-weight:500}
.mx-mark.edge .lb{display:none}
.mx-count{position:absolute;left:0;right:0;top:36vh;text-align:center;font-size:12vh;font-weight:200;z-index:4;text-shadow:0 4px 30px rgba(0,0,0,.5);opacity:0}
/* Hosted by the game UI: it draws subtitles, prompts, letterbox and skip; we sit beneath it. */
.mx-host{z-index:auto}
.mx-host .mx-bar,.mx-host .mx-skip,.mx-host .mx-sub,.mx-host .mx-prompt{display:none!important}
.mx-host .mx-meter{top:auto;bottom:27vh;width:min(280px,40vw);padding:6px 10px 8px;background:linear-gradient(90deg,transparent,rgba(8,10,12,.55),transparent)}
.mx-host .mx-goal{top:auto;bottom:22vh;left:2.4vw}
@keyframes mx-blink{50%{opacity:.25}}
`;

export interface Line { who?: string; text: string; dur?: number; radio?: boolean; color?: string }
export interface Mark { pos: Vec3; label?: string; color?: string; edge?: boolean; hideNear?: number }

const el = (cls: string, parent: HTMLElement, html = '') => { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; parent.appendChild(d); return d; };
const lineDur = (t: string) => Math.min(7, Math.max(2.4, 1.4 + t.length * 0.055));
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

export class Overlay {
  root: HTMLElement; style: HTMLStyleElement;
  fadeEl: HTMLElement; vig: HTMLElement; lids: HTMLElement; sub: HTMLElement; title: HTMLElement; skip: HTMLElement;
  goal: HTMLElement; prompt: HTMLElement; meter: HTMLElement; marksEl: HTMLElement; count: HTMLElement;
  queue: Line[] = []; lineT = 0; titleT = 0; countT = 0;
  marks: HTMLElement[] = [];
  private v = new THREE.Vector3();
  private lastPrompt = ''; private lastMeter = '';
  /** True when the game UI module is mounted and consumes story:line, ui:prompt, ui:banner and cinematic. */
  hosted = false;
  promptState: { text: string; key: string; progress?: number } | null = null;
  private extT = 0;

  constructor(private ctx: GameContext) {
    this.style = document.createElement('style'); this.style.textContent = CSS; document.head.appendChild(this.style);
    this.root = el('mx-root', ctx.uiRoot);
    ctx.uiRoot.prepend(this.root);
    if (getComputedStyle(ctx.uiRoot).position === 'static') this.root.style.position = 'fixed';
    this.marksEl = el('mx-marks', this.root);
    this.vig = el('mx-vig', this.root);
    this.lids = el('mx-lids', this.root);
    this.fadeEl = el('mx-fade', this.root);
    el('mx-bar t', this.root); el('mx-bar b', this.root);
    this.title = el('mx-title', this.root, '<div class="k"></div><div class="h"></div><div class="s"></div>');
    this.goal = el('mx-goal', this.root, '<div class="k"></div><div class="h"></div><div class="s"></div>');
    this.meter = el('mx-meter', this.root, '<div class="l"><span></span><span></span></div><div class="tr"><div class="f"></div></div>');
    this.prompt = el('mx-prompt', this.root);
    this.count = el('mx-count', this.root);
    this.sub = el('mx-sub', this.root); this.sub.style.opacity = '0';
    this.skip = el('mx-skip', this.root, '<span class="mx-key"><i></i>Enter</span>Hold to skip');
  }

  detectHost() {
    const g = this.ctx.game as any;
    this.hosted = !this.ctx.params.has('ownui') && (!!this.ctx.uiRoot.querySelector('.gt .cine-layer, .cine-layer') || (typeof g?.skipIntro === 'function' && !!this.ctx.uiRoot.querySelector('.hud')));
    this.root.classList.toggle('mx-host', this.hosted);
  }

  cinematic(on: boolean) {
    this.root.classList.toggle('mx-cine', on);
    if (this.hosted) this.ctx.events.emitAny('cinematic', { on });
    this.ctx.events.emitAny('missions:cinematic', { active: on });
  }
  fade(a: number, color = '#000') { this.fadeEl.style.opacity = String(a); this.fadeEl.style.background = color; }
  vignette(a: number, color = 'rgba(0,0,0,.8)') {
    this.vig.style.opacity = String(a);
    if (this.vig.dataset.c !== color) { this.vig.dataset.c = color; this.vig.style.background = `radial-gradient(ellipse at center,transparent 40%,${color} 100%)`; }
  }
  /** Eyelids: 0 closed, 1 open. */
  eyelids(open: number) {
    if (open >= 1) { this.lids.style.opacity = '0'; return; }
    this.lids.style.opacity = '1';
    const o = Math.max(0, open) * 75;
    this.lids.style.background = `radial-gradient(ellipse 90% ${Math.max(1, o)}% at 50% 50%, transparent 55%, #000 100%)`;
  }

  say(lines: Line | Line[], interrupt = false) {
    if (this.hosted) {
      const arr = Array.isArray(lines) ? lines : [lines];
      if (interrupt) this.extT = 0;
      arr.forEach((l, i) => {
        const duration = l.dur ?? lineDur(l.text);
        this.extT += duration;
        this.ctx.events.emitAny('story:line', { who: l.who, text: l.text, duration, color: l.color, interrupt: interrupt && i === 0, radio: !!l.radio });
      });
      return;
    }
    if (interrupt) { this.queue = []; this.lineT = 0; }
    this.queue.push(...(Array.isArray(lines) ? lines : [lines]));
    if (this.lineT <= 0) this.nextLine();
  }
  get speaking() { return this.lineT > 0 || this.queue.length > 0 || this.extT > 0; }
  hush() {
    if (this.hosted && this.extT > 0) this.ctx.events.emitAny('story:line', null);
    this.extT = 0; this.queue = []; this.lineT = 0; this.sub.style.opacity = '0';
  }
  private nextLine() {
    const l = this.queue.shift();
    if (!l) { this.sub.style.opacity = '0'; this.lineT = 0; return; }
    this.lineT = l.dur ?? lineDur(l.text);
    this.sub.className = 'mx-sub' + (l.radio ? ' radio' : '');
    this.sub.innerHTML = '<span class="box">' + (l.who ? `<span class="who" style="${l.color ? `color:${l.color}` : ''}">${esc(l.who)}</span>` : '') + `<span class="txt">${esc(l.text)}</span></span>`;
    this.sub.style.opacity = '1';
  }

  /** Gameplay banner: the UI's banner queue when hosted. */
  banner(kicker: string, head: string, sub = '') {
    if (this.hosted) this.ctx.events.emitAny('ui:banner', { title: head, subtitle: kicker, body: sub });
    else this.card(kicker, head, sub, 4.5, 'center');
  }

  card(kicker: string, head: string, sub = '', dur = 4.5, mode: '' | 'center' | 'boss' = '') {
    this.title.className = 'mx-title ' + (mode === 'boss' ? 'center boss' : mode);
    const [k, h, s] = Array.from(this.title.children) as HTMLElement[];
    k.textContent = kicker; h.textContent = head; s.textContent = sub;
    this.title.style.opacity = '1'; this.titleT = dur;
  }
  hideCard() { this.title.style.opacity = '0'; this.titleT = 0; }

  setGoal(k?: string, h = '', s = '') {
    if (!k) { this.goal.style.opacity = '0'; return; }
    const [a, b, c] = Array.from(this.goal.children) as HTMLElement[];
    a.textContent = k; b.textContent = h; c.textContent = s; this.goal.style.opacity = '1';
  }

  setSkip(on: boolean, fill = 0) {
    this.skip.classList.toggle('on', on);
    (this.skip.querySelector('i') as HTMLElement).style.height = `${fill * 100}%`;
  }

  setPrompt(text?: string, sub = '', fill?: number, key = 'F') {
    if (this.hosted) {
      const id = text ? `${key}|${text}|${sub}|${fill === undefined ? '' : Math.round(fill * 40)}` : '';
      if (id === this.lastPrompt) return;
      this.lastPrompt = id;
      this.promptState = text ? { text: sub ? `${text} · ${sub}` : text, key, ...(fill === undefined ? {} : { progress: fill }) } : null;
      this.ctx.events.emitAny('ui:prompt', this.promptState);
      return;
    }
    if (!text) { if (this.lastPrompt) { this.prompt.classList.remove('on'); this.lastPrompt = ''; } return; }
    const id = key + text + sub;
    if (id !== this.lastPrompt) {
      this.lastPrompt = id;
      this.prompt.innerHTML = `<span class="mx-key"><i></i>${key}</span><span>${esc(text)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>`;
      this.prompt.classList.add('on');
    }
    (this.prompt.querySelector('i') as HTMLElement).style.height = `${(fill ?? 0) * 100}%`;
  }

  setMeter(label?: string, frac = 0, right = '', color = '#e9b872') {
    if (!label) { if (this.lastMeter) { this.meter.classList.remove('on'); this.lastMeter = ''; } return; }
    const id = `${label}|${right}|${Math.round(frac * 200)}|${color}`;
    if (id === this.lastMeter) return;
    this.lastMeter = id; this.meter.classList.add('on');
    const [l, tr] = Array.from(this.meter.children) as HTMLElement[];
    l.children[0].textContent = label; l.children[1].textContent = right;
    const f = tr.firstElementChild as HTMLElement; f.style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`; f.style.background = color;
  }

  countdown(text: string, dur = 0.9) { this.count.textContent = text; this.countT = dur; this.count.style.opacity = '1'; }

  drawMarks(list: Mark[]) {
    const cam = this.ctx.camera, W = this.root.clientWidth || innerWidth, H = this.root.clientHeight || innerHeight;
    let n = 0;
    for (const m of list) {
      const d = m.pos.distanceTo(this.ctx.player.position);
      if (m.hideNear && d < m.hideNear) continue;
      const v = this.v.copy(m.pos).applyMatrix4(cam.matrixWorldInverse);
      const behind = v.z > 0;
      let x: number, y: number;
      if (behind) { x = v.x; y = v.y; const l = Math.hypot(x, y) || 1; x = (x / l) * 10; y = (y / l) * 10; }
      else { v.applyMatrix4(cam.projectionMatrix); x = v.x; y = v.y; }
      const edge = behind || Math.abs(x) > 0.94 || Math.abs(y) > 0.88;
      if (edge) {
        if (!m.edge) continue;
        const s = Math.max(Math.abs(x) / 0.94, Math.abs(y) / 0.85); x /= s; y /= s;
      }
      let e = this.marks[n];
      if (!e) e = this.marks[n] = el('mx-mark', this.marksEl, '<div class="d"></div><div class="lb"></div><div class="n"></div>');
      n++;
      e.style.display = 'flex';
      e.classList.toggle('edge', edge);
      e.style.color = m.color ?? '#e9b872';
      const lb = m.label ?? '', dist = d > 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d)} m`;
      if (e.children[1].textContent !== lb) e.children[1].textContent = lb;
      if (e.children[2].textContent !== dist) e.children[2].textContent = dist;
      e.style.transform = `translate(${(x * 0.5 + 0.5) * W}px,${(-y * 0.5 + 0.5) * H}px) translate(-50%,-8px)`;
    }
    for (let i = n; i < this.marks.length; i++) this.marks[i].style.display = 'none';
  }

  update(dt: number) {
    if (this.extT > 0) this.extT -= dt;
    if (this.lineT > 0 && (this.lineT -= dt) <= 0) this.nextLine();
    if (this.titleT > 0 && (this.titleT -= dt) <= 0) this.hideCard();
    if (this.countT > 0) { this.countT -= dt; this.count.style.opacity = String(Math.max(0, Math.min(1, this.countT * 3))); }
  }
  reset() {
    this.hush(); this.hideCard(); this.setGoal(); this.setSkip(false); this.setPrompt(); this.setMeter(); this.drawMarks([]);
    this.fade(0); this.vignette(0); this.eyelids(1); this.count.style.opacity = '0'; this.cinematic(false);
  }
  dispose() { this.root.remove(); this.style.remove(); }
}
