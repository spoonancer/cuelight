// Stands in for ElevenLabs: same addresses and answers, real sound files, no account and no credits.
import http from 'node:http'
import { run } from '../server/ffmpeg.ts'

export const GOOD_KEY = 'sk_test_0123456789abcdefWXYZ'
export async function fakeElevenLabs(port = 0) {
  const seen: { url: string; body: any; key: string }[] = [], state = { used: 1000, limit: 10000, busy: 0, active: 0, most: 0, rate: 25, deny: '', wait: 40 }
  const mp3 = async (seconds: number) => (await run(['-f', 'lavfi', '-i', `sine=frequency=660:duration=${seconds}`, '-af', 'adelay=300:all=1', '-c:a', 'libmp3lame', '-f', 'mp3', '-'])).stdout
  const server = http.createServer(async (req, res) => {
    let data = ''; for await (const d of req) data += d
    const url = req.url!.split('?')[0], body = data ? JSON.parse(data) : null, key = String(req.headers['xi-api-key'])
    seen.push({ url, body, key })
    const json = (code: number, o: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
    if (key !== GOOD_KEY) return json(401, { detail: { status: 'invalid_api_key', message: `Invalid API key ${key}` } })
    if (state.deny && url.includes(state.deny)) return json(401, { detail: { status: 'missing_permissions', message: 'The API key you used is missing the permission' } })
    if (url === '/v1/models') return json(200, [['eleven_v4', 'Eleven v4', 1, 100000], ['eleven_v4_turbo', 'Eleven v4 Turbo', 0.5, 100000], ['eleven_v3', 'Eleven v3', 1, 5000]].map(([model_id, name, m, max]) => ({ model_id, name, can_do_text_to_speech: true, maximum_text_length_per_request: max, model_rates: { character_cost_multiplier: m, cost_discount_multiplier: 1 } })).concat([{ model_id: 'eleven_voice_changer_v2', name: 'Changer', can_do_text_to_speech: false } as never]))
    if (url === '/v1/user/subscription') return json(200, { tier: 'creator', character_count: state.used, character_limit: state.limit, next_character_count_reset_unix: 1799000000 })
    if (url === '/v2/voices') {
      const page = req.url!.includes('next_page_token')
      return json(200, { has_more: !page, next_page_token: page ? null : 'p2', voices: (page ? [['v3', 'Moss', 'male', 'old', 'scottish', 'gravelly']] : [['v1', 'Juniper', 'female', 'young', 'american', 'warm'], ['v2', 'Harlan', 'male', 'middle_aged', 'british', 'narration']]).map(([voice_id, name, gender, age, accent, descriptive]) => ({ voice_id, name, labels: { gender, age, accent, descriptive }, preview_url: 'https://example.com/preview.mp3' })) })
    }
    if (state.busy > 0) { state.busy--; return json(429, { detail: { status: 'too_many_concurrent_requests', message: 'Busy' } }) }
    state.most = Math.max(state.most, ++state.active)
    await new Promise(r => setTimeout(r, state.wait)); state.active--
    const speech = url.startsWith('/v1/text-to-speech/'), music = url === '/v1/music', seconds = speech ? [...body.text].length / 15 : music ? body.music_length_ms / 1000 : body.duration_seconds ?? 2
    if (/fail please/.test(body.text ?? '')) return json(400, { detail: { message: `Bad prompt for ${key}` } })
    const cost = Math.round(speech ? [...body.text].length * (body.model_id.includes('turbo') ? 0.5 : 1) : music ? seconds * 15 : seconds * state.rate)
    state.used += cost
    res.writeHead(200, { 'content-type': 'audio/mpeg', 'character-cost': String(cost) }); res.end(await mp3(seconds))
  })
  await new Promise<void>(r => server.listen(port, '127.0.0.1', r))
  return { seen, state, url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => new Promise(r => { server.close(r); server.closeAllConnections() }) }
}
// Run directly to try the Sound window by hand: node tests/fake-elevenlabs.ts 4998
if (process.argv[1]?.endsWith('fake-elevenlabs.ts')) console.log((await fakeElevenLabs(Number(process.argv[2]) || 0)).url)
