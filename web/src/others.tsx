import { useEffect, useState, useSyncExternalStore } from 'react'
import { Check, Copy, Plug } from 'lucide-react'
import type { AppRow, Entry } from '../../server/connect.ts'
import { chat, notify, post, subscribe } from './client.ts'

/** Lets any AI app that speaks MCP edit here, through the same tools the built-in assistant uses. */
export function OtherApps() {
  const s = useSyncExternalStore(subscribe, chat), [got, setGot] = useState<{ apps: AppRow[]; entry: Entry } | null>(null), [busy, setBusy] = useState('')
  const load = () => fetch('/api/apps').then(r => r.json()).then(setGot).catch(() => {})
  useEffect(() => { void load() }, [])
  const go = async (a: AppRow, remove: boolean) => {
    setBusy(a.id)
    try { await post('/api/apps/connect', { id: a.id, remove }); notify(remove ? `Removed Cuelight from ${a.name}. Restart ${a.name} to finish.` : `Added Cuelight to ${a.name}. Quit ${a.name}, open it again, and ask it to edit your video.`) } catch (e) { notify((e as Error).message, true) }
    setBusy(''); void load()
  }
  const setup = got && JSON.stringify({ mcpServers: { cuelight: got.entry } }, null, 2), here = got?.apps.filter(a => a.found) ?? [], missing = got?.apps.filter(a => !a.found).map(a => a.name) ?? []
  return <div className="gate others">
    <h3>Edit with another AI app</h3>
    <p>Any app that supports MCP can edit your video while Cuelight is open. You talk to it in that app, with that app's own account, and every change shows up here.</p>
    {s?.visitors.map(v => <section key={v.name}><p className="connected"><i className="lamp on" />{v.name} is connected</p>{v.steps.slice(-6).map((x, i) => <div key={i} className="step done"><Check />{x.text}</div>)}</section>)}
    {here.map(a => <div className="approw" key={a.id}><span>{a.name}</span>{a.added ? <><small><Check />Added</small><button disabled={!!busy} onClick={() => go(a, true)}>Remove</button></> : <button className="primary" disabled={!!busy} onClick={() => go(a, false)}><Plug />Connect</button>}</div>)}
    {!!missing.length && <p>Not found on this computer: {missing.join(', ')}.</p>}
    {setup && <details><summary>Set up any other app</summary><p>Paste this into the app's MCP settings, then restart it.</p><pre>{setup}</pre>
      <div className="acts"><button onClick={() => navigator.clipboard.writeText(setup).then(() => notify('Setup copied.'), () => notify('The setup could not be copied.', true))}><Copy />Copy setup</button></div></details>}
  </div>
}
