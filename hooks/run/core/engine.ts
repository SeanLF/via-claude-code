import type { Ask, Norm } from '../../harness/core/norm'
import { finish } from './report'
import { closeOpen, type RunPorts, type RunState, runState, take } from './run-state'
import type { Exit, Feed, Piece, StepChunk, StepUsage, Timer } from './step'
import type { Mark } from './steps'

const ANSI = /\u001b\[[0-9;]*m/g
const MISSING_MODEL = /refused model|model.*not found|not found.*model|unknown model|invalid model|no such model|model.*does not exist/i
export type RunResult = { aborted: boolean; signed: string; usage: StepUsage | null; block: number; next?: string }

export type EngineHost = {
  readonly name: string
  readonly timeoutMinutes: number
  after(ms: number, wake: () => void): Timer
  save(session: string): Promise<void>
  answer(ask: Ask): void
  close(stopped: 'limit' | 'abort' | undefined): Promise<void>
  interrupt(): string | undefined
  steersLeft(steered: number): string[]
  undelivered(steered: number): string | undefined
  requested(): string | undefined
  nearest(model: string): string[]
}

export type EngineInput = {
  readonly ports: RunPorts
  readonly parse: (line: string) => Norm[]
  readonly block: number
  readonly session: string | undefined
  readonly prompt: string
  readonly model: string | undefined
  readonly models: readonly string[]
  readonly signal: AbortSignal
}

type Chunk = StepChunk | Mark
type Stop = 'limit' | 'abort'

type Loop = {
  readonly s: RunState
  readonly take: (line: string) => Chunk[]
  buffer: string
  stderr: string
  failure: string
  stopped: Stop | undefined
  exited: boolean
  timer: Timer | undefined
}

function deadline(host: EngineHost, signal: AbortSignal, loop: Loop): Promise<Stop> {
  return new Promise<Stop>((resolve) => {
    if (signal.aborted) resolve('abort')
    else signal.addEventListener('abort', () => resolve('abort'), { once: true })
    loop.timer = host.after(host.timeoutMinutes * 60_000, () => resolve('limit'))
  })
}

async function* ingest(host: EngineHost, loop: Loop, text: string): AsyncGenerator<Chunk, void> {
  const s = loop.s
  loop.buffer += text
  const lines = loop.buffer.split('\n')
  loop.buffer = lines.pop() ?? ''
  for (const line of lines) for (const chunk of loop.take(line)) yield chunk
  while (s.asks.length > 0) host.answer(s.asks.shift() as Ask)
  if (s.issued !== undefined) {
    await host.save(s.issued)
    s.issued = undefined
  }
}

async function* pump(pieces: AsyncIterator<Piece, Exit>, host: EngineHost, loop: Loop, until: Promise<Stop>): AsyncGenerator<Chunk, void> {
  for (;;) {
    const first = await Promise.race([
      pieces.next().then((piece) => ({ kind: 'piece' as const, piece })),
      until.then((why) => ({ kind: why })),
    ])
    if (first.kind !== 'piece') {
      loop.stopped = first.kind
      return
    }
    if (first.piece.done) {
      loop.exited = true
      return
    }
    const piece = first.piece.value
    if (piece.stream === 'stderr') loop.stderr += piece.text
    else yield* ingest(host, loop, piece.text)
  }
}

function lostNotice(host: EngineHost, s: RunState): string | undefined {
  return s.lost
    ? `${host.name} could not find this agent's earlier session, so this message did not run. Send it again to start a new ${host.name} session.`
    : undefined
}

function failureOf(host: EngineHost, loop: Loop, exit: Exit): string {
  const s = loop.s
  if (s.error) return s.error
  if (exit.code === 0 && s.writer.report.trim()) return ''
  const why = loop.stderr.replace(ANSI, '').trim() || '(no stderr)'
  return exit.code !== 0 ? `${host.name} exited with ${exit.code ?? exit.signal}.\n${why}` : `${host.name} ended with no answer.\n${why}`
}

function didYouMean(host: EngineHost, input: EngineInput, failure: string): string {
  const model = input.model
  if (!model || input.models.includes(model)) return ''
  if (!failure.toLowerCase().includes(model.toLowerCase()) || !MISSING_MODEL.test(failure)) return ''
  const near = host.nearest(model)
  return near.length > 0 ? `\nDid you mean ${near.join(', ')}?` : ''
}

function onlyCompacted(input: EngineInput, s: RunState, exit: Exit): boolean {
  return exit.code === 0 && !s.writer.report.trim() && s.compacted && /^\/compact\b/.test(input.prompt.trim()) && !s.error
}

async function settleExit(host: EngineHost, input: EngineInput, loop: Loop, exit: Exit): Promise<string> {
  const lost = lostNotice(host, loop.s)
  if (lost !== undefined) await host.save('')
  if (lost === undefined && onlyCompacted(input, loop.s, exit)) loop.s.writer.report = 'Compacted the conversation.'
  const failure = lost ?? failureOf(host, loop, exit)
  return failure + didYouMean(host, input, failure)
}

async function* exited(feed: Feed, host: EngineHost, input: EngineInput, loop: Loop): AsyncGenerator<Chunk, void> {
  for (const chunk of loop.take(loop.buffer)) yield chunk
  if (loop.s.issued !== undefined) await host.save(loop.s.issued)
  const exit = await feed.result
  loop.failure = await settleExit(host, input, loop, exit)
}

async function* cutOff(host: EngineHost, loop: Loop): AsyncGenerator<Chunk, void> {
  const tail = loop.take(loop.buffer)
  if (loop.stopped === 'limit') for (const chunk of tail) yield chunk
  if (loop.s.issued !== undefined) await host.save(loop.s.issued)
}

async function release(pieces: AsyncIterator<Piece, Exit>, host: EngineHost, loop: Loop): Promise<void> {
  if (!loop.exited) void Promise.resolve(pieces.return?.(undefined as never)).catch(() => {})
  loop.timer?.cancel()
  await host.close(loop.stopped)
}

function closingReason(host: EngineHost, stopped: Stop | undefined): string {
  if (stopped === 'limit') return `stopped at the ${host.timeoutMinutes}-minute limit`
  return stopped === 'abort' ? 'interrupted' : 'the run ended before this call finished'
}

function closing(host: EngineHost, loop: Loop): Mark[] {
  const s = loop.s
  const left = [...s.open].filter(([id]) => !s.compacting.has(id)).map(([, title]) => `\`${title}\``)
  if (loop.stopped === undefined && !loop.failure && left.length > 0)
    s.notices.push(
      `${host.name} ended its turn before ${left.join(', ')} finished, so ${left.length > 1 ? 'their results are' : 'its result is'} not in this answer.`,
    )
  return closeOpen(s, closingReason(host, loop.stopped))
}

async function* conclude(host: EngineHost, loop: Loop): AsyncGenerator<Chunk, RunResult> {
  const s = loop.s
  if (loop.stopped === 'abort') return { aborted: true, signed: '', usage: null, block: s.writer.index }
  const interrupt = host.interrupt()
  if (interrupt !== undefined && loop.failure && loop.stopped === undefined) {
    yield s.writer.say('\n▸ interrupted\n')
    return {
      aborted: false,
      signed: '',
      usage: null,
      block: s.writer.index + 1,
      next: [...host.steersLeft(s.steered), interrupt].join('\n\n'),
    }
  }
  const done = finish({
    name: host.name,
    requested: host.requested,
    notices: s.notices,
    stopped: loop.stopped,
    timeoutMinutes: host.timeoutMinutes,
    report: s.writer.report,
    answeredBy: s.answeredBy,
    failure: loop.failure,
    undelivered: host.undelivered(s.steered),
    total: s.last,
    writer: s.writer,
  })
  for (const chunk of done.chunks) yield chunk
  return { aborted: false, signed: done.signed, usage: done.usage, block: s.writer.index + 1 }
}

export async function* engine(feed: Feed, host: EngineHost, input: EngineInput): AsyncGenerator<StepChunk | Mark, RunResult> {
  const s = runState(input.block, input.session)
  const loop: Loop = {
    s,
    take: (line) => input.parse(line).flatMap((event) => take(s, input.ports, event)),
    buffer: '',
    stderr: '',
    failure: '',
    stopped: undefined,
    exited: false,
    timer: undefined,
  }
  const pieces = feed[Symbol.asyncIterator]()
  try {
    yield* pump(pieces, host, loop, deadline(host, input.signal, loop))
    yield* loop.stopped === undefined ? exited(feed, host, input, loop) : cutOff(host, loop)
  } catch (err) {
    loop.failure = `${host.name} could not run (is it installed and on PATH?): ${String(err)}`
  } finally {
    await release(pieces, host, loop)
  }
  for (const chunk of closing(host, loop)) yield chunk
  return yield* conclude(host, loop)
}
