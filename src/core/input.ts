import type { Action, InputState } from '@/contracts';

export const BINDINGS: Record<Action, string[]> = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  sprint: ['ShiftLeft', 'ShiftRight'],
  jump: ['Space'],
  descend: ['KeyC'],
  dodge: ['ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'KeyV'],
  primary: ['Mouse0'],
  secondary: ['Mouse2'],
  slot1: ['Digit1'],
  slot2: ['Digit2'],
  slot3: ['Digit3'],
  slot4: ['Digit4'],
  slot5: ['Digit5'],
  slot6: ['Digit6'],
  synergy1: ['KeyQ'],
  synergy2: ['KeyE'],
  utility: ['KeyR'],
  interact: ['KeyF'],
  talents: ['KeyT'],
  map: ['KeyM'],
  pause: ['Escape'],
};

/** Menu actions stay readable while gameplay input is disabled so menus can close themselves. */
const MENU_ACTIONS = new Set<Action>(['talents', 'map', 'pause']);

const PAD: [number, Action][] = [
  [0, 'jump'], [1, 'dodge'], [2, 'interact'], [3, 'utility'], [7, 'primary'], [6, 'secondary'],
  [10, 'sprint'], [5, 'slot1'], [4, 'slot2'], [12, 'slot3'], [15, 'slot4'], [13, 'slot5'], [14, 'slot6'],
  [11, 'descend'], [9, 'pause'], [8, 'map'],
];

/** How the action on a mouse button uses it. */
export type MouseUse = 'none' | 'tap' | 'hold';
/** Lets the power system describe rebound mouse buttons and receive their presses. */
export interface MouseRouter { use(code: string): MouseUse; send(code: string, down: boolean): void }

const LEFT = 0, MIDDLE = 1, RIGHT = 2;
/** MouseEvent.buttons bit for each MouseEvent.button. */
const BUTTON_BITS = [1, 4, 2, 8, 16];
/** Pixels of travel before a press becomes a drag. */
const DRAG_SLOP = 6;
/** Seconds a right press must stay still before it starts a held or repeating action. */
const HOLD_DELAY = 0.2;
/** A free cursor has limited travel, so drags turn faster than raw mouse look. */
const DRAG_GAIN = 2;

interface Gesture {
  code: string;
  /** pending: undecided click or drag. look: camera only. act: action is down and dragging steers. */
  mode: 'pending' | 'look' | 'act';
  hold: boolean;
  since: number;
  x: number; y: number;
  steering: boolean;
}

export class Input implements InputState {
  move = { x: 0, y: 0 };
  /** Mouse/stick look delta for this frame, in radians-ish pixels. */
  look = { x: 0, y: 0 };
  wheel = 0;
  sensitivity = 1;
  invertY = false;
  mouse?: MouseRouter;

  private _enabled = true;
  private codeToAction = new Map<string, Action>();
  private held = new Map<Action, Set<string>>();
  private pendPress = new Set<Action>();
  private pendRelease = new Set<Action>();
  private presses = new Set<Action>();
  private releases = new Set<Action>();
  private accX = 0;
  private accY = 0;
  private accWheel = 0;
  private gestures = new Map<number, Gesture>();
  private lastX = 0;
  private lastY = 0;
  private padHeld = new Set<Action>();

  constructor(private canvas: HTMLElement) {
    for (const [a, codes] of Object.entries(BINDINGS)) for (const c of codes) this.codeToAction.set(c, a as Action);

    window.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const a = this.codeToAction.get(e.code);
      if (!a) return;
      if (this._enabled && (e.code === 'Space' || e.code.startsWith('Alt') || e.ctrlKey || e.code.startsWith('Arrow'))) e.preventDefault();
      if (!e.repeat) this.press(a, e.code);
    });
    window.addEventListener('keyup', (e) => {
      const a = this.codeToAction.get(e.code);
      if (!a) return;
      if (e.code.startsWith('Alt')) e.preventDefault();
      this.release(a, e.code);
    });
    window.addEventListener('blur', () => this.clear());
    // Ctrl+W would close the tab while dodging forward.
    window.addEventListener('beforeunload', (e) => {
      if (this._enabled && this.held.get('dodge')?.size) e.preventDefault();
    });

    // The cursor is never captured: holding a mouse button and dragging turns the camera.
    window.addEventListener('contextmenu', (e) => {
      if (e.target === canvas || this._enabled) e.preventDefault();
    });
    canvas.addEventListener('mousedown', (e) => {
      if (!this._enabled) return;
      e.preventDefault();
      this.mouseDown(e.button, e.clientX, e.clientY);
    });
    window.addEventListener('mouseup', (e) => this.mouseUp(e.button));
    window.addEventListener('mousemove', (e) => {
      if (!this.gestures.size) return;
      const dx = e.clientX - this.lastX, dy = e.clientY - this.lastY;
      this.lastX = e.clientX; this.lastY = e.clientY;
      for (const [b, g] of this.gestures) {
        // The release happened somewhere the page could not see it.
        if (BUTTON_BITS[b] && !(e.buttons & BUTTON_BITS[b])) { this.mouseUp(b, false); continue; }
        if (g.steering || (b !== LEFT && b !== RIGHT) || Math.hypot(e.clientX - g.x, e.clientY - g.y) < DRAG_SLOP) continue;
        if (g.mode === 'pending') g.mode = 'look';
        g.steering = true;
        this.showDrag();
      }
      if (this.dragging) {
        this.accX += dx * DRAG_GAIN;
        this.accY += dy * DRAG_GAIN;
      }
    });
    canvas.addEventListener('wheel', (e) => {
      if (this._enabled) this.accWheel += Math.sign(e.deltaY);
    }, { passive: true });
  }

  get enabled() {
    return this._enabled;
  }
  set enabled(v: boolean) {
    if (v === this._enabled) return;
    this._enabled = v;
    if (!v) this.clear();
  }

  /** True while a held mouse button is turning the camera. */
  get dragging() {
    for (const g of this.gestures.values()) if (g.steering) return true;
    return false;
  }

  private mouseDown(b: number, x: number, y: number) {
    if (this.gestures.has(b)) this.mouseUp(b, false);
    const code = `Mouse${b}`;
    const use: MouseUse = this.mouse?.use(code) ?? (this.codeToAction.has(code) ? 'hold' : 'none');
    const g: Gesture = { code, mode: 'act', hold: use === 'hold', since: performance.now(), x, y, steering: false };
    this.lastX = x; this.lastY = y;
    this.gestures.set(b, g);
    if (b === MIDDLE || ((b === LEFT || b === RIGHT) && use === 'none')) {
      g.steering = true;
      if (use !== 'none') this.send(code, true); else g.mode = 'look';
      this.showDrag();
    } else if (b === RIGHT) g.mode = 'pending';
    else if (use !== 'none') this.send(code, true);
  }

  private mouseUp(b: number, click = true) {
    const g = this.gestures.get(b);
    if (!g) return;
    this.gestures.delete(b);
    if (g.mode === 'pending' && click) { this.send(g.code, true); this.send(g.code, false); }
    else if (g.mode === 'act') this.send(g.code, false);
    this.showDrag();
  }

  private send(code: string, down: boolean) {
    const a = this.codeToAction.get(code);
    if (a) { if (down) this.press(a, code); else this.release(a, code); }
    this.mouse?.send(code, down);
  }

  private showDrag() {
    let look = false;
    for (const g of this.gestures.values()) if (g.mode === 'look') look = true;
    this.canvas.style.cursor = look ? 'grabbing' : '';
  }

  press(a: Action, src = 'virtual') {
    let s = this.held.get(a);
    if (!s) this.held.set(a, (s = new Set()));
    if (s.size === 0) this.pendPress.add(a);
    s.add(src);
  }
  release(a: Action, src = 'virtual') {
    const s = this.held.get(a);
    if (!s || !s.delete(src)) return;
    if (s.size === 0) this.pendRelease.add(a);
  }
  clear() {
    for (const [a, s] of this.held) if (s.size) this.pendRelease.add(a);
    this.held.clear();
    this.padHeld.clear();
    this.pendPress.clear();
    for (const g of this.gestures.values()) if (g.mode === 'act') this.mouse?.send(g.code, false);
    this.gestures.clear();
    this.showDrag();
  }

  private allowed(a: Action) {
    return this._enabled || MENU_ACTIONS.has(a);
  }
  down(a: Action) {
    return this.allowed(a) && (this.held.get(a)?.size ?? 0) > 0;
  }
  pressed(a: Action) {
    return this.allowed(a) && this.presses.has(a);
  }
  released(a: Action) {
    return this.releases.has(a);
  }

  update(dt: number) {
    let px = 0, py = 0, lx = 0, ly = 0;
    const pad = navigator.getGamepads?.()?.find?.((g) => g && g.connected && g.mapping === 'standard');
    if (pad) {
      const dz = (v: number) => (Math.abs(v) < 0.15 ? 0 : (v - Math.sign(v) * 0.15) / 0.85);
      px = dz(pad.axes[0]); py = -dz(pad.axes[1]);
      lx = dz(pad.axes[2]); ly = dz(pad.axes[3]);
      for (const [i, a] of PAD) {
        const on = !!pad.buttons[i]?.pressed;
        if (on && !this.padHeld.has(a)) { this.padHeld.add(a); this.press(a, 'pad'); }
        else if (!on && this.padHeld.has(a)) { this.padHeld.delete(a); this.release(a, 'pad'); }
      }
    }
    for (const g of this.gestures.values()) {
      if (g.mode === 'pending' && g.hold && performance.now() - g.since >= HOLD_DELAY * 1000) {
        g.mode = 'act';
        this.send(g.code, true);
      }
    }
    [this.presses, this.pendPress] = [this.pendPress, this.presses];
    [this.releases, this.pendRelease] = [this.pendRelease, this.releases];
    this.pendPress.clear();
    this.pendRelease.clear();

    let x = (this.down('right') ? 1 : 0) - (this.down('left') ? 1 : 0);
    let y = (this.down('forward') ? 1 : 0) - (this.down('back') ? 1 : 0);
    if (this._enabled) { x += px; y += py; }
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    this.move.x = x;
    this.move.y = y;

    const k = this._enabled ? this.sensitivity : 0;
    this.look.x = (this.accX + lx * 1100 * dt) * k;
    this.look.y = (this.accY + ly * 800 * dt) * k * (this.invertY ? -1 : 1);
    this.wheel = this._enabled ? this.accWheel : 0;
    this.accX = this.accY = this.accWheel = 0;
  }
}
