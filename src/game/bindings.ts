import type { SlotId } from '@/contracts';
import { store } from './util';

export const SLOTS: SlotId[] = ['primary', 'secondary', 'slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6', 'synergy1', 'synergy2', 'utility'];
export const NUMBER_SLOTS: SlotId[] = ['slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6'];
export const DEFAULT_BINDINGS: Record<SlotId, string> = {
  primary: 'Mouse0', secondary: 'Mouse2', slot1: 'Digit1', slot2: 'Digit2', slot3: 'Digit3', slot4: 'Digit4',
  slot5: 'Digit5', slot6: 'Digit6', synergy1: 'KeyQ', synergy2: 'KeyE', utility: 'KeyR',
};
export const SLOT_NAMES: Record<SlotId, string> = {
  primary: 'Primary', secondary: 'Secondary', slot1: 'Slot 1', slot2: 'Slot 2', slot3: 'Slot 3', slot4: 'Slot 4',
  slot5: 'Slot 5', slot6: 'Slot 6', synergy1: 'Synergy 1', synergy2: 'Synergy 2', utility: 'Utility',
};
/** Keys owned by movement and menus; binding a slot to them would double-fire. */
export const RESERVED: Record<string, string> = {
  KeyW: 'Move', KeyA: 'Move', KeyS: 'Move', KeyD: 'Move', Space: 'Jump', ShiftLeft: 'Sprint', KeyC: 'Descend',
  ControlLeft: 'Dodge', AltLeft: 'Dodge', KeyF: 'Interact', KeyT: 'Talents', KeyM: 'Map', KeyB: 'Bestiary',
  KeyK: 'Ability bar', KeyJ: 'Journal', KeyP: 'Pause', KeyN: 'Choose power', Escape: 'Pause',
};

const KEY = 'superhuman.bindings.v1';

export function keyLabel(code: string): string {
  const m: Record<string, string> = {
    Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB', Mouse3: 'M4', Mouse4: 'M5', Backquote: '`', Minus: '-', Equal: '=',
    BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\',
    CapsLock: 'CAPS', Tab: 'TAB', ShiftRight: 'RSHF', ControlRight: 'RCTL', AltRight: 'RALT', Enter: 'ENT',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  };
  if (m[code]) return m[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'N' + code.slice(6, 9).toUpperCase();
  return code.toUpperCase().slice(0, 4);
}

/** Raw keyboard/mouse tracking for rebound slots. Slots left on their default key keep using ctx.input. */
export class Bindings {
  map: Record<SlotId, string> = { ...DEFAULT_BINDINGS };
  private held = new Set<string>();
  private hit = new Set<string>();
  private up = new Set<string>();
  private off: () => void;
  private routed = false;
  private press!: (c: string) => void;
  private rel!: (c: string) => void;
  listening = true;

  constructor() {
    const saved = store(KEY);
    if (saved && typeof saved === 'object') for (const s of SLOTS) if (typeof saved[s] === 'string') this.map[s] = saved[s];
    const press = (c: string) => { if (!this.held.has(c)) { this.held.add(c); this.hit.add(c); } };
    const rel = (c: string) => { if (this.held.delete(c)) this.up.add(c); };
    const kd = (e: KeyboardEvent) => { if (!e.repeat) press(e.code); };
    const ku = (e: KeyboardEvent) => rel(e.code);
    this.press = press; this.rel = rel;
    const md = (e: MouseEvent) => { if (!this.routed && (e.target as HTMLElement)?.tagName === 'CANVAS') press('Mouse' + e.button); };
    const mu = (e: MouseEvent) => { if (!this.routed) rel('Mouse' + e.button); };
    const blur = () => this.clear();
    addEventListener('keydown', kd, true); addEventListener('keyup', ku, true);
    addEventListener('mousedown', md, true); addEventListener('mouseup', mu, true); addEventListener('blur', blur);
    this.off = () => {
      removeEventListener('keydown', kd, true); removeEventListener('keyup', ku, true);
      removeEventListener('mousedown', md, true); removeEventListener('mouseup', mu, true); removeEventListener('blur', blur);
    };
  }
  /** Take mouse presses from the engine, which separates clicks from camera drags. */
  routeMouse() {
    this.routed = true;
    return (c: string, down: boolean) => (down ? this.press(c) : this.rel(c));
  }
  isCustom(s: SlotId) { return this.map[s] !== DEFAULT_BINDINGS[s]; }
  down(s: SlotId) { return this.held.has(this.map[s]); }
  pressed(s: SlotId) { return this.hit.has(this.map[s]); }
  released(s: SlotId) { return this.up.has(this.map[s]); }
  endFrame() { this.hit.clear(); this.up.clear(); }
  clear() { for (const c of this.held) this.up.add(c); this.held.clear(); this.hit.clear(); }
  label(s: SlotId) { return keyLabel(this.map[s]); }
  /** Returns an error string, or null on success. Swaps with any slot already using the key. */
  bind(s: SlotId, code: string): string | null {
    if (RESERVED[code]) return `${keyLabel(code)} is reserved for ${RESERVED[code]}`;
    const other = SLOTS.find((o) => o !== s && this.map[o] === code);
    if (other) this.map[other] = this.map[s];
    this.map[s] = code;
    this.clear();
    store(KEY, this.map);
    return null;
  }
  reset() { this.map = { ...DEFAULT_BINDINGS }; store(KEY, null); }
  dispose() { this.off(); }
}
