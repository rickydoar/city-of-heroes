import type { Quality } from '@/contracts';

export interface QualityPreset {
  /** Fraction of display pixels rendered before FSR upscaling. */
  renderScale: number;
  maxPixels: number;
  shadowMap: number;
  shadowFar: number;
  pcss: [number, number];
  aoSlices: number;
  aoSteps: number;
  contactSteps: number;
  ssrSteps: number;
  fogSteps: number;
  bloomLevels: number;
  lights: number;
  rain: number;
  taa: boolean;
  motionBlur: boolean;
}

export const PRESETS: Record<Quality, QualityPreset> = {
  low: { renderScale: 0.67, maxPixels: 0.8e6, shadowMap: 1024, shadowFar: 160, pcss: [4, 6], aoSlices: 0, aoSteps: 0, contactSteps: 0, ssrSteps: 0, fogSteps: 8, bloomLevels: 4, lights: 3, rain: 1500, taa: false, motionBlur: false },
  medium: { renderScale: 0.8, maxPixels: 1.3e6, shadowMap: 2048, shadowFar: 240, pcss: [6, 8], aoSlices: 1, aoSteps: 4, contactSteps: 8, ssrSteps: 16, fogSteps: 12, bloomLevels: 5, lights: 5, rain: 4000, taa: true, motionBlur: false },
  high: { renderScale: 0.9, maxPixels: 2.4e6, shadowMap: 2048, shadowFar: 300, pcss: [8, 12], aoSlices: 2, aoSteps: 5, contactSteps: 10, ssrSteps: 24, fogSteps: 16, bloomLevels: 6, lights: 8, rain: 7000, taa: true, motionBlur: true },
  ultra: { renderScale: 1, maxPixels: 5e6, shadowMap: 4096, shadowFar: 400, pcss: [8, 14], aoSlices: 3, aoSteps: 6, contactSteps: 14, ssrSteps: 32, fogSteps: 24, bloomLevels: 6, lights: 12, rain: 12000, taa: true, motionBlur: true },
};

export const isQuality = (q: unknown): q is Quality => typeof q === 'string' && q in PRESETS;

export function detectQuality(params: URLSearchParams): { quality: Quality; gpu: string; software: boolean } {
  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch { /* ignore */ }
  const g = gpu.toLowerCase();
  const software = /swiftshader|llvmpipe|softpipe|software|basic render/.test(g);
  const forced = params.get('quality');
  let saved: string | null = null;
  try { saved = JSON.parse(localStorage.getItem('superhuman.settings.v1') ?? '{}')?.quality ?? localStorage.getItem('coh.quality'); } catch { /* ignore */ }
  if (isQuality(forced)) return { quality: forced, gpu, software };
  if (isQuality(saved)) return { quality: saved, gpu, software };

  let quality: Quality = 'medium';
  const rtx = g.match(/rtx\s*(?:a)?(\d)0(\d)0/);
  const rx = g.match(/rx\s*(\d)(\d)00/);
  if (software || /mali|adreno|powervr|intel.*(hd|uhd) graphics/.test(g)) quality = 'low';
  else if (rtx) {
    const gen = +rtx[1], tier = +rtx[2];
    quality = gen >= 4 && tier >= 8 ? 'ultra' : tier >= 6 || gen >= 3 ? 'high' : 'medium';
  } else if (rx) quality = +rx[1] >= 7 && +rx[2] >= 8 ? 'ultra' : +rx[1] >= 6 ? 'high' : 'medium';
  else if (/apple m\d (pro|max|ultra)|apple m[3-9]/.test(g)) quality = 'high';
  else if (/gtx\s*(9|10[0-6])/.test(g)) quality = 'medium';
  if ((navigator.hardwareConcurrency || 8) <= 4 && quality === 'high') quality = 'medium';
  return { quality, gpu, software };
}
