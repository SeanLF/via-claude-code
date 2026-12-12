import { expect, type TestBody, test } from 'claude-code/testing'

type On = Parameters<TestBody>[1]

const RAISED = '1000000000'
const OWN = 1_000_000
const KNOWN = ['claude-haiku-5-5', 'claude-opus-5-5']
const MODELS = ['claude-haiku-5-5', 'claude-sonnet-latest', 'gpt-6.1-sol', 'opus-gateway-v2', 'claude-opus-5-5'] as const
type Model = (typeof MODELS)[number]

function windowOf(model: string, env: string | undefined): number {
  if (KNOWN.includes(model)) return OWN
  return env === undefined ? OWN : Number(env)
}

function walk(): Model[] {
  const order: Model[] = []
  for (const from of MODELS) for (const to of MODELS) order.push(from, to)
  return order
}

type Engine = {
  env: () => string | undefined
  model: () => string
  settle: () => void
  reads: string[]
  writes: (string | undefined)[]
}

function engine(on: On, person: string | undefined, unreadable: boolean, stale: boolean, first: Model): Engine {
  let env = person
  let model: string = first
  let measured: string = first
  const writes: (string | undefined)[] = []
  const reads: string[] = []
  on('env.get', (_, e) => {
    if (e.name === 'CLAUDE_CODE_MAX_CONTEXT_TOKENS') reads.push(e.name)
    return { value: e.name === 'CLAUDE_CODE_MAX_CONTEXT_TOKENS' ? env : undefined }
  })
  on('env.set', (_, e) => {
    if (e.name === 'CLAUDE_CODE_MAX_CONTEXT_TOKENS') {
      writes.push(e.value)
      env = e.value
    }
    return { value: {} }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.model', () => ({ value: model }))
  on('classic.PostModelSwitch', (_, e) => {
    model = e.to_model
    if (!stale) measured = model
    return {}
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('session.usage', () => {
    if (unreadable) throw new Error('no usage on this surface')
    return { value: { startedAt: 0, rateLimits: [], context: { window: windowOf(measured, env) } } }
  })
  return {
    env: () => env,
    model: () => model,
    settle: () => {
      measured = model
    },
    reads,
    writes,
  }
}

function holds(e: Engine, person: string | undefined, unreadable: boolean): void {
  const main = e.model()
  expect({ main, window: windowOf(main, e.env()) }).toEqual({ main, window: windowOf(main, person) })
  if (person !== undefined) {
    expect(e.writes).toEqual([])
    return
  }
  const safe = !unreadable && windowOf(main, RAISED) === windowOf(main, undefined)
  expect({ main, raised: e.env() === RAISED }).toEqual({ main, raised: safe })
}

const SWITCH = {
  requested_model: null,
  source: 'command',
  context_tokens: 0,
  prompt_cache_warm: false,
  cache_ttl: '5m',
  estimated_cache_write_usd: 0,
  pricing: 'default',
} as const

for (const person of [undefined, '300000']) {
  for (const unreadable of [false, true]) {
    for (const stale of [false, true]) {
      for (const first of MODELS) {
        const who = person === undefined ? 'no window of the person' : "the person's window"
        const usage = `${unreadable ? ', its window unreadable' : ''}${stale ? ', its window read late on a switch' : ''}`
        test(
          `from ${first}, with ${who}${usage}, through every model switch and the turn after it: the main window never moves, and harness agents get the raised window whenever that leaves it alone`,
          { options: { raiseContextWindow: true } },
          async ($, on) => {
            const e = engine(on, person, unreadable, stale, first)
            await $.session.start({ cwd: '/', surface: null, isInteractive: false })
            holds(e, person, unreadable)
            let turn = 0
            for (const to of walk()) {
              await $.classic.PostModelSwitch({ ...SWITCH, from_model: e.model(), to_model: to })
              if (!stale) holds(e, person, unreadable)
              e.settle()
              turn += 1
              await $.turn.start({ turnId: `t${turn}`, text: 'go' })
              holds(e, person, unreadable)
            }
          },
        )
      }
    }
  }
}

async function offSession($: Parameters<TestBody>[0], on: On, initial: string | undefined) {
  const e = engine(on, initial, false, false, 'claude-opus-5-5')
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  const atStart = { reads: [...e.reads], writes: [...e.writes], env: e.env() }
  await $.classic.PostModelSwitch({ ...SWITCH, from_model: e.model(), to_model: 'gpt-6.1-sol' })
  await $.classic.PostModelSwitch({ ...SWITCH, from_model: e.model(), to_model: 'claude-opus-5-5' })
  await $.turn.start({ turnId: 't1', text: 'go' })
  return { e, atStart }
}

const ONE = ['CLAUDE_CODE_MAX_CONTEXT_TOKENS']
const READ = [...ONE, ...ONE, ...ONE, ...ONE]
for (const initial of [undefined, '300000']) {
  test(`with raiseContextWindow off and CLAUDE_CODE_MAX_CONTEXT_TOKENS ${initial ?? 'unset'}, via reads it at session start, on each model switch and on each turn start, and never writes it, through a switch to a non-Claude model and back and a turn start`, async ($, on) => {
    const { e, atStart } = await offSession($, on, initial)
    expect(atStart).toEqual({ reads: ONE, writes: [], env: initial })
    expect({ reads: e.reads, writes: e.writes, env: e.env() }).toEqual({ reads: READ, writes: [], env: initial })
  })
}

test("with raiseContextWindow off, via's own leftover raise of 1000000000 is cleared once at session start, and later checks on a model switch or a turn start write nothing", async ($, on) => {
  const { e, atStart } = await offSession($, on, RAISED)
  expect(atStart).toEqual({ reads: ONE, writes: [undefined], env: undefined })
  expect({ reads: e.reads, writes: e.writes, env: e.env() }).toEqual({ reads: READ, writes: [undefined], env: undefined })
})
