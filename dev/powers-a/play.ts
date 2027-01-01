import type { PowerId, SlotId } from '@/contracts';
import type { Sim } from './sim';

const KEYS: Record<string, string> = {
  KeyW: 'forward', KeyS: 'back', KeyA: 'left', KeyD: 'right', Space: 'jump', ShiftLeft: 'sprint', KeyC: 'descend', ControlLeft: 'dodge', AltLeft: 'dodge',
  KeyF: 'interact', KeyQ: 'synergy1', KeyE: 'synergy2', KeyR: 'utility', Digit1: 'slot1', Digit2: 'slot2', Digit3: 'slot3', Digit4: 'slot4', Digit5: 'slot5', Digit6: 'slot6',
};
const LABEL: Partial<Record<SlotId, string>> = { primary: 'LMB', secondary: 'RMB', synergy1: 'Q', synergy2: 'E', utility: 'R' };

/** Interactive controls and loadout panel for the harness. */
export function play(sim: Sim, q: URLSearchParams) {
  const $ = (id: string) => document.getElementById(id)!;
  const panel = $('panel'), hud = $('hud');
  const spec: Partial<Record<PowerId, number>> = {};
  const pts = +(q.get('points') ?? 20);
  for (const p of (q.get('powers') ?? 'strength').split(',')) if (p) spec[p as PowerId] = pts;
  const apply = () => { sim.loadout(spec, +(q.get('level') ?? 30)); sim.arena(8); draw(); };
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, parent: HTMLElement, text = '') => { const e = document.createElement(tag); e.textContent = text; parent.appendChild(e); return e; };
  const draw = () => {
    panel.replaceChildren();
    for (const id of ['strength', 'flight', 'fire', 'earth', 'lightning', 'ice', 'radiation', 'energy'] as PowerId[]) {
      const row = el('label', panel, `${id}: ${spec[id] ?? 'off'}`), r = el('input', row);
      r.type = 'range'; r.min = '-1'; r.max = '40'; r.value = String(spec[id] ?? -1);
      r.onchange = () => { if (+r.value < 0) delete spec[id]; else spec[id] = +r.value; r.blur(); apply(); };
    }
    el('button', panel, 'Reset arena').onclick = () => { sim.resetWorld(); apply(); };
    el('button', panel, `Enemies attack: ${sim.cfg.ai ? 'on' : 'off'}`).onclick = () => { sim.cfg.ai = !sim.cfg.ai; draw(); };
    for (const a of sim.unlocked().slice(2)) { const b = el('button', panel, `Cast ${a.name}`); b.title = a.description; b.onclick = () => { b.blur(); sim.cast(a.id, true); }; }
  };
  $('help').textContent = 'Click to capture the mouse. WASD move, Shift sprint/boost, Space jump (again in air to fly), C descend, Ctrl dodge, F grab/throw, 1-6 abilities, Q/E synergies.';
  const canvas = sim.stage.renderer.domElement;
  canvas.addEventListener('mousedown', (e) => { if (document.pointerLockElement !== canvas) { canvas.requestPointerLock?.(); return; } sim.press(e.button === 2 ? 'secondary' : 'primary'); });
  addEventListener('mouseup', (e) => sim.release(e.button === 2 ? 'secondary' : 'primary'));
  addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== canvas) return;
    sim.camState.yaw -= e.movementX * 0.0025; sim.camState.pitch = Math.max(-1.4, Math.min(1.4, sim.camState.pitch - e.movementY * 0.0025));
  });
  addEventListener('keydown', (e) => { const a = KEYS[e.code]; if (a) { e.preventDefault(); sim.press(a); } });
  addEventListener('keyup', (e) => { const a = KEYS[e.code]; if (a) sim.release(a); });
  addEventListener('resize', () => { sim.stage.renderer.setSize(innerWidth, innerHeight); sim.stage.camera.aspect = innerWidth / innerHeight; sim.stage.camera.updateProjectionMatrix(); });
  apply();
  let last = performance.now(), h = 0;
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    sim.step(dt); sim.stage.draw();
    if ((h += dt) > 0.2) { h = 0; hud.innerHTML = sim.ctx.powers.slots().map((s) => `<div class="slot"><b>${LABEL[s.slot] ?? s.slot.slice(-1)}</b>${s.ability?.icon ?? ''}<div>${s.cooldown > 0 ? s.cooldown.toFixed(1) : s.ability?.name ?? ''}</div></div>`).join(''); }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
