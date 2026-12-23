// Stands in for OpenAI's servers, so OpenAI's real engine can be tested with no account and no internet.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { createCanvas } from '@napi-rs/canvas'

/** An unsigned, made-up sign-in that is only good for this stand-in. */
export function fakeSignIn(home: string, plan = 'plus') {
  const b = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url'), now = Math.floor(Date.now() / 1000)
  const jwt = `${b({ alg: 'none', typ: 'JWT' })}.${b({ email: 'test@example.com', iat: now, exp: now + 864000, 'https://api.openai.com/auth': { chatgpt_plan_type: plan, chatgpt_account_id: 'acc', chatgpt_user_id: 'user', user_id: 'user' } })}.x`
  mkdirSync(home, { recursive: true })
  writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', OPENAI_API_KEY: null, tokens: { id_token: jwt, access_token: jwt, refresh_token: 'r', account_id: 'acc' }, last_refresh: new Date().toISOString() }), { mode: 0o600 })
}
export async function fakeOpenAI(port = 0) {
  const seen: { url: string; body: any }[] = [], now = () => Math.floor(Date.now() / 1000)
  const set = { used: 12, credits: false, plan: 'plus', slow: false, usage: true, code: '' }
  const png = createCanvas(320, 180); png.getContext('2d').fillRect(0, 0, 320, 180)
  const picture = (await png.encode('png')).toString('base64')
  // The engine only talks HTTPS, so this makes a certificate that nothing but the test's own engine is told to trust.
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cuelight-cert-')), at = (f: string) => path.join(dir, f), cert = at('ca.pem'), ssl = (...a: string[]) => execFileSync('openssl', a, { stdio: 'ignore', cwd: dir })
  writeFileSync(at('ca.cnf'), '[req]\ndistinguished_name=d\nx509_extensions=v\nprompt=no\n[d]\nCN=Cuelight test authority\n[v]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\nsubjectKeyIdentifier=hash\n')
  writeFileSync(at('leaf.cnf'), '[req]\ndistinguished_name=d\nprompt=no\n[d]\nCN=127.0.0.1\n[v]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\n')
  ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '2', '-config', 'ca.cnf', '-keyout', 'ca.key', '-out', 'ca.pem')
  ssl('req', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-config', 'leaf.cnf', '-keyout', 'leaf.key', '-out', 'leaf.csr')
  ssl('x509', '-req', '-sha256', '-days', '2', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-extfile', 'leaf.cnf', '-extensions', 'v', '-out', 'leaf.pem')
  const server = https.createServer({ cert: readFileSync(at('leaf.pem')), key: readFileSync(at('leaf.key')) }, async (q, r) => {
    const parts: Buffer[] = []; for await (const d of q) parts.push(d)
    let raw = Buffer.concat(parts); if (q.headers['content-encoding'] === 'zstd') raw = zstdDecompressSync(raw)
    const url = q.url!, json = (o: object, code = 200) => { r.writeHead(code, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)) }
    let body: any = null; try { body = JSON.parse(raw.toString()) } catch { /* none */ }
    seen.push({ url, body })
    if (url.includes('/accounts/check')) return json({ accounts: [{ id: 'acc', structure: 'personal', plan_type: set.plan, workspace_backend_origin: `https://127.0.0.1:${(server.address() as { port: number }).port}`, account_routing_override: 'NO_CONSTRAINT' }], default_account_id: 'acc', account_ordering: ['acc'] })
    if (url.endsWith('/wham/usage')) return set.usage ? json({ plan_type: set.plan, rate_limit: { allowed: set.used < 100, limit_reached: set.used >= 100, primary_window: { used_percent: set.used, limit_window_seconds: 18000, reset_after_seconds: 9000, reset_at: now() + 9000 }, secondary_window: { used_percent: 34, limit_window_seconds: 604800, reset_after_seconds: 90000, reset_at: now() + 90000 } }, credits: { has_credits: set.credits, unlimited: false, balance: set.credits ? '20' : '0' } }) : json({}, 500)
    if (url.endsWith('/images/generations')) return json({ created: now(), data: [{ b64_json: picture }], background: 'opaque', quality: 'auto', size: '1536x1024' })
    if (!url.endsWith('/responses') || q.method !== 'POST') return json({}, 404)
    r.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const say = (o: { type: string; [k: string]: unknown }) => r.write(`event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`), id = `r${seen.length}`
    say({ type: 'response.created', response: { id } })
    if (set.slow) return
    const text = JSON.stringify(body.input), done = body.input.at(-1)?.type?.endsWith('call_output'), image = /You make one image/.test(text)
    const code = set.code ? set.code : image ? 'const x = await tools.image_gen__imagegen({prompt: "a red apple"}); text("ok")' : 'text(await tools.mcp__cuelight__edit_project({label: "Add a title", edits: [{op: "add_layer", layer: {id: "from-gpt", type: "text", text: "Hi"}}]}))'
    if (/You design sounds/.test(JSON.stringify(body)) && !done) { const m = { type: 'message', role: 'assistant', id: 'm' + id }; say({ type: 'response.output_item.added', output_index: 0, item: { ...m, content: [] } }); say({ type: 'response.output_item.done', output_index: 0, item: { ...m, content: [{ type: 'output_text', text: '{"name":"Soft bell","recipe":{"parts":[{"freq":660,"seconds":1,"fmRatio":3.5}]}}' }] } }) }
    else if (done) { const m = { type: 'message', role: 'assistant', id: 'm' + id }; say({ type: 'response.output_item.added', output_index: 0, item: { ...m, content: [] } }); for (const delta of ['The title ', 'is on screen.']) say({ type: 'response.output_text.delta', item_id: m.id, output_index: 0, content_index: 0, delta }); say({ type: 'response.output_item.done', output_index: 0, item: { ...m, content: [{ type: 'output_text', text: 'The title is on screen.' }] } }) }
    else say({ type: 'response.output_item.done', output_index: 0, item: { type: 'custom_tool_call', id: 'k' + id, call_id: 'c' + id, name: 'exec', namespace: 'functions', input: code } })
    say({ type: 'response.completed', response: { id, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } }); r.end()
  })
  await new Promise<void>(ok => server.listen(port, '127.0.0.1', ok))
  return { url: `https://127.0.0.1:${(server.address() as { port: number }).port}`, seen, set, cert, close: () => new Promise(ok => { rmSync(dir, { recursive: true, force: true }); server.closeAllConnections(); server.close(ok) }) }
}
if (process.argv[1] === import.meta.filename) { if (process.argv[3]) fakeSignIn(process.argv[3]); const f = await fakeOpenAI(Number(process.argv[2]) || 4997); console.log(f.url, f.cert) }
