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

type Out = (StepChunk | Mark)[]
type Spoken = Extract<Norm, { k: 'text' | 'thinking' | 'tool' }>
type EventOf<K extends Norm['k']> = K extends 'text' | 'thinking' | 'tool' ? Spoken : Extract<Norm, { k: K }>
type Handler<K extends Norm['k']> = (s: RunState, c: RunPorts, event: EventOf<K>) => Out
type Handlers = { [K in Norm['k']]: Handler<K> }

const onMessage: Handler<'message'> = (s) => {
  s.writer.message()
  return []
}

const onSession: Handler<'session'> = (s, _c, event) => {
  s.issued = event.id
  s.latest = event.id
  return []
}

const onModel: Handler<'model'> = (s, _c, event) => {
  s.answeredBy = event.name
  return []
}

const onUsage: Handler<'usage'> = (s, _c, event) => {
  Object.assign(s.last, event.usage)
  s.error = ''
  return []
}

const onSteered: Handler<'steered'> = (s) => {
  s.steered += 1
  return []
}

const onInterrupted: Handler<'interrupted'> = (s, c) => {
  c.interrupted()
  return closeOpen(s, 'interrupted')
}

const onAsk: Handler<'ask'> = (s, _c, event) => {
  s.asks.push(event.ask)
  return []
}

const onQuestionClosed: Handler<'question-closed'> = (_s, _c, event) => [{ kind: 'question-closed', id: event.id }]

const onQuestion: Handler<'question'> = (s, c, event) => [
  s.writer.call(event.question.id, { kind: 'question', title: event.question.message, question: event.question }, usageOf(s, c.name)),
]

const onNotice: Handler<'notice'> = (s, _c, event) => {
  s.notices.push(event.t)
  return []
}

const onError: Handler<'error'> = (s, c, event) => {
  s.error = `${c.name}'s model call failed: ${event.message}`
  return []
}

const onUnfinished: Handler<'unfinished'> = (s, c, event) => {
  s.error = `${c.name} did not finish: ${event.why}.`
  return []
}

const onLost: Handler<'lost'> = (s) => {
  s.lost = true
  return []
}

const onText: Handler<'text'> = (s, _c, event) => [s.writer.text(event.t)]

const onThinking: Handler<'thinking'> = (s, _c, event) => [s.writer.thinking(event.t)]

const onCall: Handler<'call'> = (s, c, event) => {
  s.open.set(event.id, event.title)
  if (event.kind === 'compact') s.compacting.add(event.id)
  const input = { kind: event.kind, title: event.title, ...(event.path ? { path: event.path } : {}) }
  return [s.writer.call(event.id, input, usageOf(s, c.name))]
}

const onPlan: Handler<'plan'> = (s, c, event) => s.writer.plan(event.entries, usageOf(s, c.name))

const onCalled: Handler<'called'> = (s, _c, event) => {
  if (!s.open.delete(event.id)) return []
  if (s.compacting.has(event.id) && !event.failed) s.compacted = true
  return [{ kind: 'call-end', id: event.id, output: event.output, failed: event.failed }]
}

const onRouted: (s: RunState, c: RunPorts, event: Extract<Norm, { k: 'child' | 'of' }>) => Out = (s, c, event) => {
  const marks = c.route(event)
  if (marks.length > 0) s.writer.boundary()
  return marks
}

const onTold: Handler<'told'> = (s, _c, event) => s.writer.told(event.t)

const onTool: Handler<'tool'> = (s, _c, event) => [s.writer.say(event.t)]

const handlers: Handlers = {
  message: onMessage,
  session: onSession,
  model: onModel,
  text: onText,
  thinking: onThinking,
  tool: onTool,
  call: onCall,
  called: onCalled,
  plan: onPlan,
  usage: onUsage,
  steered: onSteered,
  error: onError,
  unfinished: onUnfinished,
  lost: onLost,
  notice: onNotice,
  interrupted: onInterrupted,
  ask: onAsk,
  question: onQuestion,
  'question-closed': onQuestionClosed,
  child: onRouted,
  of: onRouted,
  told: onTold,
}

export function take(s: RunState, c: RunPorts, event: Norm): Out {
  const handle = handlers[event.k] as (s: RunState, c: RunPorts, event: Norm) => Out
  return handle(s, c, event)
}
