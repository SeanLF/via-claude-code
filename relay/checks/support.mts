import { resolve } from 'node:path'
import { answer, idles, type Printed, promptErrors, relayEvent, rootOf, sessionOf, updates } from '../test/support/relay-run.mts'

export function args(usage: string, count: number) {
  const argv = process.argv.slice(2)
  const dash = argv.indexOf('--')
  if (dash < count || dash === argv.length - 1) {
    console.error(`Usage: ${usage}`)
    process.exit(2)
  }
  return { positional: argv.slice(0, dash), agent: argv.slice(dash + 1) }
}

export const workdir = (path: string) => resolve(process.env.INIT_CWD ?? process.cwd(), path)

export const inherited = (): Record<string, string> =>
  Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined))

const quote = (text: string) => JSON.stringify(text.slice(-80))

export function summary(events: readonly Printed[]) {
  let text = ''
  let prompted = false
  let usage = 'none'
  let used: unknown[] = []
  const root = rootOf(events)
  for (const e of events) {
    const said = relayEvent([e], 'model') ?? relayEvent([e], 'error')
    if (said) console.log(`  ${said.relay}: ${said.relay === 'model' ? said.name : said.message}`)
    if (relayEvent([e], 'steered') && !prompted) {
      prompted = true
      if (text) console.log(`  replayed: ${quote(text)}`)
      text = ''
    }
    for (const idle of idles([e], root)) {
      console.log(`  prompt: ${quote(text)} ${String(idle.stopReason)} ${JSON.stringify(used)}`)
      used = []
      text = ''
    }
    for (const error of promptErrors([e], root)) console.log(`  error: ${error?.message ?? 'no message'}`)
    text += answer([e])
    for (const u of updates([e])) {
      if (u.sessionUpdate === 'usage_update') usage = `${u.used}/${u.size}`
      if (u.sessionUpdate === 'token_usage') used.push(u.usage)
    }
  }
  console.log(`  usage: ${usage} session: ${relayEvent(events, 'session') ? sessionOf(events) : 'none'}`)
}
