import { GEO } from '@/landmarks2/geo';
import { Frame, V3 } from '@/landmarks2/path';

export interface Shot { pos: V3; at: V3; fov?: number; look?: string; az?: number; shadow?: number; ground?: boolean; focus?: V3 }
const G = Frame.between(GEO.gg.a, GEO.gg.b);

export const SHOTS: Record<string, Shot> = {
  gg: { pos: G.at(-480, -400, 140), at: G.at(330, 0, 105), fov: 50, az: 250, shadow: 700, focus: G.at(50, 0, 60) },
  ggArch: { pos: G.at(-620, 330, 30), at: G.at(150, 0, 105), fov: 48, az: 150, shadow: 700, focus: G.at(-150, 0, 60) },
  ggTower: { pos: G.at(260, 190, 120), at: G.at(0, 0, 125), fov: 55, az: 75, shadow: 250 },
  ggDeck: { pos: G.at(180, 11.3, 75.6), at: G.at(0, 4, 110), fov: 62, az: 80, shadow: 150 },
  ggClose: { pos: G.at(60, 45, 140), at: G.at(0, 5, 145), fov: 55, az: 100, shadow: 80 },
  ggDusk: { pos: G.at(-900, -700, 40), at: G.at(300, 0, 100), fov: 40, look: 'dusk', az: 280, shadow: 600, focus: G.at(0, 0, 60) },
  ggWide: { pos: G.at(-1500, -1300, 120), at: G.at(600, 0, 90), fov: 40, az: 250, shadow: 1200 },
};
