import type { Ask, Norm } from '../../harness/core/norm'
import { finish } from './report'
import { closeOpen, type RunPorts, runState, take } from './run-state'
import type { Feed, StepChunk, StepUsage, Timer } from './step'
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

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: over the limit when it was set; #97
// biome-ignore lint/complexity/noExcessiveLinesPerFunction: over the limit when it was set; #97
export async function* engine(feed: Feed, host: EngineHost, input: EngineInput): AsyncGenerator<StepChunk | Mark, RunResult> {
  const s = runState(input.block, input.session)
  const c = input.ports
  const parse = input.parse
  const takeLine = (line: string) => parse(line).flatMap((event) => take(s, c, event))
  let buffer = ''
  let stderr = ''
  let failure = ''
  const pieces = feed[Symbol.asyncIterator]()
  let timer: Timer | undefined
  let stopped: 'limit' | 'abort' | undefined
  let exited = false
  try {
    const until = new Promise<'limit' | 'abort'>((resolve) => {
      if (input.signal.aborted) resolve('abort')
      else input.signal.addEventListener('abort', () => resolve('abort'), { once: true })
      timer = host.after(host.timeoutMinutes * 60_000, () => resolve('limit'))
    })
    for (;;) {
      const first = await Promise.race([
        pieces.next().then((piece) => ({ kind: 'piece' as const, piece })),
        until.then((why) => ({ kind: why })),
      ])
      if (first.kind !== 'piece') {
        stopped = first.kind
        break
      }
      if (first.piece.done) {
        exited = true
        break
      }
      const piece = first.piece.value
      if (piece.stream === 'stderr') {
        stderr += piece.text
        continue
      }
      buffer += piece.text
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) yield* takeLine(line)
      while (s.asks.length > 0) host.answer(s.asks.shift() as Ask)
      if (s.issued !== undefined) {
        await host.save(s.issued)
        s.issued = undefined
      }
    }
    if (stopped === undefined) {
      yield* takeLine(buffer)
      if (s.issued !== undefined) await host.save(s.issued)
      const exit = await feed.result
      const lost = s.lost
        ? `${host.name} could not find this agent's earlier session, so this message did not run. Send it again to start a new ${host.name} session.`
        : undefined
      if (lost !== undefined) await host.save('')
      if (
        exit.code === 0 &&
        !s.writer.report.trim() &&
        s.compacted &&
        /^\/compact\b/.test(input.prompt.trim()) &&
        lost === undefined &&
        !s.error
      )
        s.writer.report = 'Compacted the conversation.'
      if (lost !== undefined) failure = lost
      else if (s.error) failure = s.error
      else if (exit.code !== 0 || !s.writer.report.trim()) {
        const why = stderr.replace(ANSI, '').trim() || '(no stderr)'
        failure =
          exit.code !== 0 ? `${host.name} exited with ${exit.code ?? exit.signal}.\n${why}` : `${host.name} ended with no answer.\n${why}`
      }
      const refused =
        input.model &&
        !input.models.includes(input.model) &&
        failure.toLowerCase().includes(input.model.toLowerCase()) &&
        MISSING_MODEL.test(failure)
      const near = refused && input.model ? host.nearest(input.model) : []
      if (near.length > 0) failure += `\nDid you mean ${near.join(', ')}?`
    } else {
      const tail = takeLine(buffer)
      if (stopped === 'limit') yield* tail
      if (s.issued !== undefined) await host.save(s.issued)
    }
  } catch (err) {
    failure = `${host.name} could not run (is it installed and on PATH?): ${String(err)}`
  } finally {
    if (!exited) void Promise.resolve(pieces.return?.(undefined as never)).catch(() => {})
    timer?.cancel()
    await host.close(stopped)
  }
  const left = [...s.open].filter(([id]) => !s.compacting.has(id)).map(([, title]) => `\`${title}\``)
  if (stopped === undefined && !failure && left.length > 0)
    s.notices.push(
      `${host.name} ended its turn before ${left.join(', ')} finished, so ${left.length > 1 ? 'their results are' : 'its result is'} not in this answer.`,
    )
  yield* closeOpen(
    s,
    stopped === 'limit'
      ? `stopped at the ${host.timeoutMinutes}-minute limit`
      : stopped === 'abort'
        ? 'interrupted'
        : 'the run ended before this call finished',
  )

  if (stopped === 'abort') return { aborted: true, signed: '', usage: null, block: s.writer.index }

  const interrupt = host.interrupt()
  if (interrupt !== undefined && failure && stopped === undefined) {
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
    stopped,
    timeoutMinutes: host.timeoutMinutes,
    report: s.writer.report,
    answeredBy: s.answeredBy,
    failure,
    undelivered: host.undelivered(s.steered),
    total: s.last,
    writer: s.writer,
  })
  yield* done.chunks
  return { aborted: false, signed: done.signed, usage: done.usage, block: s.writer.index + 1 }
}
