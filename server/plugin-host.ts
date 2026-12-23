/** The separate program that runs the background code of one plugin. If it crashes or hangs, the editor carries on. */
import { pathToFileURL } from 'node:url'
import { connectCuelight, serveCall } from '../shared/plugin-client.js'

type Message = { start?: string; call?: number; kind?: string; name?: string; input?: unknown }
const say = (m: Record<string, unknown>) => { process.send?.(m) }
const { cuelight, take } = connectCuelight(say)
let code: Record<string, any> | null = null
process.on('message', async (m: Message) => {
  if (m.start) {
    try { code = await import(pathToFileURL(m.start).href); say({ ready: true }); await code!.start?.(cuelight) }
    catch (e) { say({ broken: String((e as Error)?.stack ?? e).slice(0, 1200) }); setTimeout(() => process.exit(1), 100) }
  } else if (m.call) void serveCall(code ?? {}, m as never, cuelight, say)
  else take(m as Record<string, unknown>)
})
process.on('disconnect', () => process.exit(0))
