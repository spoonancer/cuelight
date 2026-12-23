// Lets another AI app use Cuelight: node scripts/connect.ts [claude | cursor | vscode | windsurf | gemini | lmstudio]
import path from 'node:path'
import { connectApp, node } from '../server/connect.ts'
import { ROOT } from '../server/paths.ts'

const entry = { command: node(), args: [path.join(ROOT, 'server', 'mcp.ts')] }
const { done, failed } = await connectApp(process.argv[2] ?? 'claude', entry)
for (const f of done) console.log(`Added Cuelight to ${f}`)
for (const f of failed) { console.error(`${f} is not valid JSON, so it was left alone. Fix it, then run this again.`); process.exitCode = 1 }
console.log(`\nNow quit that app completely and open it again. Keep Cuelight running while you use it.\nRun this again if you move the Cuelight folder.\n\nFor Claude Code instead, run:\nclaude mcp add cuelight --scope user -- "${entry.command}" "${entry.args[0]}"`)
