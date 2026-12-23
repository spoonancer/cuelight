// Stands in for Claude Code in tests: same arguments and messages, no account and no network.
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const args = process.argv.slice(2), dir = process.env.CLAUDE_CONFIG_DIR!, mode = readFileSync(path.join(dir, 'mode'), 'utf8')
const say = (o: object) => console.log(JSON.stringify(o))
if (args[0] === 'auth') {
  say(mode === 'out' ? { loggedIn: false, authMethod: 'none' } : mode === 'key' ? { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' } : { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' })
  process.exit(mode === 'out' ? 1 : 0)
}
if (args.includes('--input-format') && !args.includes('--mcp-config')) {
  const limit = (utilization: number, resets_at: string) => ({ utilization, resets_at })
  const answer = (request_id: string, response: object) => say({ type: 'control_response', response: { subtype: 'success', request_id, response } })
  for await (const line of createInterface({ input: process.stdin })) {
    const ask = JSON.parse(line)
    if (ask.request.subtype === 'initialize') answer(ask.request_id, { models: [{ value: 'default', displayName: 'Default', description: 'Opus 5.6 · Best for everyday work', supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] }, { value: 'haiku', displayName: 'Haiku', description: 'Fast' }, { value: 'claude-opus-4-8', displayName: 'Opus 4.8', description: 'Older', supportedEffortLevels: ['low', 'high'], overflow: true }] })
    else answer(ask.request_id, { rate_limits_available: mode !== 'nousage', rate_limits: mode === 'nousage' ? null : { extra_usage: { is_enabled: mode === 'full' }, five_hour: limit(mode === 'full' ? 97 : 19, '2027-01-02T11:50:00+00:00'), seven_day: limit(52, '2027-01-05T20:00:00+00:00') } })
  }
  process.exit(0)
}
let input = ''; for await (const d of process.stdin.setEncoding('utf8')) input += d
if (!args.includes('--mcp-config')) {
  // A sound for the Sound window. The first answer is wrong when asked for "twice".
  writeFileSync(path.join(dir, 'quick.json'), JSON.stringify({ args, input, env: Object.keys(process.env) }))
  say({ type: 'system', subtype: 'init', session_id: 'aside', apiKeySource: mode === 'sneaky' ? 'ANTHROPIC_API_KEY' : 'none' })
  if (mode === 'limit') say({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1800000000 } })
  if (mode !== 'plan') await new Promise(r => setTimeout(r, 30000))
  const bad = /never/.test(input) || (/twice/.test(input) && !/could not be used/.test(input))
  say({ type: 'result', subtype: 'success', is_error: false, result: bad ? '{"name":"Bad","recipe":{"parts":[{"wave":"piano"}]}}' : '```json\n{"name":"Door knock","recipe":{"parts":[{"freq":160,"seconds":0.2,"repeat":2,"every":0.3}]}}\n```' }); process.exit(0)
}
writeFileSync(path.join(dir, 'seen.json'), JSON.stringify({ args, input, env: Object.keys(process.env) }))
say({ type: 'system', subtype: 'init', session_id: 'session-1', apiKeySource: mode === 'sneaky' ? 'ANTHROPIC_API_KEY' : 'none' })
if (mode === 'plan') say({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.21, resetsAt: 1798890600 } })
if (mode === 'limit') say({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1800000000 } })
if (mode === 'credits') say({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.96, resetsAt: 1900000000, overageEnabled: true } })
if (mode === 'early') say({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.75, resetsAt: 1900000000, overageEnabled: true } })
if (mode === 'nocredits') say({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.99, resetsAt: 1900000000, overageEnabled: false } })
if (mode === 'paying') say({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'seven_day', utilization: 1, resetsAt: 1900000000, isUsingOverage: true } })
if (['credits', 'paying'].includes(mode)) await new Promise(r => setTimeout(r, 700))
if (['sneaky', 'limit', 'slow'].includes(mode)) await new Promise(r => setTimeout(r, 30000))
const { command, args: a, env } = JSON.parse(readFileSync(args[args.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.cuelight
const c = new Client({ name: 'fake', version: '1' }); await c.connect(new StdioClientTransport({ command, args: a, env }))
const delta = (text: string) => say({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } })
const block = () => say({ type: 'stream_event', event: { type: 'content_block_start' } })
if (mode === 'steps') {
  // The first reply stops halfway, the second loses its connection, and the third finishes.
  const file = path.join(dir, 'count'), n = (() => { try { return +readFileSync(file, 'utf8') } catch { return 0 } })() + 1
  writeFileSync(file, String(n)); writeFileSync(path.join(dir, `seen-${n}.txt`), input)
  await c.callTool({ name: 'set_tasks', arguments: { tasks: ['Draw it', 'Place it', 'Check it'].map((text, i) => ({ text, state: i < n ? 'done' : 'todo' })) } })
  block(); delta(`Part ${n}.`)
  if (n === 2) { say({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'Connection closed' }); process.exit(1) }
  say({ type: 'result', subtype: 'success', is_error: false, result: '' }); await c.close(); process.exit(0)
}
if (mode === 'stuck') { await c.callTool({ name: 'set_tasks', arguments: { tasks: [{ text: 'Never', state: 'todo' }] } }); say({ type: 'result', subtype: 'success', is_error: false, result: '' }); await c.close(); process.exit(0) }
if (mode === 'ask') {
  const q = await c.callTool({ name: 'ask_user', arguments: { question: 'Which style?', options: [{ label: 'Dark' }, { label: 'Light', detail: 'Bright and airy' }] } }) as { content: { text: string }[] }
  block(); delta(q.content[0].text); say({ type: 'result', subtype: 'success', is_error: false, result: '' }); await c.close(); process.exit(0)
}
if (mode === 'many') {
  for (const id of ['a', 'b', 'c']) await c.callTool({ name: 'edit_project', arguments: { label: `Add ${id}`, edits: [{ op: 'add_layer', layer: { id: `many-${id}`, type: 'text', text: id } }] } })
  block(); delta('Added three.'); say({ type: 'result', subtype: 'success', is_error: false, result: '' }); await c.close(); process.exit(0)
}
block(); delta('Adding '); delta('a title.')
const edit = { label: 'Add a title', edits: [{ op: 'add_layer', layer: { id: 'from-claude', type: 'text', text: 'Hi' } }] }
say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'mcp__cuelight__edit_project', input: edit }] } })
const r = await c.callTool({ name: 'edit_project', arguments: edit })
say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: !!r.isError }] } })
block(); delta('Done. The title is **on screen**.')
say({ type: 'result', subtype: 'success', is_error: false, result: 'Done.' })
await c.close()
