// Builds the installable app: node scripts/package.ts mac | win
// Add --dir to skip the installer, which is much quicker for testing.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readFileSync } from 'node:fs'
import { chmod, copyFile, cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createCanvas } from '@napi-rs/canvas'
import { build as bundle } from 'esbuild'
import { build, Platform, Arch, type Configuration } from 'electron-builder'
import { FONT_FILES } from '../server/env.ts'
import { ROOT } from '../server/paths.ts'

const target = process.argv[2] ?? (process.platform === 'win32' ? 'win' : 'mac')
const quick = process.argv.includes('--dir')
if (target !== 'mac' && target !== 'win') throw new Error('Choose mac or win.')
const [os, arch] = target === 'mac' ? ['darwin', 'arm64'] : ['win32', 'x64'], exe = target === 'win' ? '.exe' : ''
const at = (...p: string[]) => path.join(ROOT, ...p), OUT = at('build', target), NATIVE = at('build', target + '-native'), CACHE = at('build', 'cache')
const json = (f: string) => JSON.parse(readFileSync(f, 'utf8'))
const pkg = json(at('package.json'))
const sha = async (f: string) => { const h = createHash('sha256'); for await (const d of createReadStream(f)) h.update(d); return h.digest('hex') }

/** A package for the target system, from node_modules when it's this one, otherwise from npm (which checks its integrity). */
async function native(name: string, version: string, folder = name) {
  const local = at('node_modules', folder)
  if (existsSync(path.join(local, 'package.json')) && json(path.join(local, 'package.json')).version === version) return local
  const dir = path.join(CACHE, `${name.replace(/[@/]/g, '_')}-${version}`)
  if (!existsSync(path.join(dir, 'package', 'package.json'))) {
    await mkdir(dir, { recursive: true })
    const npm = process.env.npm_execpath
    const args = ['pack', `${name}@${version}`, '--pack-destination', dir, '--silent']
    if (npm) execFileSync(process.execPath, [npm, ...args], { cwd: dir }); else execFileSync('npm', args, { cwd: dir, shell: process.platform === 'win32' })
    const tgz = (await readdir(dir)).find(f => f.endsWith('.tgz'))!
    execFileSync('tar', ['-xzf', tgz], { cwd: dir }); await rm(path.join(dir, tgz))
  }
  return path.join(dir, 'package')
}
async function ffmpeg() {
  if (os === process.platform && arch === process.arch) return at('node_modules', 'ffmpeg-static', 'ffmpeg' + exe)
  const tag = json(at('node_modules', 'ffmpeg-static', 'package.json'))['ffmpeg-static']['binary-release-tag'], file = path.join(CACHE, `ffmpeg-${tag}-${os}-${arch}${exe}`)
  if (!existsSync(file)) {
    const r = await fetch(`https://github.com/eugeneware/ffmpeg-static/releases/download/${tag}/ffmpeg-${os}-${arch}.gz`)
    if (!r.ok) throw new Error(`ffmpeg download failed: ${r.status}`)
    await mkdir(CACHE, { recursive: true }); await writeFile(file, gunzipSync(Buffer.from(await r.arrayBuffer())))
  }
  return file
}
/** The app icon in each theme's colors. Graphite is the one the installers use. */
const ICONS: Record<string, [string, string, string]> = { graphite: ['#47474b', '#1e1e20', '#6b6b71'], midnight: ['#2c3f7a', '#18223f', '#3b5b8c'], forest: ['#2f5a48', '#12241c', '#4b7a66'], plum: ['#6b3350', '#28121e', '#8a5270'], light: ['#ffffff', '#cfd4e2', '#8f98b3'] }
async function icon(theme: string, file: string, size = 1024) {
  const [from, to, bar] = ICONS[theme], dark = theme === 'light' ? '#23283a' : to
  const c = createCanvas(size, size), x = c.getContext('2d'); x.scale(size / 1024, size / 1024)
  const bg = x.createLinearGradient(150, 100, 874, 924); bg.addColorStop(0, from); bg.addColorStop(1, to)
  x.fillStyle = bg; x.beginPath(); x.roundRect(100, 100, 824, 824, 186); x.fill()
  x.fillStyle = '#f4f4f6'; x.beginPath(); x.roundRect(236, 300, 552, 424, 44); x.fill()
  x.fillStyle = bar; x.beginPath(); x.roundRect(236, 300, 552, 92, [44, 44, 0, 0]); x.fill()
  x.fillStyle = '#ffbe55'; x.beginPath(); x.arc(290, 346, 21, 0, 7); x.fill()
  x.translate(520, 500); x.scale(15, 15); x.beginPath()
  ;[[0, 0], [0, 19], [4.6, 14.8], [7.6, 21.6], [10.6, 20.3], [7.7, 13.6], [14, 13.6]].forEach(([a, b], i) => i ? x.lineTo(a, b) : x.moveTo(a, b)); x.closePath()
  x.lineJoin = 'round'; x.lineWidth = 3; x.strokeStyle = '#ffffff'; x.stroke(); x.fillStyle = dark; x.fill()
  await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, await c.encode('png'))
}

/** Everything a package needs to run, without what only matters while compiling it. */
function closure(name: string) {
  const all = json(at('package-lock.json')).packages as Record<string, { dependencies?: Record<string, string>; optional?: boolean }>, found = new Set<string>()
  const add = (n: string, from: string) => {
    let base = from, key = ''
    for (;;) { key = `${base ? base + '/' : ''}node_modules/${n}`; if (all[key]) break; if (!base) throw new Error(`${n} is not installed.`); base = base.includes('/node_modules/') ? base.slice(0, base.lastIndexOf('/node_modules/')) : '' }
    if (found.has(key)) return
    found.add(key); for (const d of Object.keys(all[key].dependencies ?? {})) add(d, key)
  }
  add(name, ''); return [...found]
}
const UNUSED = /\.(d\.[cm]?ts|map|ts|tsbuildinfo)$|\/(?!licen[sc]e|notice)[^/]*\.(md|markdown)$|\/node-llama-cpp\/(llama\/(?!(binariesGithubRelease|llama\.cpp\.info)\.json)|templates\/)|\/@fugood\/whisper\.node\/(src|scripts|CMakeLists\.txt)/i
await Promise.all([OUT, NATIVE].map(d => rm(d, { recursive: true, force: true })))
await Promise.all(['server', 'bin', 'web', 'desktop', 'fonts'].map(d => mkdir(path.join(OUT, d), { recursive: true })))
await mkdir(path.join(NATIVE, '@napi-rs'), { recursive: true })
const v = (n: string) => json(at('node_modules', n, 'package.json')).version as string
const triple = target === 'mac' ? 'aarch64-apple-darwin' : 'x86_64-pc-windows-msvc'
const [codex, canvas, ff] = await Promise.all([native('@openai/codex', `${v('@openai/codex')}-${os}-${arch}`, `@openai/codex-${os}-${arch}`), native(`@napi-rs/canvas-${os}-${arch}${target === 'win' ? '-msvc' : ''}`, v('@napi-rs/canvas')), ffmpeg(), icon('graphite', at('build', target + '-icon.png')), ...Object.keys(ICONS).map(t => icon(t, path.join(OUT, 'desktop', 'icons', t + '.png'), 512))])
// Vulkan runs on NVIDIA and AMD cards alike. The plain copies are for computers without a usable card.
const LOCAL: [string, string][] = target === 'mac' ? [['@fugood/node-whisper-darwin-arm64', v('@fugood/whisper.node')], ['@node-llama-cpp/mac-arm64-metal', v('node-llama-cpp')]]
  : [['@fugood/node-whisper-win32-x64', v('@fugood/whisper.node')], ['@fugood/node-whisper-win32-x64-vulkan', v('@fugood/whisper.node')], ['@node-llama-cpp/win-x64', v('node-llama-cpp')], ['@node-llama-cpp/win-x64-vulkan', v('node-llama-cpp')]]
const localParts: string[] = []
for (const [n, version] of LOCAL) localParts.push(await native(n, version))
const engine = json(at('package-lock.json')).packages[`node_modules/@anthropic-ai/claude-code-${os}-${arch}`]
if (!engine?.integrity) throw new Error('package-lock.json has no fingerprint for Claude Code.')
const ENGINE = ['codex-package.json', `bin/codex${exe}`, `bin/codex-code-mode-host${exe}`]
const common = { bundle: true, platform: 'node' as const, format: 'esm' as const, target: 'node24', outExtension: { '.js': '.mjs' }, external: ['@napi-rs/canvas', 'electron', 'ffmpeg-static', 'node-llama-cpp', '@fugood/whisper.node'], logLevel: 'warning' as const,
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } }
await Promise.all([
  bundle({ ...common, entryPoints: ['index', 'export-worker', 'mcp', 'local-worker', 'plugin-host'].map(f => at('server', f + '.ts')), outdir: path.join(OUT, 'server') }),
  bundle({ ...common, entryPoints: [at('desktop', 'main.ts')], outdir: path.join(OUT, 'desktop') }),
  cp(at('web', 'dist'), path.join(OUT, 'web', 'dist'), { recursive: true }),
  cp(at('node_modules', '@napi-rs', 'canvas'), path.join(NATIVE, '@napi-rs/canvas'), { recursive: true }),
  cp(canvas, path.join(NATIVE, '@napi-rs', `canvas-${os}-${arch}${target === 'win' ? '-msvc' : ''}`), { recursive: true }),
  ...LOCAL.map(([n], i) => cp(localParts[i], path.join(NATIVE, n), { recursive: true })),
  ...Object.values(FONT_FILES).map(async f => { await mkdir(path.dirname(path.join(OUT, 'fonts', f)), { recursive: true }); await copyFile(at('node_modules', f), path.join(OUT, 'fonts', f)) }),
  copyFile(ff, path.join(OUT, 'bin', 'ffmpeg' + exe)).then(() => chmod(path.join(OUT, 'bin', 'ffmpeg' + exe), 0o755)),
  // Claude Code itself is left out: see server/claude-setup.ts.
  writeFile(path.join(OUT, 'bin', 'claude.json'), JSON.stringify({ version: engine.version, url: engine.resolved, integrity: engine.integrity })),
  // Only the engine and the helper that runs its tool calls. Its voice, search and sandbox programs are never used here.
  mkdir(path.join(OUT, 'bin', 'codex'), { recursive: true }).then(() => copyFile(at('desktop', 'codex-license.txt'), path.join(OUT, 'bin', 'codex', 'LICENSE.txt'))),
  ...ENGINE.map(async f => { const to = path.join(OUT, 'bin', 'codex', f); await mkdir(path.dirname(to), { recursive: true }); await copyFile(path.join(codex, 'vendor', triple, f), to) }),
  copyFile(at('node_modules', 'ffmpeg-static', 'LICENSE'), path.join(OUT, 'bin', 'ffmpeg-LICENSE.txt')),
  writeFile(path.join(OUT, 'package.json'), JSON.stringify({ name: 'cuelight', productName: 'Cuelight', version: pkg.version, description: pkg.description, author: 'Cuelight', type: 'module', main: 'desktop/main.mjs' })),
])

// Parents before the packages inside them.
for (const k of [...new Set([...closure('node-llama-cpp'), ...closure('@fugood/whisper.node')])].sort((a, b) => a.length - b.length))
  await cp(at(k), path.join(NATIVE, k.slice('node_modules/'.length)), { recursive: true, filter: f => !UNUSED.test(f.replaceAll('\\', '/')) && !(f !== at(k) && path.basename(f) === 'node_modules') })

// Compiled here because it only exists to be loaded by the Mac app.
if (target === 'mac') execFileSync('clang', ['-bundle', '-fobjc-arc', '-O2', '-arch', arch, '-mmacosx-version-min=12.3', '-undefined', 'dynamic_lookup', '-framework', 'ScreenCaptureKit', '-framework', 'Foundation', at('desktop', 'pointer.m'), '-o', path.join(OUT, 'desktop', 'pointer.node')], { stdio: 'inherit' })

const config: Configuration = {
  appId: 'app.cuelight.editor', productName: 'Cuelight', copyright: '', electronVersion: v('electron'), npmRebuild: false, asar: false,
  directories: { app: OUT, output: at('release'), buildResources: at('build') }, files: ['**/*', '!node_modules/**/*'],
  // The packager drops folders with this name, so the drawing library is copied on its own.
  extraResources: [{ from: NATIVE, to: 'app/server/node_modules' }], icon: at('build', target + '-icon.png'), publish: { provider: 'generic', url: 'https://github.com/spoonancer/cuelight/releases/latest/download/' }, compression: 'normal', detectUpdateChannel: false,
  mac: { target: ['dmg'], category: 'public.app-category.video', identity: '-', hardenedRuntime: false, gatekeeperAssess: false,
    // Codex has to stay exactly as OpenAI signed and published it.
    signIgnore: ['/bin/codex/'], extendInfo: { NSMicrophoneUsageDescription: 'Cuelight records your voice for voiceovers and screen recordings.', NSAudioCaptureUsageDescription: 'Cuelight records the computer\'s sound when you turn that on for a screen recording.' } },
  win: { target: ['nsis'] }, nsis: { oneClick: false, allowToChangeInstallationDirectory: true, perMachine: false },
  artifactName: '${productName}-${version}-${os}-${arch}.${ext}',
}
const made = await build({ targets: (target === 'mac' ? Platform.MAC : Platform.WINDOWS).createTarget(quick ? 'dir' : undefined, target === 'mac' ? Arch.arm64 : Arch.x64), config, publish: 'never' })
const unpacked = target === 'mac' ? at('release', 'mac-arm64', 'Cuelight.app', 'Contents', 'Resources', 'app') : at('release', 'win-unpacked', 'resources', 'app')
if (existsSync(path.join(unpacked, 'bin', 'claude' + exe))) throw new Error('Claude Code must not be handed out inside the app.')
for (const f of ENGINE) if (await sha(path.join(unpacked, 'bin', 'codex', f)) !== await sha(path.join(codex, 'vendor', triple, f))) throw new Error('Packaging changed the ChatGPT engine.')
if (existsSync(path.join(unpacked, 'node_modules'))) throw new Error('Development packages ended up in the app.')
for (const [n] of LOCAL) if (!existsSync(path.join(unpacked, 'server/node_modules', n, 'package.json'))) throw new Error(`${n} is missing from the app.`)
if (!existsSync(path.join(unpacked, 'server/node_modules/@napi-rs/canvas/package.json'))) throw new Error('The drawing library is missing from the app.')
// Otherwise the Mac lists this working copy as a second Cuelight.
if (!quick && target === 'mac') await rm(at('release', 'mac-arm64'), { recursive: true, force: true })
console.log(quick ? `Built ${unpacked}` : `Built ${made.filter(f => /\.(dmg|exe)$/.test(f)).join(', ')}`)
