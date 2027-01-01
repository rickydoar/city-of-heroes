// Time-of-day lighting keyed on sun elevation. Preset values adapted from slop-newyork (MIT, see CREDITS.md in this folder).
import * as THREE from 'three';

const rad = THREE.MathUtils.degToRad;
export const skyDirection = (elev: number, bearing: number, out = new THREE.Vector3()) => {
  const e = rad(elev), a = rad(bearing);
  return out.set(Math.cos(e) * Math.sin(a), Math.sin(e), -Math.cos(e) * Math.cos(a));
};

interface Preset {
  elev: number;
  lightColor: number; hemiSky: number; hemiGround: number; fogColor: number; glowZenith: number; glowHorizon: number;
  lightIntensity: number; hemiIntensity: number; fogDensity: number; haze: number; interiorGlow: number; wetness: number;
  envIntensity: number; mie: number; cloudCoverage: number; cloudDensity: number; skyExposure: number; night: number;
  exposure: number; key: number; contrast: number; saturation: number; bloom: number; threshold: number; balR: number; balG: number; balB: number;
}
const COLORS = ['lightColor', 'hemiSky', 'hemiGround', 'fogColor', 'glowZenith', 'glowHorizon'] as const;
type ColorKey = (typeof COLORS)[number];
type NumKey = Exclude<keyof Preset, ColorKey | 'elev'>;
export type LightState = { [K in ColorKey]: THREE.Color } & { [K in NumKey]: number };

const PRESETS: Preset[] = [
  { elev: -18, lightColor: 0x8cb0e8, lightIntensity: 0.7, hemiSky: 0x4e5670, hemiGround: 0x5a4a40, hemiIntensity: 2.2, fogColor: 0x1a1816, fogDensity: 0.0002, haze: 0.002,
    interiorGlow: 1.55, wetness: 0.62, envIntensity: 0.3, mie: 0.025, cloudCoverage: 0.22, cloudDensity: 0.25, skyExposure: 0.022, night: 1, glowZenith: 0x15171d, glowHorizon: 0x524840,
    exposure: 1.4, key: 0.04, contrast: 1.2, saturation: 1.0, bloom: 0.3, threshold: 1.0, balR: 0.985, balG: 1, balB: 1.035 },
  { elev: -5, lightColor: 0x8cb0e8, lightIntensity: 0, hemiSky: 0x5a70a0, hemiGround: 0x7a6050, hemiIntensity: 1.7, fogColor: 0x353c58, fogDensity: 0.00032, haze: 0.0016,
    interiorGlow: 1.25, wetness: 0.55, envIntensity: 0.5, mie: 0.02, cloudCoverage: 0.4, cloudDensity: 0.42, skyExposure: 4.0, night: 0, glowZenith: 0x22386e, glowHorizon: 0x2e3a5e,
    exposure: 1.2, key: 0.06, contrast: 1.22, saturation: 0.95, bloom: 0.3, threshold: 1.0, balR: 1.01, balG: 1.0, balB: 1.01 },
  { elev: 6, lightColor: 0xffbb78, lightIntensity: 5, hemiSky: 0xa4bce0, hemiGround: 0xc8906a, hemiIntensity: 1.4, fogColor: 0xdcc5ae, fogDensity: 0.00024, haze: 0.0012,
    interiorGlow: 0.48, wetness: 0.28, envIntensity: 0.54, mie: 0.03, cloudCoverage: 0.36, cloudDensity: 0.38, skyExposure: 0.25, night: 0, glowZenith: 0x46588c, glowHorizon: 0x7c7489,
    exposure: 0.95, key: 0.1, contrast: 1.32, saturation: 1.05, bloom: 0.2, threshold: 1.2, balR: 1.045, balG: 1, balB: 0.955 },
  // Late afternoon: high enough to reach into downtown streets, still warm.
  { elev: 22, lightColor: 0xffc48a, lightIntensity: 6.2, hemiSky: 0xa0bce8, hemiGround: 0xc8946c, hemiIntensity: 1.15, fogColor: 0xdccbb8, fogDensity: 0.00022, haze: 0.0008,
    interiorGlow: 0.4, wetness: 0.2, envIntensity: 0.6, mie: 0.025, cloudCoverage: 0.34, cloudDensity: 0.37, skyExposure: 0.1, night: 0, glowZenith: 0x3c4c78, glowHorizon: 0x7c7c8c,
    exposure: 0.78, key: 0.12, contrast: 1.38, saturation: 1.1, bloom: 0.24, threshold: 1.2, balR: 1.04, balG: 1, balB: 0.96 },
  { elev: 60, lightColor: 0xfff5e8, lightIntensity: 6.6, hemiSky: 0xcfe0ff, hemiGround: 0xb89678, hemiIntensity: 1.58, fogColor: 0xc6dcf2, fogDensity: 0.00018, haze: 0.0003,
    interiorGlow: 0.24, wetness: 0.08, envIntensity: 0.58, mie: 0.02, cloudCoverage: 0.32, cloudDensity: 0.35, skyExposure: 0.06, night: 0, glowZenith: 0x3a4048, glowHorizon: 0x7a8694,
    exposure: 0.62, key: 0.14, contrast: 1.3, saturation: 1.04, bloom: 0.18, threshold: 1.35, balR: 1.015, balG: 1, balB: 0.985 },
];
const NUMS = (Object.keys(PRESETS[0]) as (keyof Preset)[]).filter((k) => k !== 'elev' && !(COLORS as readonly string[]).includes(k)) as NumKey[];
const tmp = new THREE.Color();

export function makeLightState(): LightState {
  const s: any = {};
  for (const k of COLORS) s[k] = new THREE.Color();
  for (const k of NUMS) s[k] = 0;
  return s;
}

/** Radiance of the clear sky scales roughly with this, so exposure can be interpolated perceptually. */
const skyPower = (elev: number) => Math.max(1e-4, 1 - Math.exp(-Math.max(0, (1.6110731556870734 - Math.acos(Math.sin(rad(Math.max(elev, -1.5))))) / 1.5)));

export function sampleLight(elev: number, out: LightState) {
  let i = 0;
  while (i < PRESETS.length - 2 && elev > PRESETS[i + 1].elev) i++;
  const a = PRESETS[i], b = PRESETS[i + 1];
  let t = THREE.MathUtils.clamp((elev - a.elev) / (b.elev - a.elev), 0, 1);
  for (const k of COLORS) out[k].setHex(a[k]).lerp(tmp.setHex(b[k]), t);
  for (const k of NUMS) out[k] = a[k] + (b[k] - a[k]) * t;
  // Blend the resulting sky brightness in log space, then derive exposure from it.
  const pa = Math.pow(skyPower(a.elev), 1.5) * a.skyExposure, pb = Math.pow(skyPower(b.elev), 1.5) * b.skyExposure;
  const target = pa * Math.pow(pb / pa, t);
  out.skyExposure = i === 0 ? a.skyExposure * Math.pow(b.skyExposure / a.skyExposure, t) : target / Math.pow(skyPower(elev), 1.5);
  if (i === 1) {
    // Direct light is the sun above the horizon and nothing below it.
    if (elev > 0) { out.lightColor.setHex(b.lightColor); out.lightIntensity = b.lightIntensity * (elev / b.elev); }
    else { out.lightColor.setHex(a.lightColor); out.lightIntensity = 0; }
  }
  return out;
}

// Real solar path over San Francisco in early summer.
const LAT = 37.79, DECL = rad(21);
const POLE = skyDirection(LAT, 0), MERIDIAN = skyDirection(90 - LAT, 180), WEST = skyDirection(0, 270);
const NOON = 13.2;
export function solarDirection(hour: number, out: THREE.Vector3, bearingOffset = 0) {
  const h = rad((hour - NOON) * 15);
  out.copy(POLE).multiplyScalar(Math.sin(DECL)).addScaledVector(MERIDIAN, Math.cos(DECL) * Math.cos(h)).addScaledVector(WEST, Math.cos(DECL) * Math.sin(h));
  if (bearingOffset) out.applyAxisAngle(UP, -rad(bearingOffset));
  return out;
}
const UP = new THREE.Vector3(0, 1, 0);

/** Evening hour at which the sun stands `elev` degrees high. */
export function eveningHour(elev: number) {
  const v = new THREE.Vector3();
  let lo = NOON, hi = 24;
  for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (solarDirection(m, v).y > Math.sin(rad(elev))) lo = m; else hi = m; }
  return lo;
}
export const bearingOf = (d: THREE.Vector3) => (THREE.MathUtils.radToDeg(Math.atan2(d.x, -d.z)) + 360) % 360;
