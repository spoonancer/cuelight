/* eslint-disable */
type Message = Record<string, unknown>
export function connectCuelight(post: (m: Message) => void): { cuelight: Record<string, unknown>; take: (m: Message) => void }
export function serveCall(code: Record<string, any>, m: { call: number; kind: string; name: string; input?: unknown }, cuelight: unknown, post: (m: Message) => void): Promise<void>
