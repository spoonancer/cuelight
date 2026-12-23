export function seeded(n: number): () => number
export function painter(code: Record<string, any>, makeCanvas: (w: number, h: number) => any, asset: (name: string) => any): (job: Record<string, unknown>) => Promise<any>
