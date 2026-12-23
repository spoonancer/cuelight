import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, X } from 'lucide-react'
import type { Asset } from '../../shared/schema.ts'
import { ChatGPTSignIn, Gauge } from './assistant.tsx'
import { placeAsset, post, useGpt, useView } from './client.ts'
import { mediaUrl, player } from './player.ts'

export const openImage = () => dispatchEvent(new CustomEvent('image'))
const SHAPES = [['wide', 'Wide'], ['tall', 'Tall'], ['square', 'Square']] as const

export function ImageDialog({ close }: { close: () => void }) {
  const g = useGpt(), { width: W, height: H } = useView()!.project.settings, ref = useRef<HTMLDialogElement>(null)
  const [prompt, setPrompt] = useState(''), [shape, setShape] = useState<string>(W === H ? 'square' : W > H ? 'wide' : 'tall'), [transparent, setTransparent] = useState(false), [made, setMade] = useState<Asset | null>(null), [error, setError] = useState('')
  useEffect(() => { player.pause(); ref.current!.showModal() }, [])
  const make = async () => { setError(''); setMade(null); try { setMade(await post<Asset>('/api/image', { prompt, shape, transparent })) } catch (e) { setError((e as Error).message) } }
  return <dialog ref={ref} className="image" onClose={close}><div className="sheet"><header><h2>Create an image</h2><button className="icon" aria-label="Close" onClick={() => ref.current!.close()}><X /></button></header>
    {g?.account !== 'plan' ? <div className="gate"><ChatGPTSignIn /></div> : <>
      <label className="field"><span>What should it show?</span><textarea autoFocus rows={4} maxLength={4000} placeholder="A crowded newsroom at midnight, warm desk lamps, 35mm film look" value={prompt} onChange={e => setPrompt(e.target.value)} /></label>
      <fieldset><label className="field"><span>Shape</span><select value={shape} onChange={e => setShape(e.target.value)}>{SHAPES.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
        <label className="check"><input type="checkbox" checked={transparent} onChange={e => setTransparent(e.target.checked)} />Transparent background</label></fieldset>
      {made && <div className="result"><img alt={made.name} src={mediaUrl(made.file)} /></div>}
      {error && <p className="bad" role="alert">{error}</p>}
      <Gauge s={g} />
      <div className="go"><p className="hint" role="status">{g.imaging ? 'This takes a minute or two. You can close this and keep editing.' : made ? 'Saved in Files.' : 'Uses about 3 to 5 times as much of your plan as a message.'}</p>
        {made && <button className="primary" onClick={() => { void placeAsset(made, player.time); ref.current!.close() }}>Add to video</button>}
        <button className={made ? '' : 'primary'} disabled={g.imaging || !prompt.trim()} onClick={make}>{g.imaging && <LoaderCircle className="spin" />}{g.imaging ? 'Creating' : made ? 'Create another' : 'Create image'}</button></div></>}
  </div></dialog>
}
