import type { LandmarkDef } from '../types';
/** Every file in this folder may export one or more LandmarkDefs. */
const mods = import.meta.glob<Record<string, unknown>>(['./*.ts', '!./index.ts'], { eager: true });
export const DEFS: LandmarkDef[] = Object.values(mods).flatMap(m => Object.values(m)).filter((d): d is LandmarkDef => !!d && typeof (d as LandmarkDef).build === 'function');
