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

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: over the limit when it was set; #97
// biome-ignore lint/complexity/noExcessiveLinesPerFunction: over the limit when it was set; #97
// biome-ignore lint/complexity/useMaxParams: over the limit when it was set; #97
export async function* pump(
  w: Steps,
  job: Job,
  e: { turnId: string; index: number; agentId?: string },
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
        if (over(job)) {
          if (w.jobs.get(e.agentId ?? '') === job) {
            w.jobs.delete(e.agentId ?? '')
            w.handed.delete(e.agentId ?? '')
          }
          return { ...(jobResult(job) ?? ended(e.turnId)), turnId: e.turnId, index: e.index }
        }
        const got = await pulled(job, wait)
        if (typeof got === 'object' && !over(job)) yield { kind: 'text', index: block(-2), text: fail(job, got.failed) }
        continue
      }
      if (c.kind === 'call-end') continue
      if (c.kind === 'question-closed') {
        dropHanded(w, job, e.agentId ?? '', c.id)
        continue
      }
      if (c.kind === 'send') {
        const head = c.question === undefined ? undefined : w.handed.get(e.agentId ?? '')?.[0]
        if (c.question !== undefined && head?.id !== c.question) continue
        if (head !== undefined) head.sent = true
        job.count += 1
        const id = `${SEND_CALL}${e.turnId.replace(/[^A-Za-z0-9_]/g, '_')}_${job.count}`
        const input = { to: c.to, summary: c.summary, message: c.message }
        const index = block(-1 - job.count)
        yield { kind: 'tool', index, id, name: 'SendMessage' }
        yield { kind: 'input', index, json: JSON.stringify(input) }
        yield { kind: 'stop', stopReason: 'tool_use', usage: null }
        return {
          turnId: e.turnId,
          index: e.index,
          answer: '',
          toolUses: [{ name: 'SendMessage', input }],
          stopReason: 'tool_use',
          usage: null,
        }
      }
      if (c.kind === 'spawn') {
        job.count += 1
        const id = `${CHILD_CALL}${e.turnId.replace(/[^A-Za-z0-9_]/g, '_')}_${job.count}`
        w.spawns.set(id, c.child)
        const input = { description: c.title, prompt: c.prompt || c.title, subagent_type: c.type, run_in_background: true }
        const index = block(-1 - job.count)
        yield { kind: 'tool', index, id, name: 'Agent' }
        yield { kind: 'input', index, json: JSON.stringify(input) }
        yield { kind: 'stop', stopReason: 'tool_use', usage: null }
        return { turnId: e.turnId, index: e.index, answer: '', toolUses: [{ name: 'Agent', input }], stopReason: 'tool_use', usage: null }
      }
      if (c.kind === 'call-start') {
        job.count += 1
        const id = `${STEP_CALL}${e.turnId.replace(/[^A-Za-z0-9_]/g, '_')}_${job.count}`
        w.calls.set(id, { agentId: e.agentId ?? '', id: c.id, input: c.input, ...(c.input.question ? { question: true as const } : {}) })
        const index = block(-1 - job.count)
        yield { kind: 'tool', index, id, name: w.tool }
        yield { kind: 'input', index, json: JSON.stringify(c.input) }
        yield { kind: 'stop', stopReason: 'tool_use', usage: c.usage }
        return {
          turnId: e.turnId,
          index: e.index,
          answer: '',
          toolUses: [{ name: w.tool, input: c.input }],
          stopReason: 'tool_use',
          usage: c.usage,
        }
      }
      yield 'index' in c ? { ...c, index: block(c.index) } : c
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

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: over the limit when it was set; #97
// biome-ignore lint/complexity/useMaxParams: over the limit when it was set; #97
export async function answerCall(
  w: Steps,
  toolUseId: string | undefined,
  signal: AbortSignal,
  wait: (agentId: string, turnId: string) => Promise<void>,
  now: () => Promise<number>,
): Promise<{ result: string; isError?: true } | { deny: string }> {
  const ref = toolUseId === undefined ? undefined : w.calls.get(toolUseId)
  const job = ref === undefined ? undefined : w.jobs.get(ref.agentId)
  if (ref === undefined || job === undefined)
    return { deny: 'This tool only reports a tool call an agent harness made; it does nothing when called.' }
  const unlend = lend(job, signal)
  const input = ref.input ?? { kind: 'other', title: 'harness tool' }
  const waiting: Mark = {
    kind: 'call-start',
    id: ref.id,
    input: input.kind === 'wait' ? input : { kind: 'wait', title: `Waiting for ${input.title}` },
    usage: null,
  }
  let from = job.log.length
  const read = (): Promise<number | { readonly failed: string }> =>
    Promise.resolve()
      .then(now)
      .catch((error: unknown) => ({ failed: `its clock could not be read: ${reason(error)}` }))
  const started = read()
  let waited = false
  try {
    for (;;) {
      const done = endOf(job.log, ref.id)
      if (done !== undefined) {
        w.calls.delete(toolUseId as string)
        return done.failed ? { result: done.output || 'failed', isError: true } : { result: done.output || NO_OUTPUT }
      }
      if (over(job)) return { result: endedBefore(job) }
      const [since, at] = waited ? [await started, await read()] : [0, 0]
      if (over(job)) return { result: endedBefore(job) }
      if (typeof since === 'object') return { result: fail(job, since.failed) }
      if (typeof at === 'object') return { result: fail(job, at.failed) }
      if (at - since >= CALL_HOLD_MS) {
        owe(job, waiting)
        w.calls.delete(toolUseId as string)
        return { result: `The harness tool is still running after ${CALL_HOLD_MS / 60_000} minutes; waiting on in the next step.` }
      }
      const arrived = await pulled(job, () => wait(ref.agentId, job.turnId))
      waited = true
      if (typeof arrived === 'object') return { result: over(job) ? endedBefore(job) : fail(job, arrived.failed) }
      for (; from < job.log.length; from += 1) {
        const c = job.log[from]
        if (c?.kind === 'call-end' && c.id === ref.id) break
        if (c?.kind === 'spawn') {
          job.reading = take(job.reading, from)
          owe(job, c, waiting)
          w.calls.delete(toolUseId as string)
          return { result: 'The harness tool is still running; showing its subagent now.' }
        }
      }
    }
  } finally {
    unlend()
  }
}
