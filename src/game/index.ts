import type { GameContext, GameModule, GameSystem, PowerPack, PowerSystem } from '@/contracts';
import { Game } from './game';
import { Powers } from './powers';

export function createPowerSystem(ctx: GameContext, packs: PowerPack[]): PowerSystem & GameModule { return new Powers(ctx, packs); }
export function createGame(ctx: GameContext): GameSystem & GameModule { return new Game(ctx); }
export { Game, Powers };
