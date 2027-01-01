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

export class Input implements InputState {
  move = { x: 0, y: 0 };
  /** Mouse/stick look delta for this frame, in radians-ish pixels. */
  look = { x: 0, y: 0 };
  wheel = 0;
  sensitivity = 1;
  invertY = false;
  locked = false;
  /** When false, clicks on the canvas do not capture the pointer. */
  capturePointer = true;
  onLockChange?: (locked: boolean) => void;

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
  private dragging = false;
  private lockFailed = false;
  private lockErrors = 0;
  private padHeld = new Set<Action>();
  private lastMenu = -1e9;

  constructor(private canvas: HTMLElement) {
    for (const [a, codes] of Object.entries(BINDINGS)) for (const c of codes) this.codeToAction.set(c, a as Action);

    window.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const a = this.codeToAction.get(e.code);
      if (!a) return;
      if (this._enabled && (e.code === 'Space' || e.code.startsWith('Alt') || e.ctrlKey || e.code.startsWith('Arrow'))) e.preventDefault();
      if (a === 'talents' || a === 'map') this.lastMenu = performance.now();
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
      if (this.locked && this.held.get('dodge')?.size) e.preventDefault();
    });

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('mousedown', (e) => {
      if (!this._enabled) return;
      if (!this.locked && this.capturePointer && !this.lockFailed) {
        this.lock();
        return;
      }
      if (!this.locked) this.dragging = true;
      const code = `Mouse${e.button}`;
      const a = this.codeToAction.get(code);
      if (a) this.press(a, code);
    });
    window.addEventListener('mouseup', (e) => {
      this.dragging = false;
      const code = `Mouse${e.button}`;
      const a = this.codeToAction.get(code);
      if (a) this.release(a, code);
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.locked && !this.dragging) return;
      // Browsers occasionally emit huge spikes right after locking.
      if (Math.abs(e.movementX) > 600 || Math.abs(e.movementY) > 600) return;
      this.accX += e.movementX;
      this.accY += e.movementY;
    });
    canvas.addEventListener('wheel', (e) => {
      if (this._enabled) this.accWheel += Math.sign(e.deltaY);
    }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === canvas;
      if (this.locked) { this.lockErrors = 0; this.lockFailed = false; }
      if (was && !this.locked) {
        this.clear();
        // The browser swallows Escape when it releases pointer lock.
        if (this._enabled && performance.now() - this.lastMenu > 500) {
          this.pendPress.add('pause');
          this.pendRelease.add('pause');
        }
      }
      this.onLockChange?.(this.locked);
    });
    document.addEventListener('pointerlockerror', () => {
      // Browsers refuse a re-lock for about a second after Esc; only repeated refusals mean it is unavailable.
      if (++this.lockErrors > 2) this.lockFailed = true;
    });
  }

  get enabled() {
    return this._enabled;
  }
  set enabled(v: boolean) {
    if (v === this._enabled) return;
    this._enabled = v;
    if (!v) {
      this.clear();
      this.unlock();
    }
  }

  lock() {
    if (this.locked || !this.canvas.requestPointerLock) {
      if (!this.canvas.requestPointerLock) this.lockFailed = true;
      return;
    }
    try {
      const r = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      r?.catch?.((err: Error) => {
        // SecurityError right after Esc is transient; anything else means drag-to-look.
        if (err?.name !== 'SecurityError' && err?.name !== 'NotAllowedError') this.lockFailed = true;
      });
    } catch {
      this.lockFailed = true;
    }
  }
  unlock() {
    if (document.pointerLockElement) document.exitPointerLock();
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
    this.dragging = false;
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
