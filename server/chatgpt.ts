import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { stepLabel } from '../shared/steps.ts'
import { VERSION } from '../shared/version.ts'
import { NOTHING } from './attach.ts'
import { cleanEnv, framed, note, PROMPT, spent, type Ended, type AssistantState, type Context, type Limit, type Message, type ModelInfo, type Part } from './assistant.ts'
import { PORT, ROOT, script } from './paths.ts'

type Json = Record<string, any>
type Reply = { ok: (v: Json) => void; no: (e: Error) => void }

const TRIPLE: Record<string, string> = { 'darwin-arm64': 'aarch64-apple-darwin', 'darwin-x64': 'x86_64-apple-darwin', 'win32-x64': 'x86_64-pc-windows-msvc', 'win32-arm64': 'aarch64-pc-windows-msvc', 'linux-x64': 'x86_64-unknown-linux-musl', 'linux-arm64': 'aarch64-unknown-linux-musl' }
function findCodex(): string | null {
  const here = `${process.platform}-${process.arch}`, exe = process.platform === 'win32' ? 'codex.exe' : 'codex'
  return [process.env.CUELIGHT_CODEX, path.join(ROOT, 'node_modules', '@openai', `codex-${here}`, 'vendor', TRIPLE[here] ?? '', 'bin', exe)].find(f => f && existsSync(f)) ?? null
}
/** Its own folder, so a separate Codex on this computer keeps its own sign-in and settings. */
const HOME = process.env.CUELIGHT_CHATGPT_HOME ?? path.join(os.homedir(), '.cuelight', 'chatgpt')
/** Only the tests set this, and only this computer is accepted. */
const LOCAL = /^https:\/\/127\.0\.0\.1:\d+$/.test(process.env.CUELIGHT_OPENAI ?? '') ? process.env.CUELIGHT_OPENAI! : ''

/** Plans where every request is billed by use, so there is no included usage to stay inside. */
const METERED = new Set(['self_serve_business_usage_based', 'enterprise_cbp_usage_based', 'hc_consumption'])
const PLANS: Record<string, string> = { free: 'Free', go: 'Go', plus: 'Plus', pro: 'Pro', prolite: 'Pro', promax: 'Pro', team: 'Team', business: 'Business', enterprise: 'Enterprise', edu: 'Edu' }
// Everything that could read files, run commands, browse or start more agents is off.
const OFF = ['shell_tool', 'apps', 'plugins', 'remote_plugin', 'plugin_sharing', 'multi_agent', 'view_image', 'in_app_browser', 'shell_snapshot', 'goals', 'sleep_tool']
const SET = ['web_search="disabled"', 'agents.enabled=false', 'skills.bundled.enabled=false', 'skills.include_instructions=false', 'analytics.enabled=false', 'feedback.enabled=false', 'check_for_update_on_startup=false', 'history.persistence="none"', 'project_doc_max_bytes=0']

export class Refused extends Error { kind: 'limit' | 'credits' | 'error'; constructor(kind: 'limit' | 'credits' | 'error', text: string) { super(text); this.kind = kind } }

/** The person's own ChatGPT plan, through OpenAI's Codex engine built into the app. API keys are never accepted. */
export class ChatGPT {
  state: AssistantState & { imaging: boolean } = { account: 'checking', detail: '', busy: false, signingIn: false, model: '', messages: [], notice: null, usage: null, models: [], effort: '', imaging: false }
  #tell: () => void
  #open: (url: string) => void
  #child: ChildProcess | null = null
  #starting: Promise<void> | null = null
  #waiting = new Map<number, Reply>()
  #threads = new Map<string, (method: string, p: Json) => void>()
  #n = 0
  #thread = ''
  #turn = ''
  #run = 0
  /** Turns that were stopped. Their last messages can arrive after the next request has begun, and don't belong to it. */
  #old = new Set<string>()
  #login = ''
  #plan = ''
  constructor(tell: () => void, open: (url: string) => void) { this.#tell = tell; this.#open = open }
  #set(patch: Partial<ChatGPT['state']>) { this.state = { ...this.state, ...patch }; this.#tell() }
  get connected() { return this.state.account === 'plan' }

  #start() {
    return this.#starting ??= (async () => {
      const exe = findCodex()
      if (!exe) throw new Error('The ChatGPT engine is missing. Reinstall Cuelight.')
      await mkdir(HOME, { recursive: true, mode: 0o700 })
      const work = path.join(os.tmpdir(), `cuelight-chatgpt-${PORT}`); await mkdir(work, { recursive: true })
      const set = [...SET, `cli_auth_credentials_store="${LOCAL ? 'file' : 'auto'}"`, ...(LOCAL ? [`chatgpt_base_url="${LOCAL}/backend-api"`, `openai_base_url="${LOCAL}/v1"`] : [])]
      const { CLAUDE_CONFIG_DIR: _, DISABLE_AUTOUPDATER: __, MCP_TOOL_TIMEOUT: ___, ...env } = cleanEnv() as NodeJS.ProcessEnv
      const child = this.#child = spawn(exe, ['app-server', '--forced-login-method', 'chatgpt', ...OFF.flatMap(f => ['--disable', f]), ...set.flatMap(c => ['-c', c])], { cwd: work, env: { ...env, CODEX_HOME: HOME, ...(LOCAL && process.env.CODEX_CA_CERTIFICATE ? { CODEX_CA_CERTIFICATE: process.env.CODEX_CA_CERTIFICATE } : {}) }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
      child.stdin!.on('error', () => {}); child.stderr!.resume()
      const gone = () => {
        if (this.#child !== child) return
        this.#child = null; this.#starting = null; this.#thread = ''
        for (const w of this.#waiting.values()) w.no(new Error('The ChatGPT engine stopped. Try again.'))
        this.#waiting.clear()
        for (const f of [...this.#threads.values()]) f('gone', {})
      }
      child.on('error', gone); child.on('close', gone)
      createInterface({ input: child.stdout! }).on('line', line => { try { this.#hear(JSON.parse(line)) } catch { /* not a message */ } })
      await this.#call('initialize', { clientInfo: { name: 'cuelight', title: 'Cuelight', version: VERSION }, capabilities: { experimentalApi: true, requestAttestation: false } })
      child.stdin!.write('{"method":"initialized"}\n')
    // One that didn't answer is ended, or the next try would leave two of them running.
    })().catch(e => { this.#starting = null; this.#child?.kill(); throw e })
  }
  #call(method: string, params: Json = {}, wait = 45000) {
    return new Promise<Json>((ok, no) => {
      const child = this.#child, id = ++this.#n
      if (!child) return no(new Error('The ChatGPT engine is not running.'))
      const timer = setTimeout(() => { this.#waiting.delete(id); no(new Error('ChatGPT took too long to answer. Try again.')) }, wait)
      this.#waiting.set(id, { ok: v => { clearTimeout(timer); ok(v) }, no: e => { clearTimeout(timer); no(e) } })
      child.stdin!.write(JSON.stringify({ id, method, params }) + '\n')
    })
  }
  #hear(m: Json) {
    // Questions such as approvals: nothing Cuelight allows ever needs one.
    if (m.method && m.id !== undefined) { this.#child?.stdin!.write(JSON.stringify({ id: m.id, error: { code: -32601, message: 'Not available in Cuelight' } }) + '\n'); return }
    if (m.id !== undefined) { const w = this.#waiting.get(m.id); this.#waiting.delete(m.id); if (m.error) w?.no(new Error(String(m.error.message ?? 'ChatGPT reported a problem.'))); else w?.ok(m.result ?? {}); return }
    const p: Json = m.params ?? {}
    if (m.method === 'account/login/completed') {
      if (p.loginId && p.loginId !== this.#login) return
      this.#login = ''; this.#set({ signingIn: false, ...(p.success ? {} : { detail: 'Sign-in was not finished. Try again when you are ready.' }) }); if (p.success) void this.check()
    } else if (m.method === 'account/rateLimits/updated') {
      const r: Json = p.rateLimits ?? {}
      if ((r.limitId ?? 'codex') === 'codex' && (r.primary || r.secondary)) { this.#gauge(r); const why = this.#over(r, null); if (why) for (const f of [...this.#threads.values()]) f('over', { why }) }
    } else if (p.threadId && !this.#old.has(p.turnId ?? p.turn?.id)) this.#threads.get(p.threadId)?.(m.method, p)
  }

  async check(): Promise<boolean> {
    if (!findCodex()) { this.#set({ account: 'missing', detail: '' }); return false }
    let a: Json | null
    try { await this.#start(); a = (await this.#call('account/read', { refreshToken: false })).account ?? null }
    catch (e) { this.#set({ account: 'out', detail: `Could not check your sign-in: ${(e as Error).message}` }); return false }
    if (!a) { this.#set({ account: 'out', usage: null }); return false }
    this.#plan = String(a.planType ?? '')
    if (a.type !== 'chatgpt' || METERED.has(this.#plan)) { this.#set({ account: 'other', detail: '' }); return false }
    const first = !this.connected
    this.#set({ account: 'plan', detail: PLANS[this.#plan] ?? '', signingIn: false })
    if (first || !this.state.models.length) void this.#models()
    if (first) void this.readUsage()
    return true
  }
  async #models() {
    try {
      const { data } = await this.#call('model/list', {})
      // "ultra" and "persistent" start extra agents, which Cuelight keeps off.
      const models = (data as Json[]).filter(m => !m.hidden).map((m): ModelInfo => ({ id: m.model, label: m.displayName, levels: (m.supportedReasoningEfforts as Json[]).map(e => String(e.reasoningEffort)).filter(e => e !== 'ultra' && e !== 'persistent'), standard: m.defaultReasoningEffort }))
      const top = (data as Json[]).find(m => m.isDefault)?.model
      this.#set({ models: models.sort((a, b) => Number(b.id === top) - Number(a.id === top)) })
    } catch { /* tried again at the next check */ }
  }
  async signIn() {
    await this.#start()
    const r = await this.#call('account/login/start', { type: 'chatgpt' }), url = new URL(String(r.authUrl))
    if (url.protocol !== 'https:' || !/(^|\.)(openai|chatgpt)\.com$/.test(url.hostname)) throw new Error('The sign-in address was not one of OpenAI\'s, so it was not opened.')
    this.#login = r.loginId; this.#set({ signingIn: true, detail: '' }); this.#open(url.href)
  }
  async cancelSignIn() { const id = this.#login; this.#login = ''; this.#set({ signingIn: false }); if (id) await this.#call('account/login/cancel', { loginId: id }).catch(() => {}) }
  async signOut() { this.reset(); await this.#start(); await this.#call('account/logout'); this.#set({ account: 'out', detail: '', usage: null }) }

  #gauge(r: Json) {
    const u = { fiveHour: null as Limit | null, weekly: null as Limit | null }
    for (const w of [r.primary, r.secondary]) if (typeof w?.usedPercent === 'number') u[(w.windowDurationMins ?? 300) < 1440 ? 'fiveHour' : 'weekly'] = { percent: Math.min(100, Math.max(0, w.usedPercent)), resetsAt: w.resetsAt ? w.resetsAt * 1000 : null }
    this.#set({ usage: { ...u, at: Date.now(), failed: false } })
  }
  /** Why a request must not go ahead, if it could go past what the plan includes. */
  #over(r: Json, allowed: boolean | null): Refused | null {
    const live = [r.primary, r.secondary].filter(w => typeof w?.usedPercent === 'number' && !(w.resetsAt && w.resetsAt * 1000 < Date.now())), top = live.sort((a, b) => b.usedPercent - a.usedPercent)[0]
    const when = top?.resetsAt ? ` It resets ${new Date(top.resetsAt * 1000).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.` : ''
    if (allowed === false || r.rateLimitReachedType || top?.usedPercent >= 100) return new Refused('limit', `You've reached your ChatGPT plan's limit.${when} Your project is saved and you can keep editing by hand.`)
    if ((r.credits?.hasCredits || r.credits?.unlimited) && top?.usedPercent >= 95) return new Refused('credits', `Paused close to your ChatGPT plan's limit, because your account also has paid credits that could be used next.${when}`)
    return null
  }
  async #limits() {
    const r = await this.#call('account/rateLimits/read'), s: Json = r.rateLimitsByLimitId?.codex ?? r.rateLimits ?? {}
    if (!s.primary && !s.secondary && r.ordinaryUsageAllowed !== true) throw new Error('no limits')
    this.#gauge(s); return this.#over(s, r.ordinaryUsageAllowed ?? null)
  }
  #reading = false
  async readUsage(wait = 60000) {
    if (!this.connected || this.#reading || Date.now() - (this.state.usage?.at ?? 0) < wait) return
    this.#reading = true
    try { await this.#limits() } catch { this.#set({ usage: { fiveHour: null, weekly: null, ...this.state.usage, at: this.state.usage?.at ?? 0, failed: true } }) } finally { this.#reading = false }
  }
  /** Nothing is sent unless there is included usage left, and that has been confirmed. */
  async #ready() {
    if (!await this.check()) throw new Refused('error', 'Connect your ChatGPT account first, under Settings > Assistant.')
    const why = await this.#limits().catch(() => new Refused('error', 'Your ChatGPT plan\'s usage could not be read, so nothing was sent. Try again in a moment.'))
    if (why) throw why
  }

  choose(model: string, effort: string) { this.#set({ model, effort }) }
  #model() { const m = this.state.models.find(m => m.id === this.state.model) ?? this.state.models[0]; return { model: m?.id, effort: m?.levels.includes(this.state.effort) ? this.state.effort : m?.standard } }
  #settle(state: 'done' | 'failed') { return this.state.messages.map(m => ({ ...m, parts: m.parts.map(p => p.kind === 'step' && p.step.state === 'running' ? { ...p, step: { ...p.step, state } } : p) })) }
  reset() { this.stop(); this.#thread = ''; this.#set({ messages: [], notice: null }) }
  stop() {
    this.#run++
    if (this.#turn) this.#old.add(this.#turn)
    if (this.#thread && this.#turn) void this.#call('turn/interrupt', { threadId: this.#thread, turnId: this.#turn }).catch(() => {})
    this.#turn = ''; this.#threads.get(this.#thread)?.('stopped', {}); this.#threads.delete(this.#thread)
    if (this.state.busy) this.#set({ busy: false, messages: this.#settle('failed') })
  }
  close() { this.stop(); const c = this.#child; this.#child = null; this.#starting = null; c?.stdin?.end(); if (c) setTimeout(() => c.kill(), 1500).unref() }
  #begin(instructions: string, may: 'edit' | 'draw' | 'talk') {
    const { model } = this.#model(), work = path.join(os.tmpdir(), `cuelight-chatgpt-${PORT}`)
    return this.#call('thread/start', { model, cwd: work, approvalPolicy: 'never', sandbox: 'read-only', environments: [], ephemeral: true, baseInstructions: instructions,
      config: { 'features.image_generation': may === 'draw', ...(may !== 'edit' ? {} : { 'mcp_servers.cuelight': { command: process.execPath, args: [script('mcp')], env: { CUELIGHT_PORT: String(PORT), CUELIGHT_ASSISTANT: '1', ELECTRON_RUN_AS_NODE: '1' }, startup_timeout_sec: 30, tool_timeout_sec: 86400, default_tools_approval_mode: 'approve', disabled_tools: ['import_file'] } }) } }).then(r => String(r.thread.id))
  }

  ended: Ended = 'stopped'
  async send(text: string, at: Context, quiet = '', files = NOTHING) {
    if (!text.trim() || this.state.busy) return
    this.ended = 'stopped'
    const run = ++this.#run, alive = () => run === this.#run, reply: Message = { id: randomUUID(), role: 'assistant', parts: quiet ? [note(quiet)] : [] }
    this.#set({ busy: true, notice: null, messages: [...this.state.messages, ...(quiet ? [] : [{ id: randomUUID(), role: 'you' as const, parts: [...files.shown.map(file => ({ kind: 'file' as const, file })), { kind: 'text' as const, text }] }]), reply] })
    const update = (parts: Part[]) => { reply.parts = parts; this.#set({ messages: this.state.messages.map(m => m.id === reply.id ? { ...m, parts } : m) }) }
    const fail = (kind: 'limit' | 'credits' | 'error', why: string) => { if (!alive()) return; this.stop(); this.ended = 'failed'; this.#set({ notice: { kind, text: why } }) }
    try {
      await this.#ready(); if (!alive()) return
      const thread = this.#thread ||= await this.#begin(PROMPT, 'edit')
      if (!alive()) return
      let writing = ''
      const spoken = new Set<string>()
      const append = (id: string, s: string) => { const last = reply.parts.at(-1); update(last?.kind === 'text' && writing === id ? [...reply.parts.slice(0, -1), { kind: 'text', text: last.text + s }] : [...reply.parts, { kind: 'text', text: s }]); writing = id; spoken.add(id) }
      const finished = new Promise<void>(ok => this.#threads.set(thread, (method, p) => {
        if (!alive()) return ok()
        const i: Json = p.item ?? {}
        if (method === 'item/agentMessage/delta') append(p.itemId, p.delta)
        else if (method === 'item/completed' && i.type === 'agentMessage') { if (!spoken.has(i.id) && i.text) append(i.id, i.text) }
        else if (method === 'item/started' && i.type === 'mcpToolCall') { writing = ''; update([...reply.parts, { kind: 'step', step: { id: i.id, label: stepLabel(i.tool, i.arguments ?? {}), state: 'running' } }]) }
        else if (method === 'item/completed' && i.type === 'mcpToolCall') update(reply.parts.map(x => x.kind === 'step' && x.step.id === i.id ? { kind: 'step', step: { ...x.step, label: x.step.label + spent(i.result?.content), state: i.status === 'completed' && !i.error && !i.result?.isError ? 'done' : 'failed' } } : x))
        else if (method === 'over') { fail(p.why.kind, p.why.message); ok() }
        else if (method === 'gone') { fail('error', 'The ChatGPT engine stopped. Try again.'); ok() }
        else if (method === 'turn/completed') { this.#turn = ''; const e = p.turn?.error; if (p.turn?.status === 'failed') fail(/usageLimit/i.test(JSON.stringify(e?.codexErrorInfo ?? '')) ? 'limit' : 'error', String(e?.message || 'ChatGPT stopped before finishing. Try again.')); ok() }
      }))
      const r = await this.#call('turn/start', { threadId: thread, input: [...files.images.map(path => ({ type: 'localImage', path })), { type: 'text', text: framed(files.note + text, at), text_elements: [] }], ...this.#model() })
      if (!alive()) { this.#old.add(r.turn.id); void this.#call('turn/interrupt', { threadId: thread, turnId: r.turn.id }).catch(() => {}); return }
      this.#turn = r.turn.id
      await finished
      if (!alive()) return
      this.#threads.delete(thread); this.#turn = ''
      this.ended = 'done'; this.#set({ busy: false, messages: this.#settle('done') }); void this.readUsage(0)
    } catch (e) { fail(e instanceof Refused ? e.kind : 'error', (e as Error).message) }
  }

  /** One question and its answer, apart from the conversation in the panel and without any tools. */
  async quick(system: string, text: string): Promise<string> {
    await this.#ready()
    const thread = await this.#begin(system, 'talk'); let said = '', turn = ''
    return await new Promise<string>((ok, no) => {
      const timer = setTimeout(() => end(new Refused('error', 'ChatGPT took too long, so Cuelight stopped waiting.')), 300000)
      const end = (e: Error | null) => { clearTimeout(timer); if (e) no(e); else ok(said) }
      this.#threads.set(thread, (method, p) => {
        if (method === 'item/completed' && p.item?.type === 'agentMessage') said = p.item.text
        else if (method === 'over') end(p.why)
        else if (method === 'gone') end(new Error('The ChatGPT engine stopped. Try again.'))
        else if (method === 'turn/completed') { turn = ''; end(p.turn?.status === 'failed' ? new Refused('error', String(p.turn.error?.message || 'ChatGPT stopped before finishing. Try again.')) : null) }
      })
      this.#call('turn/start', { threadId: thread, input: [{ type: 'text', text, text_elements: [] }], ...this.#model() }).then(r => { turn = r.turn.id }, end)
    }).finally(() => { this.#threads.delete(thread); if (turn) void this.#call('turn/interrupt', { threadId: thread, turnId: turn }).catch(() => {}); void this.readUsage(0) })
  }

  /** Makes one picture and returns the file. The conversation in the panel is not involved. */
  async image(prompt: string, o: { shape: 'wide' | 'tall' | 'square'; transparent: boolean }): Promise<string> {
    if (this.state.imaging) throw new Refused('error', 'An image is already being made. Wait for it to finish.')
    this.#set({ imaging: true })
    try {
      await this.#ready()
      if (this.#plan === 'free') throw new Refused('error', 'OpenAI does not include image generation here on the Free plan. It needs a paid ChatGPT plan.')
      const shape = { wide: 'a wide landscape image, about 16:9', tall: 'a tall portrait image, about 9:16', square: 'a square image' }[o.shape]
      const thread = await this.#begin('You make one image and nothing else. Call the image generation tool exactly once with the description you are given, unchanged apart from the shape and background asked for. Do not retry, and do not make variations. If it cannot be made, say why in one short sentence.', 'draw')
      let said = '', turn = ''
      const file = await new Promise<string>((ok, no) => {
        const timer = setTimeout(() => no(new Refused('error', 'The image took too long, so Cuelight stopped waiting.')), 480000)
        const end = (e: Error | null, f = '') => { clearTimeout(timer); if (e) no(e); else ok(f) }
        this.#threads.set(thread, (method, p) => {
          const i: Json = p.item ?? {}
          if (method === 'item/completed' && i.type === 'imageGeneration') {
            if (i.savedPath && existsSync(i.savedPath)) end(null, i.savedPath)
            else if (i.result) void mkdtemp(path.join(os.tmpdir(), 'cuelight-image-')).then(async d => { const f = path.join(d, 'image.png'); await writeFile(f, Buffer.from(i.result, 'base64')); end(null, f) }).catch(end)
            else end(new Refused(/limit/i.test(JSON.stringify(i.failure ?? '')) ? 'limit' : 'error', i.failure?.message || 'ChatGPT could not make that image. Try describing it differently.'))
          } else if (method === 'item/completed' && i.type === 'agentMessage') said = i.text
          else if (method === 'over') end(p.why)
          else if (method === 'gone') end(new Error('The ChatGPT engine stopped. Try again.'))
          else if (method === 'turn/completed') end(new Refused('error', p.turn?.error?.message || said || 'ChatGPT did not make an image. Try describing it differently.'))
        })
        this.#call('turn/start', { threadId: thread, input: [{ type: 'text', text: `Make ${shape}${o.transparent ? ' with a transparent background' : ''}:\n\n${prompt}`, text_elements: [] }], ...this.#model(), effort: 'low' }).then(r => { turn = r.turn.id }, end)
      }).finally(() => { this.#threads.delete(thread); if (turn) void this.#call('turn/interrupt', { threadId: thread, turnId: turn }).catch(() => {}) })
      return file
    } finally { this.#set({ imaging: false }); void this.readUsage(0) }
  }
}
