import type { TurnStepChunk, TurnStepResult } from 'claude-code'
import type { Mark } from '../run/core/steps'
import { answeredBy, StepWriter } from '../run/core/writer'
import { deliver, respond } from '../run/handback'
import { type Channel, type Children, spawnMark } from './core/children'

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: over the limit when it was set; #97
// biome-ignore lint/complexity/useMaxParams: over the limit when it was set; #97
export async function* childRun(
  w: Children,
  agentId: string,
  name: string,
  e: { turnId: string; index: number },
  signal: AbortSignal,
  handback: boolean,
  wait: (key: string) => Promise<void>,
): AsyncGenerator<TurnStepChunk | Mark, TurnStepResult> {
  const key = w.nested.get(agentId)
  const channel = key === undefined ? undefined : w.channels.get(key)
  const writer = new StepWriter()
  let failure: string | undefined
  let cancelled = false
  const notices: string[] = []
  for (;;) {
    const item = channel?.queue.shift() ?? (channel === undefined ? ({ k: 'end' } as const) : undefined)
    if (item === undefined) {
      if (signal.aborted) break
      const wake = () => channel?.wake?.()
      signal.addEventListener('abort', wake, { once: true })
      try {
        await wait((channel as Channel).key)
      } catch {
        failure = 'could not wait for its next event'
        break
      } finally {
        signal.removeEventListener('abort', wake)
      }
      continue
    }
    if (item.k === 'end') {
      failure = item.failure ?? failure
      cancelled = item.cancelled === true
      if (channel) channel.read = true
      if (channel?.closed) for (const [key, held] of w.channels) if (held === channel) w.channels.delete(key)
      break
    }
    if (item.k === 'spawn') {
      const grand = w.channels.get(item.child)
      writer.boundary()
      if (grand) yield spawnMark(grand)
    } else if (item.k === 'told') yield* writer.told(item.t)
    else if (item.k === 'message') writer.message()
    else if (item.k === 'text') yield writer.text(item.t)
    else if (item.k === 'thinking') yield writer.thinking(item.t)
    else if (item.k === 'plan') yield* writer.plan(item.entries, null)
    else if (item.k === 'call')
      yield writer.call(item.id, { kind: item.kind, title: item.title, ...(item.path ? { path: item.path } : {}) }, null)
    else if (item.k === 'called') yield { kind: 'call-end', id: item.id, output: item.output, failed: item.failed }
    else if (item.k === 'notice') notices.push(item.t)
  }
  const tail = failure
    ? `The ${name} subagent failed: ${failure}`
    : cancelled
      ? `The ${name} subagent was cancelled before it finished.`
      : answeredBy(`${name} subagent`, channel?.model)
  const report = writer.report.trim()
  const said = report || (failure || cancelled ? '' : `The ${name} subagent ended without a message.`)
  const noted = notices.join('\n')
  const signed = [said, noted, tail].filter(Boolean).join('\n\n')
  yield writer.say(`${report && writer.spoke ? '\n\n' : said ? `${said}\n\n` : ''}${noted ? `${noted}\n\n` : ''}${tail}`)
  if (handback) return yield* deliver(name, e, writer.index + 1, signed, null)
  return yield* respond(e, [{ kind: 'stop', stopReason: 'end_turn', usage: null }], signed)
}
