// Renders a scripted sequence through the real mixer on an OfflineAudioContext.
import { Engine, PlayOpts } from '../../src/audio/engine';
import { getDef } from '../../src/audio/library';
import { resolve } from '../../src/audio/match';
import { MusicState } from '../../src/audio/music';

export interface Cue { t: number; s?: string; o?: PlayOpts; music?: MusicState; intensity?: number; label?: string }

export async function renderCues(cues: Cue[], dur: number, sr = 44100): Promise<AudioBuffer> {
  const ac = new OfflineAudioContext(2, Math.ceil(dur * sr), sr);
  const e = new Engine(ac, true);
  await e.bank.loadSamples();
  const sorted = [...cues].sort((a, b) => a.t - b.t);
  // suspend() lets the sequencer and mixer advance in steps of virtual time
  const step = 0.1;
  let i = 0;
  const run = (t: number) => {
    while (i < sorted.length && sorted[i].t < t + step) {
      const c = sorted[i++];
      if (c.intensity !== undefined) { e.music.target = c.intensity; e.music.intensity = c.intensity; }
      if (c.music) e.music.set(c.music);
      if (c.s) e.play(getDef(resolve(c.s, !!c.o?.loop).name)!, { ...c.o, delay: Math.max(0, c.t - ac.currentTime) }, true);
    }
    e.music.update(step, 0.3);
  };
  run(0);
  for (let t = step; t < dur - step; t += step) { const tt = t; ac.suspend(tt).then(() => { run(tt); ac.resume(); }); }
  return ac.startRendering();
}

export function encodeWav(b: AudioBuffer): ArrayBuffer {
  const n = b.length, ch = b.numberOfChannels, out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o: number, s: string) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVEfmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, b.sampleRate, true); out.setUint32(28, b.sampleRate * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); str(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const data = [...Array(ch)].map((_, c) => b.getChannelData(c));
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) out.setInt16(44 + (i * ch + c) * 2, Math.max(-1, Math.min(1, data[c][i])) * 32767, true);
  return out.buffer;
}

const at = (x: number, z = -10) => ({ x, y: 0, z });

export const REELS: Record<string, { dur: number; cues: Cue[] }> = {
  powers: {
    dur: 30, cues: [
      { t: 0, s: 'amb.city', o: { loop: true, duration: 29, volume: 0.5 } },
      { t: 0.3, s: 'melee.swing', label: 'Melee combo' }, { t: 0.4, s: 'melee.punch' }, { t: 0.75, s: 'melee.swing' }, { t: 0.85, s: 'melee.punch' }, { t: 1.2, s: 'melee.kick' }, { t: 1.7, s: 'melee.finisher' },
      { t: 3.2, s: 'fire.cast', label: 'Fire Control', o: { at: at(-6) } }, { t: 3.7, s: 'fire.impact', o: { at: at(8, -20) } }, { t: 4.3, s: 'fire.cast', o: { at: at(-6) } }, { t: 4.8, s: 'fire.explode', o: { at: at(8, -20) } },
      { t: 7, s: 'ice.freeze', label: 'Ice Control' }, { t: 8.2, s: 'ice.cast' }, { t: 8.7, s: 'ice.shatter' },
      { t: 10.3, s: 'lightning.zap', label: 'Electrical Blast', o: { at: at(-10) } }, { t: 10.7, s: 'lightning.chain', o: { at: at(10) } }, { t: 11.6, s: 'lightning.strike' },
      { t: 14.5, s: 'energy.laser', label: 'Energy Blast', o: { at: at(-8) } }, { t: 14.7, s: 'energy.laser', o: { at: at(8) } }, { t: 14.9, s: 'energy.cast' }, { t: 15.5, s: 'energy.beam', o: { loop: true, duration: 1.8 } },
      { t: 17.8, s: 'gravity.implode', label: 'Gravity Control' },
      { t: 20, s: 'strength.leap', label: 'Super Strength' }, { t: 21.2, s: 'move.land.hero' }, { t: 22.6, s: 'strength.clap' },
      { t: 24.3, s: 'fire.ultimate', label: 'Fire ultimate' },
    ],
  },
  city: {
    dur: 40, cues: [
      { t: 0, s: 'amb.bay', o: { loop: true, duration: 12 }, label: 'Embarcadero waterfront' }, { t: 0, s: 'amb.city', o: { loop: true, duration: 39, volume: 0.6 } },
      { t: 0, music: 'explore', intensity: 0.4 }, { t: 1, s: 'amb.gull', o: { at: at(-30, -30) } }, { t: 3.5, s: 'amb.foghorn', o: { at: at(-400, -300) } }, { t: 6.5, s: 'amb.cablecar', o: { at: at(40, -20) } },
      ...Array.from({ length: 14 }, (_, i) => ({ t: 0.5 + i * 0.42, s: 'step.concrete' })),
      { t: 8, music: 'tension', intensity: 0.6, label: 'Something approaches' }, { t: 9, s: 'monster.large.growl', o: { at: at(20, -30) } },
      { t: 11.5, s: 'monster.large.roar', o: { at: at(10, -20) } },
      { t: 13, music: 'combat', intensity: 0.8, label: 'Combat' },
      { t: 13.5, s: 'speed.dash' }, { t: 14, s: 'melee.punch' }, { t: 14.3, s: 'melee.punch' }, { t: 14.7, s: 'melee.kick.heavy' }, { t: 14.8, s: 'monster.medium.hurt', o: { at: at(3, -5) } },
      { t: 15.6, s: 'fire.cast' }, { t: 16.1, s: 'explosion.medium', o: { at: at(-15, -25) } }, { t: 16.3, s: 'destruction.glass', o: { at: at(-15, -25) } }, { t: 16.5, s: 'monster.medium.death', o: { at: at(-12, -20) } },
      { t: 18, s: 'lightning.chain', o: { at: at(10) } }, { t: 19, s: 'destruction.vehicle', o: { at: at(20, -30) } },
      { t: 21, s: 'boss.warning', label: 'Boss incoming' }, { t: 22.5, music: 'boss', intensity: 1 }, { t: 23, s: 'boss.roar', o: { at: at(0, -80) } },
      { t: 27, s: 'step.giant', o: { at: at(0, -60) } }, { t: 28, s: 'step.giant', o: { at: at(0, -50) } }, { t: 29, s: 'boss.slam', o: { at: at(0, -40) } },
      { t: 30, s: 'destruction.collapse', o: { at: at(30, -60) }, label: 'Building collapse' },
      { t: 35.5, music: 'none' }, { t: 35.8, s: 'ui.levelup', label: 'Level up' },
    ],
  },
  score: {
    dur: 48, cues: [
      { t: 0, music: 'menu', label: 'Music: menu' }, { t: 10, music: 'explore', intensity: 0.5, label: 'Music: explore' },
      { t: 18, music: 'tension', intensity: 0.7, label: 'Music: tension' }, { t: 25, music: 'combat', intensity: 0.4, label: 'Music: combat (low intensity)' },
      { t: 30, intensity: 1, label: 'Music: combat (high intensity)' }, { t: 36, music: 'boss', intensity: 1, label: 'Music: boss' }, { t: 43, music: 'victory', label: 'Music: victory' },
    ],
  },
};
