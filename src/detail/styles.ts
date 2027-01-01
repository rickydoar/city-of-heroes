import type { BuildingInfo } from '@/contracts';
import { L } from './geo';

type Ring = [number, number][];
/** Optional extras some worlds attach to BuildingInfo. */
export interface Info extends BuildingInfo {
  minY?: number; floors?: number; gridStart?: number;
  windowWidth?: number; windowHeight?: number; windowSill?: number;
  trimColor?: number; roof?: 'flat' | 'gabled' | 'hipped'; photoFacade?: boolean;
  tiers?: { footprint: Ring; minY: number; topY: number }[];
}

export type Family = 'victorian' | 'edwardian' | 'stucco' | 'medit' | 'house' | 'brick' | 'stone' | 'civic' | 'china' | 'office' | 'glass' | 'modern' | 'industrial' | 'garage';

export interface Recipe {
  floor: number; bay: number; ww: number; wh: number;
  layer: number; color: number; trim: number[];
  cornice: [string, number][];
  parapet: number;
  bays: number; bayKinds: string[];
  escape: number; balcony: number; balconyKind: string;
  ac: number; hood: number; belt: number; pilaster: number;
  awning: number; blade: number; canopy: number;
  tank: number; hvac: number; home: boolean;
  /** How much wiring, pipework and household clutter collects on the walls. */
  clutter: number;
}

const R = (o: Partial<Recipe>): Recipe => ({
  floor: 3.3, bay: 3, ww: 0.45, wh: 0.52, layer: L.stucco, color: 0xb8b0a0, trim: [0xd0c8b8], cornice: [['corniceSimple', 1]], parapet: 0.8,
  bays: 0, bayKinds: ['baySquare'], escape: 0, balcony: 0, balconyKind: 'balconyIron', ac: 0, hood: 0, belt: 0.3, pilaster: 0,
  awning: 0.8, blade: 0.4, canopy: 0.1, tank: 0, hvac: 0.5, home: false, clutter: 0.6, ...o,
});

export const RECIPES: Record<Family, Recipe> = {
  victorian: R({ floor: 3.5, bay: 2.4, ww: 0.36, wh: 0.56, layer: L.siding, color: 0x9a9a90, trim: [0xd9d4c8], cornice: [['corniceVictorian', 1]], parapet: 0.5,
    bays: 0.9, bayKinds: ['bayAngled', 'bayAngled', 'bayRound'], hood: 0.5, belt: 0.6, hvac: 0.05, home: true, clutter: 0.4 }),
  edwardian: R({ bay: 2.9, ww: 0.42, layer: L.plaster, cornice: [['corniceClassic', 0.5], ['corniceVictorian', 0.5]], bays: 0.7, bayKinds: ['bayAngled', 'bayRound', 'baySquare'],
    escape: 0.55, balcony: 0.15, ac: 0.08, clutter: 0.8, hood: 0.2, belt: 0.6, pilaster: 0.2, tank: 0.12, hvac: 0.5 }),
  stucco: R({ floor: 3.1, ww: 0.5, wh: 0.46, cornice: [['corniceSimple', 0.6], ['', 0.4]], bays: 0.45, escape: 0.3, balcony: 0.35, ac: 0.08, clutter: 0.7, hvac: 0.2, home: true }),
  medit: R({ floor: 3.2, ww: 0.42, wh: 0.5, color: 0xd0c4ac, cornice: [['eaveTile', 0.85], ['corniceSimple', 0.15]], bays: 0.2, balcony: 0.5, balconyKind: 'juliet', escape: 0.1, clutter: 0.4, hvac: 0.15, home: true }),
  house: R({ floor: 3, bay: 3.4, ww: 0.42, wh: 0.46, layer: L.siding, cornice: [['corniceSimple', 0.5], ['', 0.5]], parapet: 0.5, bays: 0.25, balcony: 0.15, hvac: 0, home: true, clutter: 0.5 }),
  brick: R({ floor: 3.7, ww: 0.44, wh: 0.54, layer: L.brick, color: 0x6a5048, trim: [0xb8ae9c], cornice: [['corniceBrick', 0.6], ['corniceClassic', 0.4]],
    escape: 0.75, balcony: 0.12, ac: 0.18, clutter: 1, belt: 0.6, pilaster: 0.3, tank: 0.3, hvac: 0.8, blade: 0.5 }),
  stone: R({ floor: 3.8, ww: 0.46, wh: 0.56, layer: L.ashlar, color: 0xc0b49c, cornice: [['corniceClassic', 0.9], ['corniceSimple', 0.1]],
    escape: 0.3, balcony: 0.2, ac: 0.08, clutter: 0.4, belt: 0.8, pilaster: 0.5, tank: 0.2, hvac: 0.9, canopy: 0.25, blade: 0.5 }),
  civic: R({ floor: 5, bay: 4, ww: 0.4, wh: 0.6, layer: L.ashlar, color: 0xc8c0b0, cornice: [['corniceClassic', 1]], belt: 1, pilaster: 1, awning: 0.2, blade: 0, canopy: 0.3, hvac: 0.5, clutter: 0 }),
  china: R({ bay: 2.8, ww: 0.46, wh: 0.5, layer: L.plaster, trim: [0x7a2e26, 0x2f5a48],
    cornice: [['eavePagoda', 0.42], ['corniceBrick', 0.18], ['corniceVictorian', 0.15], ['corniceSimple', 0.12], ['corniceClassic', 0.1], ['', 0.03]],
    bays: 0.15, bayKinds: ['baySquare', 'bayAngled'], escape: 0.6, balcony: 0.65, balconyKind: 'balconyChina', ac: 0.2, awning: 0.8, blade: 0.85, canopy: 0, tank: 0.1, hvac: 0.7, clutter: 1.5 }),
  office: R({ floor: 3.8, bay: 3.2, ww: 0.8, wh: 0.5, layer: L.concrete, color: 0xa8a49c, trim: [0x8a8680], cornice: [['', 0.7], ['corniceSimple', 0.3]], parapet: 1,
    ac: 0.03, clutter: 0.3, belt: 0.3, pilaster: 0.3, awning: 0.4, blade: 0.2, canopy: 0.5, hvac: 1 }),
  glass: R({ floor: 4, bay: 1.6, ww: 0.94, wh: 0.8, layer: L.galv, color: 0x6f8494, trim: [0x8a8e92], cornice: [['', 1]], parapet: 1, belt: 0, awning: 0.15, blade: 0.05, canopy: 0.6, hvac: 1, clutter: 0 }),
  modern: R({ bay: 3.4, ww: 0.62, wh: 0.62, layer: L.concrete, color: 0xa8a8a4, trim: [0x3e4246], cornice: [['', 1]], parapet: 1,
    balcony: 0.7, balconyKind: 'balconyModern', belt: 0.1, clutter: 0.15, awning: 0.4, blade: 0.3, canopy: 0.5, hvac: 0.8 }),
  industrial: R({ floor: 4.5, bay: 4.5, ww: 0.6, wh: 0.3, layer: L.concrete, color: 0x9a968e, trim: [0x5c5c5a], cornice: [['', 0.8], ['corniceBrick', 0.2]], parapet: 0.9,
    ac: 0.06, clutter: 1, belt: 0.1, pilaster: 0.3, awning: 0.3, blade: 0.2, canopy: 0.4, hvac: 0.8, tank: 0.1 }),
  garage: R({ floor: 3, bay: 6, ww: 0.9, wh: 0.5, layer: L.concrete, color: 0x9c9890, trim: [0x8a8680], cornice: [['', 1]], parapet: 1, belt: 0, awning: 0, blade: 1, canopy: 0, hvac: 0, clutter: 0.3 }),
};

const ALIAS: [RegExp, Family][] = [
  [/victor|queen|italianate|row/, 'victorian'], [/edward/, 'edwardian'], [/china|pagoda/, 'china'], [/medit|spanish|mission/, 'medit'],
  [/civic|classic|beaux|govern/, 'civic'], [/garage|parking/, 'garage'], [/indust|ware|shed|factory|loft/, 'industrial'],
  [/glass|curtain|tower|sky/, 'glass'], [/modern|condo|contemp/, 'modern'], [/office|concrete|brutal|commercial|midrise/, 'office'],
  [/stone|terra|deco|masonry/, 'stone'], [/brick/, 'brick'], [/stucco|plaster|apart|flats/, 'stucco'], [/house|presidio|home|resid|wood/, 'house'],
];

export function familyOf(b: Info): Family {
  const s = (b.style ?? '').toLowerCase();
  for (const [re, f] of ALIAS) if (re.test(s)) return f;
  const h = b.topY - b.baseY;
  if (b.surface === 'glass') return 'glass';
  if (b.surface === 'brick') return 'brick';
  if (b.surface === 'wood') return h > 7 ? 'victorian' : 'house';
  if (b.surface === 'metal') return 'industrial';
  return h > 45 ? 'office' : h > 14 ? 'edwardian' : 'stucco';
}

export interface Flavor { signs: number; awnings: number; awningCols: number[]; bays: number; escapes: number; solar: number; decks: number; cjk: boolean; hotels: number; tanks: number; clutter: number }

const AWN = [0x6a3430, 0x34463a, 0x303a4a, 0x3a3836, 0x84704a, 0x5a4044, 0x7a7a70, 0xa89c84];
const FLAVORS: [RegExp, Partial<Flavor>][] = [
  [/china/, { signs: 1.2, awnings: 1.1, cjk: true, clutter: 1.3, awningCols: [0x8a3a30, 0x3a5a46, 0x9a7c44, 0x7a3a34, 0x3a4a62, 0xa89c84, 0x6a4a3a] }],
  [/japan/, { signs: 1.4, awningCols: [0x2a3450, 0x7a2e2a, 0x3a3a3a] }],
  [/north.?beach|telegraph/, { signs: 1.4, awnings: 1.3, clutter: 1.2, awningCols: [0x36483a, 0x6e3a32, 0xa8a08c, 0x44564a] }],
  [/tenderloin|union/, { signs: 1.4, hotels: 2.5, escapes: 1.3, tanks: 1.5, clutter: 1.3 }],
  [/fidi|financ|embarcadero|rincon|downtown/, { signs: 0.6, awnings: 0.8, clutter: 0.6, awningCols: [0x2e3034, 0x28344c, 0x3a4a40, 0x5a2a28] }],
  [/soma|south of market|dogpatch|bayview|hunters/, { signs: 0.8, tanks: 1.6, decks: 1.4 }],
  [/mission.?bay|south.?beach/, { decks: 2, solar: 1.5, signs: 0.6 }],
  [/mission|castro|haight|hayes|bernal|noe/, { signs: 1.3, awnings: 1.3, bays: 1.2, decks: 1.5, clutter: 1.1, awningCols: [0x7a4636, 0x3a5656, 0x8e7644, 0x5a445a, 0x42563e] }],
  [/wharf|fisherman|marina/, { signs: 1.3, awnings: 1.2, awningCols: [0x2a4464, 0x7a2e2a, 0xb8b0a0] }],
  [/nob|russian|pacific|western|cow/, { bays: 1.2, escapes: 1.2, hotels: 1.4 }],
  [/sunset|richmond|parkside|excelsior|ingleside|outer/, { solar: 1.8, bays: 1.1 }],
];

export function flavorOf(name: string): Flavor {
  const f: Flavor = { signs: 1, awnings: 1, awningCols: AWN, bays: 1, escapes: 1, solar: 1, decks: 1, cjk: false, hotels: 1, tanks: 1, clutter: 1 };
  const s = name.toLowerCase();
  for (const [re, o] of FLAVORS) if (re.test(s)) return { ...f, ...o };
  return f;
}
