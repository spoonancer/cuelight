// Runs one model on this computer. It is a program of its own, so ending it is certain to give all of its memory back.
import { readFile } from 'node:fs/promises'
import { quietParts, wordsFrom } from '../shared/words.ts'

export type Tool = { name: string; description: string; params: object }
export type Ask = { do: 'listen'; file: string; language: string } | { do: 'write'; system: string; text: string; schema?: object; most: number } | { do: 'chat'; system: string; history: { you: string; me: string }[]; text: string; tools: Tool[] }
type Asked = Ask & { id: number }
const [role, model] = process.argv.slice(2), tell = (m: object) => { process.send?.(m) }
const answers = new Map<number, (v: unknown) => void>()
let calls = 0

async function listener() {
  const { initWhisper } = await import('@fugood/whisper.node')
  const o = { filePath: model, useGpu: true, useFlashAttn: false, dtwAheadsPreset: /turbo/.test(model) ? 'large-v3-turbo' as const : 'small' as const }
  // Without a graphics driver that has Vulkan, the plain version still works, only slower.
  const w = process.platform === 'win32' ? await initWhisper(o, 'vulkan').catch(() => initWhisper({ ...o, useGpu: false })) : await initWhisper(o)
  return async (a: Asked) => {
    if (a.do !== 'listen') throw new Error('This model only listens.')
    const pcm = await readFile(a.file), step = 160, levels: number[] = []
    for (let i = 0; i + step * 2 <= pcm.length; i += step * 2) { let n = 0; for (let k = 0; k < step; k++) { const v = pcm.readInt16LE(i + k * 2) / 32768; n += v * v } levels.push(Math.sqrt(n / step)) }
    const r = await w.transcribeData(pcm, { language: a.language || 'auto', includeTokens: true, tokenTimestamps: true, suppressNst: true, temperature: 0, maxContext: 0, onProgress: percent => tell({ id: a.id, percent }) }).promise
    const pieces = r.segments.filter(s => !((s as { noSpeechProb?: number }).noSpeechProb! > 0.6)).flatMap(s => (s.tokens ?? []).filter(t => t.text).map((t, i) => ({ text: t.text, at: (t.tDtw >= 0 ? t.tDtw : t.t1) / 1000, first: i === 0 })))
    return { language: r.language ?? a.language, words: wordsFrom(pieces, quietParts(levels, step / 16000), pcm.length / 32000) }
  }
}
async function writer() {
  const { getLlama, LlamaChatSession, LlamaLogLevel, defineChatSessionFunction, QwenChatWrapper } = await import('node-llama-cpp')
  const llama = await getLlama({ build: 'never', skipDownload: true, logLevel: LlamaLogLevel.error }), m = await llama.loadModel({ modelPath: model })
  const context = await m.createContext({ contextSize: { min: 4096, max: 16384 } }), sequence = context.getSequence()
  const open = (system: string) => new LlamaChatSession({ contextSequence: sequence, systemPrompt: system, chatWrapper: new QwenChatWrapper({ thoughts: 'discourage' }), autoDisposeSequence: false })
  return async (a: Asked) => {
    if (a.do === 'listen') throw new Error('This model can\'t listen.')
    if (a.do === 'write') {
      const s = open(a.system), grammar = a.schema ? await llama.createGrammarForJsonSchema(a.schema as never) : undefined
      const out = await s.prompt(a.text, { grammar, maxTokens: a.most, temperature: 0.2, budgets: { thoughtTokens: 0 }, repeatPenalty: { penalty: 1.05 }, onTextChunk: () => tell({ id: a.id, beat: true }) } as never)
      s.dispose(); return grammar ? grammar.parse(out as string) : (out as string).trim()
    }
    const talk = open(a.system)
    talk.setChatHistory([{ type: 'system', text: a.system }, ...a.history.flatMap(h => [{ type: 'user' as const, text: h.you }, { type: 'model' as const, response: [h.me] }])])
    // The rules for a tool call allow blank space at its end, and a small model can go on with that forever.
    let blank = 0; const stuck = new AbortController()
    const functions = Object.fromEntries(a.tools.map(t => [t.name, defineChatSessionFunction({ description: t.description, params: t.params as never, handler: input => new Promise(ok => { const call = ++calls; answers.set(call, ok); tell({ id: a.id, call, name: t.name, input }) }) })]))
    await talk.prompt(a.text, { functions, maxParallelFunctionCalls: 1, signal: stuck.signal, onFunctionCallParamsChunk: (c: { paramsChunk: string }) => { tell({ id: a.id, beat: true }); blank = c.paramsChunk.trim() ? 0 : blank + 1; if (blank > 40) stuck.abort(new Error('The local model got stuck, so it was stopped. Try again, or ask in a simpler way.')) }, maxTokens: 1500, temperature: 0.3, budgets: { thoughtTokens: 0 }, onTextChunk: (text: string) => tell({ id: a.id, text }) } as never)
    talk.dispose(); return ''
  }
}
if (role) {
  const run = await (role === 'listen' ? listener() : writer())
  process.on('message', (a: Asked | { answer: number; value: unknown }) => {
    if ('answer' in a) { answers.get(a.answer)?.(a.value); answers.delete(a.answer); return }
    void run(a).then(value => tell({ id: a.id, value }), e => tell({ id: a.id, error: String(e?.message ?? e) }))
  })
  process.on('disconnect', () => process.exit(0))
  tell({ ready: true })
}
