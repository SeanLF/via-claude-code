// biome-ignore-all lint/style/noExcessiveLinesPerFile: over the limit when it was set; #97
import { cap } from '../../harness/core/events'
import type { Question } from '../../harness/core/norm'
import { advance, oweAt, oweNow, type Reading, reading, take } from './reading'
import { NO_OUTPUT, type StepChunk, type StepResult, type StepUsage, type Timer } from './step'

export type Mark =
  | { kind: 'call-start'; id: string; input: CallInput; usage: StepUsage | null }
  | { kind: 'call-end'; id: string; output: string; failed: boolean }
  | { kind: 'question-closed'; id: string }
  | { kind: 'spawn'; child: string; type: string; title: string; prompt?: string }
  | { kind: 'send'; to: string; summary: string; message: string; question?: string }
export type Send = Extract<Mark, { kind: 'send' }>
export type CallInput = { kind: string; title: string; path?: string; question?: Question }

type Item = StepChunk | Mark
type Life = { k: 'running' } | Ended
type Ended = { k: 'ended'; how: 'finished' | 'stopped' | 'failed'; result: StepResult }
type End = { how: 'finished'; result: StepResult } | { how: 'stopped' } | { how: 'failed'; why: string }

export type Job = {
  readonly turnId: string
  readonly gen: AsyncGenerator<Item, StepResult>
  readonly abort: AbortController
  readonly log: Item[]
  reading: Reading<Mark>
  life: Life
  count: number
  pulling?: Promise<void>
}

export function startJob(turnId: string, run: (signal: AbortSignal) => AsyncGenerator<Item, StepResult>): Job {
  const abort = new AbortController()
  return { turnId, gen: run(abort.signal), abort, log: [], reading: reading(), life: { k: 'running' }, count: 0 }
}

export function jobResult(job: Job): StepResult | undefined {
  return job.life.k === 'ended' ? job.life.result : undefined
}

export function jobRunning(job: Job): boolean {
  return job.life.k === 'running' && !job.abort.signal.aborted
}

export function owe(job: Job, ...marks: Mark[]): void {
  job.reading = oweNow(job.reading, marks)
}

function oweAfterRead(job: Job, mark: Mark): void {
  job.reading = oweAt(job.reading, mark, job.log.length)
}

type Line = { id: string; send: Send; sent?: true }
export type Steps<Handed extends Line = Line> = {
  tool: string
  spawns: Map<string, string>
  jobs: Map<string, Job>
  calls: Map<string, { agentId: string; id: string; input?: CallInput; question?: true }>
  handed: Map<string, Handed[]>
}

export function dropHanded(w: Pick<Steps, 'handed'>, job: Job | undefined, agentId: string, id: string): void {
  const line = w.handed.get(agentId)
  const at = line?.findIndex((h) => h.id === id) ?? -1
  if (line === undefined || at < 0) return
  line.splice(at, 1)
  const [next] = line
  if (next === undefined) w.handed.delete(agentId)
  else if (at === 0 && job !== undefined) oweAfterRead(job, next.send)
}

export const CHILD_CALL = 'toolu_via_child_'
export const STEP_CALL = 'toolu_step_'
export const SEND_CALL = 'toolu_via_send_'

function ended(turnId: string): StepResult {
  return { turnId, index: 0, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
}

const notFollowed = (why: string) => `The harness run could not be followed: ${why}.`

function reason(error: unknown): string {
  let text = ''
  try {
    text = String(error instanceof Error ? error.message : error).trim()
  } catch {}
  return cap(text || 'an error with no message', 300)
}

const endedBefore = (job: Job) =>
  job.life.k === 'ended' && job.life.how === 'failed' ? job.life.result.answer : 'The harness run ended before this call finished.'

type Pulled = 'read' | 'waited' | { readonly failed: string }

function settle(job: Job, end: End): Ended {
  if (job.life.k === 'running') {
    const result =
      end.how === 'finished'
        ? end.result
        : end.how === 'failed'
          ? { ...ended(job.turnId), answer: notFollowed(end.why) }
          : ended(job.turnId)
    job.life = { k: 'ended', how: end.how, result }
  }
  if (end.how !== 'finished') {
    job.abort.abort()
    void job.gen.return(undefined as never).catch(() => {})
  }
  return job.life
}

function over(job: Job): boolean {
  if (job.life.k === 'running' && job.abort.signal.aborted) settle(job, { how: 'stopped' })
  return job.life.k === 'ended'
}

function fail(job: Job, why: string): string {
  return settle(job, { how: 'failed', why }).result.answer
}

function pull(job: Job): Promise<void> {
  job.pulling ??= job.gen.next().then(
    (r) => {
      job.pulling = undefined
      if (r.done) settle(job, { how: 'finished', result: r.value ?? ended(job.turnId) })
      else job.log.push(r.value)
    },
    (error: unknown) => {
      job.pulling = undefined
      if (!over(job)) fail(job, `reading its output failed: ${reason(error)}`)
      throw error
    },
  )
  return job.pulling
}

function pulled(job: Job, wait: () => Promise<void>): Promise<Pulled> {
  return Promise.race([
    pull(job).then(
      () => 'read' as const,
      (error: unknown) => ({ failed: `reading its output failed: ${reason(error)}` }),
    ),
    wait().then(
      () => 'waited' as const,
      (error: unknown) => ({ failed: `the wait for its output failed: ${reason(error)}` }),
    ),
  ])
}

function endOf(log: readonly Item[], id: string): Extract<Mark, { kind: 'call-end' }> | undefined {
  return log.findLast((c): c is Extract<Mark, { kind: 'call-end' }> => c.kind === 'call-end' && c.id === id)
}

function closedAt(log: readonly Item[], id: string, from: number): number {
  return log.findIndex((c, i) => i >= from && c.kind === 'question-closed' && c.id === id)
}

export async function waitStep(w: Steps, agentId: string, turnId: string, after: (wake: () => void) => Timer): Promise<void> {
  const job = w.jobs.get(agentId)
  if (job === undefined || job.turnId !== turnId || !jobRunning(job)) return
  let timer: Timer | undefined
  try {
    await Promise.race([
      pull(job).then(
        () => undefined,
        () => undefined,
      ),
      new Promise<void>((resolve) => {
        timer = after(resolve)
      }),
    ])
  } finally {
    timer?.cancel()
  }
}

export function endJob(w: Steps, agentId: string): void {
  const job = w.jobs.get(agentId)
  if (job === undefined) return
  w.jobs.delete(agentId)
  w.handed.delete(agentId)
  for (const [id, call] of w.calls) if (call.agentId === agentId) w.calls.delete(id)
  job.abort.abort()
  void job.gen.return(undefined as never).catch(() => {})
}

function lend(job: Job, signal: AbortSignal): () => void {
  const forward = () => job.abort.abort()
  if (signal.aborted) forward()
  signal.addEventListener('abort', forward, { once: true })
  return () => signal.removeEventListener('abort', forward)
}

function next(job: Job): Item | undefined {
  const { item, reading } = advance(job.reading, job.log)
  job.reading = reading
  return item
}

type Move = { chunks: StepChunk[]; result?: StepResult }
type Lane = { w: Steps; job: Job; e: Turn; block: (index: number) => number }
type Turn = { turnId: string; index: number; agentId?: string }

const callId = (prefix: string, turnId: string, count: number) => `${prefix}${turnId.replace(/[^A-Za-z0-9_]/g, '_')}_${count}`

type ToolUse = { id: string; name: string; input: unknown; usage: StepUsage | null }

function toolMove(e: Turn, block: number, { id, name, input, usage }: ToolUse): Move {
  return {
    chunks: [
      { kind: 'tool', index: block, id, name },
      { kind: 'input', index: block, json: JSON.stringify(input) },
      { kind: 'stop', stopReason: 'tool_use', usage },
    ],
    result: { turnId: e.turnId, index: e.index, answer: '', toolUses: [{ name, input }], stopReason: 'tool_use', usage },
  }
}

function drained(w: Steps, job: Job, e: Turn): StepResult {
  if (w.jobs.get(e.agentId ?? '') === job) {
    w.jobs.delete(e.agentId ?? '')
    w.handed.delete(e.agentId ?? '')
  }
  return { ...(jobResult(job) ?? ended(e.turnId)), turnId: e.turnId, index: e.index }
}

async function unreadable(job: Job, wait: () => Promise<void>): Promise<string | undefined> {
  const got = await pulled(job, wait)
  return typeof got === 'object' && !over(job) ? fail(job, got.failed) : undefined
}

function sendMove({ w, job, e, block }: Lane, c: Send): Move {
  const head = c.question === undefined ? undefined : w.handed.get(e.agentId ?? '')?.[0]
  if (c.question !== undefined && head?.id !== c.question) return { chunks: [] }
  if (head !== undefined) head.sent = true
  job.count += 1
  const input = { to: c.to, summary: c.summary, message: c.message }
  return toolMove(e, block(-1 - job.count), { id: callId(SEND_CALL, e.turnId, job.count), name: 'SendMessage', input, usage: null })
}

function spawnMove({ w, job, e, block }: Lane, c: Extract<Mark, { kind: 'spawn' }>): Move {
  job.count += 1
  const id = callId(CHILD_CALL, e.turnId, job.count)
  w.spawns.set(id, c.child)
  const input = { description: c.title, prompt: c.prompt || c.title, subagent_type: c.type, run_in_background: true }
  return toolMove(e, block(-1 - job.count), { id, name: 'Agent', input, usage: null })
}

function callStartMove({ w, job, e, block }: Lane, c: Extract<Mark, { kind: 'call-start' }>): Move {
  job.count += 1
  const id = callId(STEP_CALL, e.turnId, job.count)
  w.calls.set(id, { agentId: e.agentId ?? '', id: c.id, input: c.input, ...(c.input.question ? { question: true as const } : {}) })
  return toolMove(e, block(-1 - job.count), { id, name: w.tool, input: c.input, usage: c.usage })
}

function move(lane: Lane, c: Item): Move {
  const { w, job, e, block } = lane
  if (c.kind === 'call-end') return { chunks: [] }
  if (c.kind === 'question-closed') {
    dropHanded(w, job, e.agentId ?? '', c.id)
    return { chunks: [] }
  }
  if (c.kind === 'send') return sendMove(lane, c)
  if (c.kind === 'spawn') return spawnMove(lane, c)
  if (c.kind === 'call-start') return callStartMove(lane, c)
  return { chunks: ['index' in c ? { ...c, index: block(c.index) } : c] }
}

// biome-ignore lint/complexity/useMaxParams: over the limit when it was set; #97
export async function* pump(
  w: Steps,
  job: Job,
  e: Turn,
  signal: AbortSignal,
  wait: () => Promise<void>,
): AsyncGenerator<StepChunk, StepResult> {
  const unlend = lend(job, signal)
  const blocks = new Map<number, number>()
  const block = (index: number) => {
    if (!blocks.has(index)) blocks.set(index, blocks.size)
    return blocks.get(index) as number
  }
  try {
    for (;;) {
      const c = next(job)
      if (c === undefined) {
        if (over(job)) return drained(w, job, e)
        const text = await unreadable(job, wait)
        if (text !== undefined) yield { kind: 'text', index: block(-2), text }
        continue
      }
      const m = move({ w, job, e, block }, c)
      for (const chunk of m.chunks) yield chunk
      if (m.result !== undefined) return m.result
    }
  } finally {
    unlend()
  }
}

export async function questionClosed(w: Pick<Steps, 'jobs'>, ref: { agentId: string; id: string }, stop: AbortSignal): Promise<boolean> {
  const job = w.jobs.get(ref.agentId)
  if (job === undefined) return true
  const stopped = new Promise<'stopped'>((resolve) => {
    if (stop.aborted) resolve('stopped')
    stop.addEventListener('abort', () => resolve('stopped'), { once: true })
  })
  const from = job.log.length
  for (;;) {
    const at = closedAt(job.log, ref.id, from)
    if (at >= 0) {
      job.reading = take(job.reading, at)
      return true
    }
    if (over(job)) return true
    const r = await Promise.race([
      pull(job).catch((error: unknown) => ({ failed: `reading its output failed: ${reason(error)}` })),
      stopped,
    ])
    if (r === 'stopped') return false
    if (typeof r === 'object') {
      fail(job, r.failed)
      return true
    }
  }
}

export const CALL_HOLD_MS = 15 * 60_000

type Answer = { result: string; isError?: true } | { deny: string }
type Clock = number | { readonly failed: string }
type Call = { w: Steps; job: Job; ref: { agentId: string; id: string }; toolUseId: string; waiting: Mark }

function callDone(call: Call, done: Extract<Mark, { kind: 'call-end' }>): Answer {
  call.w.calls.delete(call.toolUseId)
  return done.failed ? { result: done.output || 'failed', isError: true } : { result: done.output || NO_OUTPUT }
}

function afterClock(call: Call, since: Clock, at: Clock): Answer | undefined {
  if (over(call.job)) return { result: endedBefore(call.job) }
  if (typeof since === 'object') return { result: fail(call.job, since.failed) }
  if (typeof at === 'object') return { result: fail(call.job, at.failed) }
  if (at - since < CALL_HOLD_MS) return undefined
  owe(call.job, call.waiting)
  call.w.calls.delete(call.toolUseId)
  return { result: `The harness tool is still running after ${CALL_HOLD_MS / 60_000} minutes; waiting on in the next step.` }
}

function showSpawn(call: Call, from: number): { from: number; answer?: Answer } {
  let at = from
  for (; at < call.job.log.length; at += 1) {
    const c = call.job.log[at]
    if (c?.kind === 'call-end' && c.id === call.ref.id) break
    if (c?.kind === 'spawn') {
      call.job.reading = take(call.job.reading, at)
      owe(call.job, c, call.waiting)
      call.w.calls.delete(call.toolUseId)
      return { from: at, answer: { result: 'The harness tool is still running; showing its subagent now.' } }
    }
  }
  return { from: at }
}

function callOf(w: Steps, toolUseId: string | undefined): Call | undefined {
  const ref = toolUseId === undefined ? undefined : w.calls.get(toolUseId)
  const job = ref === undefined ? undefined : w.jobs.get(ref.agentId)
  if (toolUseId === undefined || ref === undefined || job === undefined) return undefined
  const input = ref.input ?? { kind: 'other', title: 'harness tool' }
  const waiting: Mark = {
    kind: 'call-start',
    id: ref.id,
    input: input.kind === 'wait' ? input : { kind: 'wait', title: `Waiting for ${input.title}` },
    usage: null,
  }
  return { w, job, ref, toolUseId, waiting }
}

const clockOf = (now: () => Promise<number>) => (): Promise<Clock> =>
  Promise.resolve()
    .then(now)
    .catch((error: unknown) => ({ failed: `its clock could not be read: ${reason(error)}` }))

function unarrived(job: Job, arrived: Pulled): Answer | undefined {
  if (typeof arrived !== 'object') return undefined
  return { result: over(job) ? endedBefore(job) : fail(job, arrived.failed) }
}

async function holdCall(
  call: Call,
  wait: (agentId: string, turnId: string) => Promise<void>,
  read: () => Promise<Clock>,
  started: Promise<Clock>,
): Promise<Answer> {
  const { job, ref } = call
  let from = job.log.length
  let waited = false
  for (;;) {
    const done = endOf(job.log, ref.id)
    if (done !== undefined) return callDone(call, done)
    if (over(job)) return { result: endedBefore(job) }
    const held = waited ? afterClock(call, await started, await read()) : undefined
    if (held !== undefined) return held
    const arrived = await pulled(job, () => wait(ref.agentId, job.turnId))
    waited = true
    const lost = unarrived(job, arrived)
    if (lost !== undefined) return lost
    const seen = showSpawn(call, from)
    if (seen.answer !== undefined) return seen.answer
    from = seen.from
  }
}

// biome-ignore lint/complexity/useMaxParams: over the limit when it was set; #97
export async function answerCall(
  w: Steps,
  toolUseId: string | undefined,
  signal: AbortSignal,
  wait: (agentId: string, turnId: string) => Promise<void>,
  now: () => Promise<number>,
): Promise<Answer> {
  const call = callOf(w, toolUseId)
  if (call === undefined) return { deny: 'This tool only reports a tool call an agent harness made; it does nothing when called.' }
  const unlend = lend(call.job, signal)
  const read = clockOf(now)
  try {
    return await holdCall(call, wait, read, read())
  } finally {
    unlend()
  }
}
