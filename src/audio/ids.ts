// Local copy so the synthesis worker and Node tools need no contract import.
export const POWER_IDS = ['strength', 'flight', 'speed', 'earth', 'telekinesis', 'gravity', 'shadow', 'energy', 'fire', 'ice', 'lightning', 'radiation'] as const;
export const TYPE_FAMILY: Record<string, string> = { physical: 'physical', kinetic: 'kinetic', force: 'force', fire: 'fire', cold: 'ice', electric: 'lightning', energy: 'energy', shadow: 'shadow', radiation: 'radiation' };
