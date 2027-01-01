// Minimal Node access injected by run.mjs, so these tools typecheck without @types/node.
export const node: { args: string[]; write(path: string, data: Uint8Array | string): void; fail(): void } = (globalThis as any).__audioTool;
export const pcm: (path: string, sr: number, ch: number) => Float32Array[] = (globalThis as any).__audioTool.pcm;
