import { GEO } from '@/landmarks2/geo';
import { Frame, V3 } from '@/landmarks2/path';

export interface Shot { pos: V3; at: V3; fov?: number; look?: string; az?: number; shadow?: number; ground?: boolean; focus?: V3 }
const G = Frame.between(GEO.gg.a, GEO.gg.b), B = Frame.between(GEO.bbw.a, GEO.bbw.b), E = new Frame(GEO.bbe.tower[0], GEO.bbe.tower[1], GEO.bbe.dir[0], GEO.bbe.dir[1]);

export const SHOTS: Record<string, Shot> = {
  gg: { pos: G.at(-480, -400, 140), at: G.at(330, 0, 105), fov: 50, az: 250, shadow: 700, focus: G.at(50, 0, 60) },
  ggArch: { pos: G.at(-620, 330, 30), at: G.at(150, 0, 105), fov: 48, az: 150, shadow: 700, focus: G.at(-150, 0, 60) },
  ggTower: { pos: G.at(260, 190, 120), at: G.at(0, 0, 125), fov: 55, az: 75, shadow: 250 },
  ggDeck: { pos: G.at(180, 11.3, 75.6), at: G.at(0, 4, 110), fov: 62, az: 80, shadow: 150 },
  ggClose: { pos: G.at(60, 45, 140), at: G.at(0, 5, 145), fov: 55, az: 100, shadow: 80 },
  ggDusk: { pos: G.at(-900, -700, 40), at: G.at(300, 0, 100), fov: 40, look: 'dusk', az: 280, shadow: 600, focus: G.at(0, 0, 60) },
  bbWest: { pos: B.at(520, -160, 110), at: B.at(702, 0, 95), fov: 55, az: 250, shadow: 250 },
  bbYerba: { pos: B.at(2250, -260, 90), at: B.at(2560, 0, 55), fov: 55, az: 250, shadow: 250 },
  bbEast: { pos: E.at(-330, -230, 115), at: E.at(170, 0, 85), fov: 55, az: 200, shadow: 500 },
};
