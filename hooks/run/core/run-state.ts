import type { Ask, Norm } from '../../harness/core/norm'
import type { Totals } from './report'
import type { StepChunk, StepUsage } from './step'
import type { Mark } from './steps'
import { StepWriter } from './writer'

export type RunState = {
  readonly writer: StepWriter
  issued?: string
  latest: string | undefined
  answeredBy: string
  readonly notices: string[]
  error: string
  lost: boolean
  steered: number
  readonly compacting: Set<string>
  compacted: boolean
  readonly asks: Ask[]
  readonly open: Map<string, string>
  readonly last: Totals
}

export type RunPorts = {
  readonly name: string
  interrupted(): void
  route(event: Extract<Norm, { k: 'child' | 'of' }>): Mark[]
}

export function runState(block: number, session: string | undefined): RunState {
  return {
    writer: new StepWriter(block),
    latest: session,
    answeredBy: '',
    notices: [],
    error: '',
    lost: false,
    steered: 0,
    compacting: new Set(),
    compacted: false,
    asks: [],
    open: new Map(),
    last: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
  }
}

const usageOf = (s: RunState, name: string): StepUsage => ({
  model: s.answeredBy || name,
  input_tokens: s.last.input,
  output_tokens: s.last.output,
  cache_read_input_tokens: s.last.cacheRead,
  cache_creation_input_tokens: s.last.cacheWrite,
})

export function closeOpen(s: RunState, why: string): Mark[] {
  const marks = [...s.open.keys()].map((id): Mark => ({ kind: 'call-end', id, output: why, failed: true }))
  s.open.clear()
  return marks
}

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: over the limit when it was set; #97
export function take(s: RunState, c: RunPorts, event: Norm): (StepChunk | Mark)[] {
  switch (event.k) {
    case 'message':
      s.writer.message()
      return []
    case 'session':
      s.issued = event.id
      s.latest = event.id
      return []
    case 'model':
      s.answeredBy = event.name
      return []
    case 'usage':
      Object.assign(s.last, event.usage)
      s.error = ''
      return []
    case 'steered':
      s.steered += 1
      return []
    case 'interrupted':
      c.interrupted()
      return closeOpen(s, 'interrupted')
    case 'ask':
      s.asks.push(event.ask)
      return []
    case 'question-closed':
      return [{ kind: 'question-closed', id: event.id }]
    case 'question':
      return [
        s.writer.call(event.question.id, { kind: 'question', title: event.question.message, question: event.question }, usageOf(s, c.name)),
      ]
    case 'notice':
      s.notices.push(event.t)
      return []
    case 'error':
      s.error = `${c.name}'s model call failed: ${event.message}`
      return []
    case 'unfinished':
      s.error = `${c.name} did not finish: ${event.why}.`
      return []
    case 'lost':
      s.lost = true
      return []
    case 'text':
      return [s.writer.text(event.t)]
    case 'thinking':
      return [s.writer.thinking(event.t)]
    case 'call': {
      s.open.set(event.id, event.title)
      if (event.kind === 'compact') s.compacting.add(event.id)
      const input = { kind: event.kind, title: event.title, ...(event.path ? { path: event.path } : {}) }
      return [s.writer.call(event.id, input, usageOf(s, c.name))]
    }
    case 'plan':
      return s.writer.plan(event.entries, usageOf(s, c.name))
    case 'called':
      if (!s.open.delete(event.id)) return []
      if (s.compacting.has(event.id) && !event.failed) s.compacted = true
      return [{ kind: 'call-end', id: event.id, output: event.output, failed: event.failed }]
    case 'child':
    case 'of': {
      const marks = c.route(event)
      if (marks.length > 0) s.writer.boundary()
      return marks
    }
    case 'told':
      return s.writer.told(event.t)
    case 'tool':
      return [s.writer.say(event.t)]
    default: {
      const unreachable: never = event
      return unreachable
    }
  }
}
