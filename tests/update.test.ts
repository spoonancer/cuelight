import { readFileSync } from 'node:fs'
import { CHANGES } from '../shared/changes.ts'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { installClaude, installedClaude } from '../server/claude-setup.ts'
import { newer, readFeed } from '../shared/update.ts'

test('only a higher plain version counts as newer', () => {
  assert.ok(newer('0.2.0', '0.1.9')); assert.ok(newer('0.1.10', '0.1.9')); assert.ok(newer('1.0.0', '0.99.99'))
  for (const v of ['0.1.0', '0.0.9', '', 'x', '9.9', '9.9.9-beta']) assert.equal(newer(v, '0.1.0'), false, v)
})
test('the published list gives the version and each file', () => {
  const f = readFeed('version: 0.2.0\nfiles:\n  - url: Cuelight-0.2.0-mac-arm64.dmg\n    sha512: abc+/==\n    size: 123\npath: x\nsha512: abc\n')
  assert.deepEqual(f, { version: '0.2.0', files: [{ name: 'Cuelight-0.2.0-mac-arm64.dmg', sha512: 'abc+/==', size: 123 }] })
  assert.deepEqual(readFeed('<html>'), { version: '', files: [] })
  assert.deepEqual(readFeed('version: 1.0.0\nfiles:\n  - url: ../../evil.dmg\n    sha512: a\n    size: 1\n').files, [])
})
test('Claude Code is downloaded once, and only used when it matches', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cue-setup-')), exe = process.platform === 'win32' ? 'claude.exe' : 'claude'
  mkdirSync(path.join(dir, 'package')); writeFileSync(path.join(dir, 'package', 'README.md'), 'hello'); const body = Buffer.alloc(3_000_001, 'claude'); writeFileSync(path.join(dir, 'package', exe), body)
  execFileSync('tar', ['-czf', 'p.tgz', 'package'], { cwd: dir }); const tgz = await readFile(path.join(dir, 'p.tgz'))
  const server = http.createServer((_, res) => res.writeHead(200, { 'content-length': tgz.length }).end(tgz)); await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok))
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/x.tgz`, source = path.join(dir, 'claude.json'), integrity = 'sha512-' + createHash('sha512').update(tgz).digest('base64')
  process.env.CUELIGHT_CLAUDE_HOME = path.join(dir, 'home'); process.env.CUELIGHT_CLAUDE_SOURCE = source
  try {
    await writeFile(source, JSON.stringify({ version: '1.2.3', url, integrity: 'sha512-wrong' }))
    await assert.rejects(installClaude(() => {}), /did not match/); assert.equal(installedClaude(), null)
    await writeFile(source, JSON.stringify({ version: '1.2.3', url, integrity }))
    await installClaude(() => {}); const f = installedClaude()!
    assert.ok(body.equals(await readFile(f))); if (process.platform !== 'win32') assert.ok((await stat(f)).mode & 0o100)
  } finally { server.close(); await rm(dir, { recursive: true, force: true }) }
})

test('a test version is offered the finished one, and nothing older', () => {
  assert.ok(newer('0.3.0', '0.3.0-beta.1')); assert.ok(newer('0.3.1', '0.3.0-beta.1')); assert.ok(!newer('0.2.2', '0.3.0-beta.1')); assert.ok(!newer('0.3.0-beta.2', '0.3.0-beta.1')); assert.ok(!newer('0.3.0', '0.3.0'))
})

test('the update log covers this version, newest first', () => {
  const now = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version, all = CHANGES.map(c => c.version)
  assert.ok(all.includes(now), `add ${now} to shared/changes.ts`); assert.equal(new Set(all).size, all.length)
  for (const c of CHANGES) { assert.match(c.date, /^\d{4}-\d\d-\d\d$/); assert.ok([c.added, c.fixed, c.notes].some(x => x?.length), c.version) }
  assert.deepEqual(all, [...all].sort((a, b) => newer(a.replace(/-.*/, ''), b.replace(/-.*/, '')) ? -1 : newer(b.replace(/-.*/, ''), a.replace(/-.*/, '')) ? 1 : +(b.split('beta.')[1] ?? 1e6) - +(a.split('beta.')[1] ?? 1e6)))
})
