import type { Usage } from '../../harness/core/norm'
import type { StepChunk, StepUsage } from './step'
import { answeredBy, type StepWriter } from './writer'

export type Totals = { -readonly [K in keyof Usage]: Usage[K] }
export type Finished = { signed: string; usage: StepUsage | null; chunks: StepChunk[] }

type FinishArgs = {
  readonly name: string
  readonly requested: () => string | undefined
  readonly notices: readonly string[]
  readonly stopped: 'limit' | undefined
  readonly timeoutMinutes: number
  readonly report: string
  readonly answeredBy: string
  readonly failure: string
  readonly undelivered: string | undefined
  readonly total: Totals
  readonly writer: StepWriter
}

type Finishing = {
  args: FinishArgs
  chunks: StepChunk[]
  report: string
}

function say(f: Finishing, text: string): void {
  f.chunks.push(f.args.writer.say(text))
}

function addText(f: Finishing, text: string, emptyPrefix: string): void {
  const partial = f.report.trim()
  f.report = partial ? `${partial}\n\n${text}` : text
  say(f, partial ? `\n\n${text}` : `${emptyPrefix}${text}`)
}

function initialText(f: Finishing): void {
  if (!f.args.writer.spoke && f.report.trim()) say(f, f.report.trim())
}

function limitNotice(f: Finishing): void {
  if (f.args.stopped !== 'limit') return
  addText(f, `${f.args.name} ran past ${f.args.timeoutMinutes} minutes and was stopped.`, '')
}

function noticesText(f: Finishing): void {
  if (f.args.notices.length === 0) return
  addText(f, f.args.notices.join('\n'), '')
}

function failureText(f: Finishing): void {
  if (!f.args.failure) return
  addText(f, f.args.failure, '\n')
}

function undeliveredText(f: Finishing): void {
  const undelivered = f.args.undelivered
  if (!undelivered) return
  addText(f, undelivered, '\n\n')
}

function requestedOf(args: FinishArgs): string | undefined {
  return !args.failure && !args.answeredBy ? args.requested() : undefined
}

function namedOf(args: FinishArgs, requested: string | undefined): string {
  return args.failure ? '' : args.answeredBy || requested || ''
}

function usageOf(args: FinishArgs, named: string): StepUsage | null {
  return named
    ? {
        model: named,
        input_tokens: args.total.input,
        output_tokens: args.total.output,
        cache_read_input_tokens: args.total.cacheRead,
        cache_creation_input_tokens: args.total.cacheWrite,
      }
    : null
}

function byOf(named: string, requested: string | undefined): string {
  return named === '' ? 'model not reported' : requested === named ? `${named} (requested)` : named
}

export function finish(args: FinishArgs): Finished {
  const f: Finishing = { args, chunks: [], report: args.report }
  initialText(f)
  limitNotice(f)
  noticesText(f)
  failureText(f)
  undeliveredText(f)
  const requested = requestedOf(args)
  const named = namedOf(args, requested)
  const answer = f.report.trim()
  const signedBy = args.stopped === undefined && !args.failure
  const line = `\n\n${answeredBy(args.name, byOf(named, requested))}`
  const signed = signedBy ? `${answer}${line}` : answer
  if (signedBy) say(f, line)
  return { signed, usage: usageOf(args, named), chunks: f.chunks }
}
