/** The models that can run on this computer, and what the editor needs to know about them. */
export type Role = 'listen' | 'write'
export type LocalModel = { id: string; role: Role; name: string; about: string; file: string; url: string; size: number; sha256: string; /** Roughly how much it takes while loaded. */ memory: number }
const GB = 1e9, hf = (repo: string, rev: string, file: string) => `https://huggingface.co/${repo}/resolve/${rev}/${file}`, WHISPER = '5359861c739e955e79d9a303bcbc70fb988958b1'
/** Pinned to an exact file, so what is downloaded is what was tested. Only models whose licenses (MIT and Apache 2.0) allow any use. */
export const LOCAL_MODELS: LocalModel[] = [
  { id: 'whisper-turbo', role: 'listen', name: 'Whisper large v3 turbo', about: 'Turns speech into words for captions', file: 'ggml-large-v3-turbo-q5_0.bin', url: hf('ggerganov/whisper.cpp', WHISPER, 'ggml-large-v3-turbo-q5_0.bin'), size: 574041195, sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2', memory: 1.2 * GB },
  { id: 'whisper-small', role: 'listen', name: 'Whisper small', about: 'Smaller, for older computers. Mishears more', file: 'ggml-small-q5_1.bin', url: hf('ggerganov/whisper.cpp', WHISPER, 'ggml-small-q5_1.bin'), size: 190085487, sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb', memory: 0.6 * GB },
  { id: 'qwen3-4b', role: 'write', name: 'Qwen3 4B', about: 'Small text jobs, such as chapters and cleaning up a transcript', file: 'Qwen3-4B-Q4_K_M.gguf', url: hf('Qwen/Qwen3-4B-GGUF', 'bc640142c66e1fdd12af0bd68f40445458f3869b', 'Qwen3-4B-Q4_K_M.gguf'), size: 2497280256, sha256: '7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5', memory: 3.4 * GB },
  { id: 'qwen3-8b', role: 'write', name: 'Qwen3 8B', about: 'The same jobs, done better. Needs more memory', file: 'Qwen3-8B-Q4_K_M.gguf', url: hf('Qwen/Qwen3-8B-GGUF', '7c41481f57cb95916b40956ab2f0b139b296d974', 'Qwen3-8B-Q4_K_M.gguf'), size: 5027783488, sha256: 'd98cdcbd03e17ce47681435b5150e34c1417f50b5c0019dd560e4882c5745785', memory: 6.2 * GB },
]
export type LocalState = {
  /** percent is set while a model is being downloaded. part is how much of it an earlier download left. */
  models: { id: string; ready: boolean; percent: number | null; part: number; fits: boolean; best: boolean }[]
  /** The one in memory right now, and what it is doing. */
  loaded: string | null; job: { label: string; percent: number | null } | null
}
/** The one used for a job: the person's choice if it is there, then the best one for this computer, then any. */
export function modelFor(s: LocalState, role: Role, chosen: string) {
  const list = LOCAL_MODELS.filter(m => m.role === role), of = (id: string) => s.models.find(m => m.id === id)
  return list.find(m => m.id === chosen && of(m.id)?.ready) ?? list.find(m => of(m.id)?.ready && of(m.id)?.best) ?? list.find(m => of(m.id)?.ready) ?? null
}
