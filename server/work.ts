import { randomUUID } from 'node:crypto'

export type Task = { text: string; state: 'todo' | 'doing' | 'done' }
export type Question = { id: string; text: string; options: { label: string; detail: string }[]; many: boolean }

/** What the assistant is in the middle of: its own list of steps, and a question it is waiting on. */
export class Work {
  tasks: Task[] = []
  question: Question | null = null
  request = ''
  #reply: ((text: string) => void) | null = null
  #tell: () => void
  constructor(tell: () => void) { this.#tell = tell }
  get left() { return this.tasks.filter(t => t.state !== 'done') }
  get done() { return this.tasks.length - this.left.length }

  /** Starts a new request, and returns what the last one left unfinished. */
  begin(request: string) { const left = this.left.map(t => t.text); this.drop(); this.tasks = []; this.request = request; this.#tell(); return left }
  setTasks(tasks: Task[]) { this.tasks = tasks; this.#tell() }
  clear() { this.drop(); this.tasks = []; this.request = ''; this.#tell() }
  ask(q: Omit<Question, 'id'>): Promise<string> {
    this.drop('The user has not answered. Another question replaced this one.')
    return new Promise(ok => { this.question = { ...q, id: randomUUID() }; this.#reply = ok; this.#tell() })
  }
  answer(id: string, text: string) { if (this.question?.id !== id) return false; this.#end(`The user answered: ${text}`); return true }
  drop(why = 'The user stopped this request without answering.') { if (this.question) this.#end(why) }
  #end(text: string) { const f = this.#reply; this.question = null; this.#reply = null; this.#tell(); f?.(text) }

  /** Sent when a reply ended, or was cut off, before the list was finished. */
  nudge(cut: boolean) {
    return `<cuelight>${cut ? 'Your last reply was cut off before the work was finished.' : 'You ended your reply, but your list still has unfinished steps.'} The user's request was: ${JSON.stringify(this.request)}
Steps left: ${this.left.map(t => t.text).join('; ') || 'not listed'}
Look at the project as it is now, then carry on from there and finish. Don't start over or repeat work that is already in the project. Keep set_tasks up to date, and mark a step done if it turns out not to be needed. If only the user can decide something, call ask_user.</cuelight>`
  }
}
