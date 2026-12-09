import type { Usage } from '../../harness/core/norm'
import type { StepChunk, StepUsage } from './step'
import { answeredBy, type StepWriter } from './writer'

export type Totals = { -readonly [K in keyof Usage]: Usage[K] }
export type Finished = { signed: string; usage: StepUsage | null; chunks: StepChunk[] }

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: over the limit when it was set; #97
export function finish(args: {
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
}): Finished {
  const name = args.name
  const chunks: StepChunk[] = []
  let report = args.report
  const say = (t: string) => chunks.push(args.writer.say(t))
  if (!args.writer.spoke && report.trim()) say(report.trim())
  if (args.stopped === 'limit') {
    const partial = report.trim()
    const notice = `${name} ran past ${args.timeoutMinutes} minutes and was stopped.`
    report = partial ? `${partial}\n\n${notice}` : notice
    say(partial ? `\n\n${notice}` : notice)
  }
  if (args.notices.length > 0) {
    const partial = report.trim()
    const said = args.notices.join('\n')
    report = partial ? `${partial}\n\n${said}` : said
    say(partial ? `\n\n${said}` : said)
  }
  if (args.failure) {
    const partial = report.trim()
    report = partial ? `${partial}\n\n${args.failure}` : args.failure
    say(partial ? `\n\n${args.failure}` : `\n${args.failure}`)
  }
  const undelivered = args.undelivered
  if (undelivered) {
    const partial = report.trim()
    report = partial ? `${partial}\n\n${undelivered}` : undelivered
    say(`\n\n${undelivered}`)
  }
  const requested = !args.failure && !args.answeredBy ? args.requested() : undefined
  const named = args.failure ? '' : args.answeredBy || requested || ''
  const usage: StepUsage | null = named
    ? {
        model: named,
        input_tokens: args.total.input,
        output_tokens: args.total.output,
        cache_read_input_tokens: args.total.cacheRead,
        cache_creation_input_tokens: args.total.cacheWrite,
      }
    : null
  const answer = report.trim()
  const signedBy = args.stopped === undefined && !args.failure
  const by = named === '' ? 'model not reported' : requested === named ? `${named} (requested)` : named
  const line = `\n\n${answeredBy(name, by)}`
  const signed = signedBy ? `${answer}${line}` : answer
  if (signedBy) say(line)
  return { signed, usage, chunks }
}
