import * as THREE from 'three';
import type { GameContext, HeroAnim, HeroAvatar, HeroSocket, PowerId, Vec3 } from '@/contracts';
import { Calm } from '@/core/calm';
import { loadHeroModel } from './model';
import { loadMocap } from './anim';
import { buildClips } from './clips';
import { Animator } from './animator';
import { Rig, S } from './rig';
import { HeroFx, STYLES, PHYSICAL, loadFxAssets } from './fx/aura';

const BASE = import.meta.env.BASE_URL + 'hero/';
const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
const ss = THREE.MathUtils.smoothstep;
const UP = new THREE.Vector3(0, 1, 0);
const DEFAULT_GLOW = new THREE.Color(0.55, 0.8, 1.0);

export interface HeroAvatarEx extends HeroAvatar {
  /** Names of every built-in animation. */
  animations(): string[];
  /** Name of the action currently playing, if any. */
  currentAction(): string | null;
  dispose(): void;
}

export async function createHero(ctx: GameContext): Promise<HeroAvatarEx> {
  const [model, mocap, fxAssets] = await Promise.all([loadHeroModel(ctx.quality ?? 'high', ctx.render?.renderer), loadMocap(BASE + 'anims.bin'), loadFxAssets(BASE)]);
  const object = new THREE.Group(); object.name = 'hero';
  const scaler = new THREE.Group(); object.add(scaler); scaler.add(model.root);
  const rig = new Rig(model);
  const clips = buildClips(mocap);
  const anim = new Animator(rig, clips);
  const u = model.u;

  // Attach points are given in canonical bone space; their frame matches the hero frame in the rest stance.
  const attach = (bone: string, x: number, y: number, z: number) => {
    const b = model.bone[bone], i = rig.bones.indexOf(b);
    const o = new THREE.Object3D();
    if (i >= 0) { o.quaternion.copy(rig.canon[i]); o.position.set(x, y, z).applyQuaternion(rig.canonInv[i]); }
    else o.position.set(x, y, z);
    b.add(o); return o;
  };
  const rootSock = new THREE.Object3D(); scaler.add(rootSock);
  const sockets: Record<HeroSocket, THREE.Object3D> = {
    handL: attach('hand_l', 0.03, -0.09, 0), handR: attach('hand_r', -0.03, -0.09, 0),
    head: attach('head', 0, 0.06, -0.04), chest: attach('spine_03', 0, 0.08, -0.16),
    footL: attach('foot_l', 0, -0.05, -0.06), footR: attach('foot_r', 0, -0.05, -0.06),
    back: attach('spine_03', 0, 0.06, 0.14), root: rootSock,
  };
  for (const [k, o] of Object.entries(sockets)) o.name = 'socket_' + k;

  const fx = new HeroFx(model, ctx.quality ?? 'high', attach, fxAssets);
  const limbs = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const limbNames: HeroSocket[] = ['handL', 'handR', 'footL', 'footR'];

  // state
  let form: 'civilian' | 'hero' = 'civilian', formT = 0, transDur = 0, transT = -1, burstDone = false;
  let scale = 1, scaleTarget = 1, opacity = 1, visible = true;
  let auraLevel = 0, auraShown = 0, auraPower: PowerId | null = null, auraSet = false;
  const flashC = new THREE.Color(); let flashA = 0;
  let rawCharge = 0, rawShown = 0;
  let pulse = 0, time = 0, idleHold = 0, autoT = 0, sawActive = false, extCharge = 0;
  const lightColor = new THREE.Color(), rnd = new THREE.Vector3(), wq = new THREE.Quaternion();
  let light: { position: Vec3; intensity: number; release(): void } | null = null;
  const wpos = new THREE.Vector3(), prevPos = new THREE.Vector3(), camPos = new THREE.Vector3(), tmp = new THREE.Vector3(), chest = new THREE.Vector3();
  let prevYaw = 0, inited = false;
  const offs: (() => void)[] = [];

  const sfx = (name: string, volume = 1) => { try { ctx.audio?.play(name, { at: wpos, volume }); } catch { /* optional */ } };
  const applyForm = () => {
    u.uForm.value = formT;
    for (const m of model.civ) m.visible = formT < 0.999;
    for (const m of model.hero) m.visible = formT > 0.001;
    anim.hero = form === 'hero';
  };
  applyForm();

  const calm = new Calm(ctx.events); offs.push(() => calm.dispose());
  const grounded = () => !anim.airborne && (ctx.player?.onGround ?? true);

  anim.onHit = (c) => {
    pulse = Math.max(pulse, 0.6);
    const big = c.name === 'slam' || c.name === 'stomp' || c.name === 'landHard' || c.name === 'castGround';
    if (big && grounded()) fx.dust(wpos, (c.name === 'castGround' ? 10 : 26) * calm.at('dust', wpos.x, wpos.z), c.name === 'slam' || c.name === 'landHard' ? 7 : 4.5, 0.6, scale);
    if (auraPower && !PHYSICAL.has(auraPower) && c.limb && c.limb !== 'both' && auraLevel > 0.05) {
      const i = limbNames.indexOf(c.limb);
      if (/punch|hook|upper|kick/.test(c.name)) fx.burst(limbs[i], 4 + auraLevel * 14, 4, scale);
    }
  };
  anim.onStep = (side, sp) => { if (sp > 9 && grounded()) fx.dust(limbs[2 + side], 2, 1.5, 0.35, scale); };

  const setAura = (powerId: PowerId | null, color: THREE.ColorRepresentation, intensity: number) => {
    auraSet = true; applyAura(powerId, color, intensity);
    // a colour with no power is raw energy coursing through the body (origin sequence)
    rawCharge = !powerId && intensity > 0 ? Math.min(1, intensity) : 0;
    if (rawCharge) u.uEdge.value.set(color);
  };
  const applyAura = (powerId: PowerId | null, color: THREE.ColorRepresentation | undefined, intensity: number) => {
    const def = powerId ? ctx.powers?.defs?.get?.(powerId) : undefined;
    const st = powerId ? STYLES[powerId] ?? STYLES.energy : null;
    if (powerId !== auraPower && powerId) pulse = 1;
    auraPower = powerId; auraLevel = THREE.MathUtils.clamp(intensity || 0, 0, 1);
    if (powerId && st) {
      fx.set(powerId, color ?? def?.color ?? st.c1, auraLevel, def?.color2);
      u.uGlow.value.copy(fx.color); u.uGlow2.value.copy(fx.color2); u.uEdge.value.copy(fx.color);
      u.uRim.value.copy(fx.color); u.uStyle.value = st.style;
      const hsl = { h: 0, s: 0, l: 0 }; fx.color.getHSL(hsl);
      u.uTint.value.setHSL(hsl.h, Math.min(hsl.s, 0.55), 0.4);
    } else {
      fx.set(null, 0, 0);
      u.uGlow.value.copy(DEFAULT_GLOW); u.uGlow2.value.copy(DEFAULT_GLOW); u.uEdge.value.copy(DEFAULT_GLOW); u.uStyle.value = 0;
    }
  };
  applyAura(null, undefined, 0);

  const finishTransform = () => { transT = -1; formT = form === 'hero' ? 1 : 0; u.uCharge.value = 0; applyForm(); };

  const init = () => {
    inited = true;
    (ctx.scene ?? object.parent)?.add(fx.group);
    const ev = ctx.events;
    if (ev?.on) {
      offs.push(ev.on('ability:cast', (e) => { pulse = Math.max(pulse, 0.8); if (e.powerId === 'base') anim.combat = 4; }));
      offs.push(ev.on('entity:damaged', (e) => { if (e.target === ctx.player || e.info?.source === ctx.player) anim.combat = 5; }));
      offs.push(ev.on('level:up', () => { pulse = 1.5; if (visible) fx.burst(chest, 60, 6, scale); }));
    }
    if (ev?.onAny) {
      offs.push(ev.onAny('player:mantled', () => { if (anim.requested === 'jump') anim.play('mantle', { duration: anim.requestedDur }); }));
      offs.push(ev.onAny('hero:combat', (e) => { anim.combat = e === false ? 0 : typeof e === 'number' ? e : 5; }));
      offs.push(ev.onAny('hero:charge', (e) => { extCharge = THREE.MathUtils.clamp(Number(e?.amount ?? e) || 0, 0, 1); if (e?.color !== undefined) u.uEdge.value.set(e.color); }));
    }
  };

  const heldInfo = { pos: new THREE.Vector3(), radius: 0.3, mass: 10, entity: false, far: undefined as boolean | undefined };
  const readHeld = () => {
    const h = ctx.kit?.held?.();
    if (!h?.position) { anim.held = null; return; }
    model.root.worldToLocal(heldInfo.pos.copy(h.position));
    heldInfo.entity = 'team' in h;
    if ('height' in h && typeof h.height === 'number') heldInfo.pos.y += (h.height * 0.5) / scale;
    heldInfo.radius = (h.radius || 0.3) / scale; heldInfo.mass = h.mass || 10;
    const range = ctx.kit?.stats?.grabRange;
    heldInfo.far = range === undefined ? undefined : range > 8;
    anim.held = heldInfo;
  };

  const api: HeroAvatarEx = {
    object,
    setLocomotion(a: HeroAnim, speed: number) { anim.setLocomotion(a, speed / Math.max(scale, 0.2)); },
    play(a, opts) {
      if (transT >= 0 && form === 'hero' && transDur >= 1.2 && transT < transDur * 0.85) return; // the transformation owns the body
      readHeld();
      anim.play(a, opts);
      const c = anim.current && clips[anim.current];
      if (c && c.hit !== undefined && /punch|hook|upper|kick|slam|chop/.test(c.name)) {
        const at = anim.hitIn, d = Math.max(0, at - 0.12);
        if (c.limb === 'both') { fx.trail(0, 0.25, d); fx.trail(1, 0.25, d); } else if (c.limb) fx.trail(limbNames.indexOf(c.limb), 0.25, d);
      }
    },
    stop(a) { if (anim.current === 'transform' && !a) return; anim.stop(a); },
    socket: (s) => sockets[s] ?? rootSock,
    socketWorld(s, out = new THREE.Vector3()) { return (sockets[s] ?? rootSock).getWorldPosition(out); },
    setForm(f, transition) {
      if (f === form) return;
      form = f;
      const d = transition ?? 0;
      if (d <= 0) { finishTransform(); return; }
      transDur = d; transT = 0; burstDone = false; anim.hero = f === 'hero';
      if (f === 'hero') {
        if (!auraPower) autoAura();
        if (d >= 1.2) { anim.play('transform', { duration: d }); }
        if (d >= 1.2) sfx('player.transform');
      }
    },
    setAura,
    setScale(s) { scaleTarget = Math.max(0.05, s || 1); if (!inited) { scale = scaleTarget; scaler.scale.setScalar(scale); } },
    setVisible(v) { visible = v; object.visible = v; fx.group.visible = v; },
    setOpacity(o) { opacity = THREE.MathUtils.clamp(o, 0, 1); u.uOpacity.value = opacity; scaler.visible = opacity > 0.01; for (const m of model.meshes) m.castShadow = opacity > 0.5; },
    flash(color, strength = 1) { flashC.set(color); flashA = Math.max(flashA, strength); },
    animations: () => Object.keys(clips),
    currentAction: () => anim.current,
    dispose() { offs.forEach((f) => f?.()); light?.release(); fx.dispose(); model.dispose(); object.removeFromParent(); },

    update(dt) {
      if (!inited) init();
      dt = Math.min(Math.max(dt, 0), 0.1);
      time += dt; u.uTime.value = time;
      scale = Math.abs(scale - scaleTarget) < 1e-3 ? scaleTarget : damp(scale, scaleTarget, 6, dt);
      scaler.scale.setScalar(scale);

      object.updateWorldMatrix(true, false);
      object.getWorldPosition(wpos);
      const e = object.matrixWorld.elements, yaw = Math.atan2(e[8], e[10]);
      if (dt > 0) {
        let dy = yaw - prevYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        anim.turn = THREE.MathUtils.clamp(dy / dt, -6, 6);
        tmp.subVectors(wpos, prevPos).divideScalar(dt);
        const hs = Math.hypot(tmp.x, tmp.z);
        anim.vel.copy(tmp).applyAxisAngle(UP, -yaw);
        anim.climb = hs + Math.abs(tmp.y) > 2 ? tmp.y / (Math.hypot(hs, tmp.y) + 1e-3) : 0;
      }
      prevYaw = yaw; prevPos.copy(wpos);

      readHeld();
      anim.sprinting = (ctx.player as { sprinting?: boolean } | undefined)?.sprinting;

      // release held casts whose ability is no longer active (some callers never call stop)
      if (anim.heldFor >= 0 && ctx.powers?.slots && ctx.player?.controlEnabled !== false) {
        if (ctx.powers.slots().some((s) => s.active)) { sawActive = true; idleHold = 0; }
        else if ((idleHold += dt) > (sawActive ? 0.4 : 20)) anim.stop();
      } else { idleHold = 0; sawActive = false; }

      // fall back to owned powers when nobody drives the aura
      if (!auraSet && (autoT -= dt) <= 0) { autoT = 1; autoAura(); }

      const sea = ctx.world?.seaLevel;
      if (anim.loco === 'swim' && typeof sea === 'number') anim.swimDepth = THREE.MathUtils.clamp((sea - wpos.y) / scale, 0, 1.8);
      anim.update(dt);
      object.updateMatrixWorld(true);
      limbNames.forEach((n, i) => limbs[i].setFromMatrixPosition(sockets[n].matrixWorld));
      chest.setFromMatrixPosition(sockets.chest.matrixWorld);

      // transformation timeline
      rawShown = damp(rawShown, rawCharge, 1.5, dt);
      let charge = Math.max(extCharge, rawShown);
      if (transT >= 0) {
        transT += dt; const k = Math.min(1, transT / transDur);
        if (form === 'hero') {
          const long = transDur >= 1.2, a = long ? 0.3 : 0.05, b = long ? 0.72 : 0.9;
          formT = THREE.MathUtils.clamp((k - a) / (b - a), 0, 1) * 0.998 + 0.001;
          charge = Math.max(charge, ss(k, 0, a) * (1 - ss(k, b, b + 0.15)));
          if (k < b) fx.gather(chest, Math.ceil(dt * (long ? 160 : 80)), scale);
          if (long && k > 0.1 && k < b && Math.random() < dt * 14) fx.arc(limbs[(Math.random() * 4) | 0], tmp.copy(chest).add(rnd.randomDirection().multiplyScalar(1.0 * scale)), 0.025);
          if (!burstDone && k >= (long ? 0.8 : b)) {
            burstDone = true; pulse = 1.5; flashC.copy(fx.color); flashA = 0.35;
            fx.burst(chest, long ? 160 : 60, long ? 12 : 7, scale);
            if (long) {
              fx.dust(wpos, 36, 9, 0.8, scale);
              ctx.render?.fx?.shockwave?.(chest, 0.8, 0.6, 12); ctx.render?.fx?.flash?.(fx.color, 0.25, 0.4); ctx.cam?.shake?.(0.5, 0.5);
              ctx.render?.light?.(chest.clone().add(tmp.set(0, 1.5, 0)), fx.color.clone(), 4, 16, 0.8);
            }
            ctx.events?.emitAny?.('hero:transformed', { form });
          }
        } else {
          formT = 0.999 - 0.998 * k;
          if (Math.random() < 0.5) fx.burst(limbs[(Math.random() * 4) | 0], 3, 2, scale);
        }
        if (k >= 1) finishTransform(); else applyForm();
      }
      u.uCharge.value = charge;

      // glow & aura
      pulse = damp(pulse, 0, 4, dt);
      flashA = damp(flashA, 0, 12, dt);
      u.uFlash.value.copy(flashC).multiplyScalar(flashA * 1.2);
      auraShown = damp(auraShown, auraLevel, 3, dt);
      const g = anim.out[S.glow];
      u.uMastery.value = auraPower && PHYSICAL.has(auraPower) ? auraShown * 0.45 : auraShown; u.uPulse.value = pulse + g * 0.5;
      const st = auraPower ? STYLES[auraPower] ?? STYLES.energy : null;
      const vis = formT * opacity * (visible ? 1 : 0);
      u.uRimAmt.value = st ? st.rim * (0.05 + 0.5 * auraShown) + g * 0.2 : 0;
      u.uTintAmt.value = st && !PHYSICAL.has(auraPower!) ? 0.3 * ss(auraShown, 0.4, 1) : 0;
      fx.amount = damp(fx.amount, st ? vis : 0, 4, dt);
      fx.level = auraShown; fx.boost = damp(fx.boost, Math.min(1, g * 0.6 + pulse * 0.5), 8, dt);

      // dynamic light
      const li = st && st.light > 0 ? Math.min(4, (st.light * (0.4 + 2.2 * auraShown) + pulse * 0.6) * fx.amount * (st.style === 1 || st.style === 2 ? 0.85 + 0.3 * Math.random() : 1)) : 0;
      if (li > 0.2 && ctx.render?.light) {
        tmp.set(0, 0.3, -0.9).applyQuaternion(object.getWorldQuaternion(wq)).multiplyScalar(scale).add(chest);
        if (light && lightColor.getHex() !== fx.color.getHex()) { light.release(); light = null; }
        if (!light) { lightColor.copy(fx.color); light = ctx.render.light(tmp.clone(), fx.color.clone(), li, 8 * scale, Infinity); }
        light.position.copy(tmp); light.intensity = li;
      } else if (light) { light.release(); light = null; }

      const ru = ctx.render?.uniforms;
      if (ru?.sunColor) fx.setLighting(ru.sunColor.value, ru.sunDir?.value, ru.fogColor?.value, ru.night?.value ?? 0);
      ctx.camera?.getWorldPosition(camPos);
      calm.update(dt); fx.update(dt, wpos, camPos, scale, grounded(), limbs);
    },
  };

  function autoAura() {
    const P = ctx.powers; if (!P?.owned) return;
    const owned = P.owned(); if (!owned?.length) return;
    let best = owned[0], bi = -1;
    for (const id of owned) { const v = P.invested?.(id) ?? 0; if (v > bi) { bi = v; best = id; } }
    const lvl = THREE.MathUtils.clamp(bi / 40, 0, 1);
    if (best !== auraPower || Math.abs(lvl - auraLevel) > 1e-3) applyAura(best, P.defs?.get?.(best)?.color, lvl);
  }
  return api;
}
