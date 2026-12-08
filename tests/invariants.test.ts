import type { TurnStepChunk, TurnStepResult } from 'claude-code'
import { describe, expect, type MockClock, mock, type TestBody, test } from 'claude-code/testing'
import { agentInfo, agentStore, NODE, pinned, pluginData, STEP } from './helpers'
import {
  callEnd,
  callStart,
  promptEnd,
  type Relay,
  relay,
  relayError,
  type Said,
  type Script,
  STOPPER,
  segment,
  session,
  text,
} from './script'

type On = Parameters<TestBody>[1]
type Dollar = Parameters<TestBody>[0]

const STEP_TOOL = 'mcp__plugin_via_step__step'

const SCRIPTS: Script[] = [
  {
    name: 'said, called, said again',
    code: 0,
    segments: [
      segment('s0', session(), text('<a>', 'm1')),
      segment('s1', callStart('x')),
      segment('s2', callEnd('x', 'out-x'), text('<b>', 'm2')),
      segment('s3', promptEnd()),
    ],
  },
  {
    name: 'two calls at once, the later ends first and fails',
    code: 0,
    segments: [
      segment('s0', session(), callStart('x')),
      segment('s1', callStart('y'), text('<a>', 'm1')),
      segment('s2', callEnd('y', 'out-y', true)),
      segment('s3', callEnd('x', 'out-x'), text('<b>', 'm2'), promptEnd()),
    ],
  },
  {
    name: 'a call the relay never ends, then a relay error',
    code: 0,
    segments: [segment('s0', session(), text('<a>', 'm1')), segment('s1', callStart('x')), segment('s2', relayError('socket closed'))],
  },
  {
    name: 'a call the harness never ends, then it exits 1',
    code: 1,
    segments: [segment('s0', session(), callStart('x')), segment('s1', text('<a>', 'm2'))],
  },
]

type Action = { kind: 'say'; segment: number } | { kind: 'step' } | { kind: 'answer' } | { kind: 'stop' }
type Move = { action: Action; done: boolean }

type Model = {
  opened: number
  read: number
  held: string[]
  started: string[]
  ended: string[]
  finished: boolean
  stopped: boolean
  over: boolean
  unanswered: string[]
  op?: { kind: 'step' } | { kind: 'answer'; id: string }
}

type Event = { said: Said; at: number } | { exit: true; at: number }

function eventsOf(script: Script): Event[] {
  const said = script.segments.flatMap((s, at) => s.pieces.flatMap((p) => p.said.map((one) => ({ said: one, at }))))
  return [...said, { exit: true, at: script.segments.length - 1 }]
}

function consume(script: Script, m: Model, until: (said: Said) => boolean): boolean {
  const events = eventsOf(script)
  for (;;) {
    const e = events[m.read]
    if (e === undefined || e.at >= m.opened) return false
    m.read += 1
    if ('exit' in e) {
      m.finished = true
      m.ended.push(...m.started.filter((id) => !m.ended.includes(id)))
      return true
    }
    if (e.said.kind === 'call') m.started.push(e.said.id)
    if (e.said.kind === 'end') m.ended.push(e.said.id)
    if (until(e.said)) return true
  }
}

function stepModel(script: Script, m: Model): boolean {
  const held = m.held.shift()
  if (held !== undefined) {
    m.unanswered.push(held)
    return true
  }
  if (m.stopped || m.finished) {
    m.over = true
    return true
  }
  let called: string | undefined
  const done = consume(script, m, (said) => {
    if (said.kind === 'call') called = said.id
    return said.kind === 'call'
  })
  if (!done) return false
  if (called !== undefined) m.unanswered.push(called)
  else m.over = true
  return true
}

function answerModel(script: Script, m: Model, id: string): boolean {
  if (m.ended.includes(id) || m.stopped) return true
  return consume(script, m, (said) => {
    if (said.kind === 'call') m.held.push(said.id)
    return said.kind === 'end' && said.id === id
  })
}

function apply(script: Script, m: Model, action: Action): boolean {
  if (action.kind === 'say') {
    m.opened += 1
    if (m.op === undefined) return true
  } else if (action.kind === 'step') m.op = { kind: 'step' }
  else if (action.kind === 'answer') m.op = { kind: 'answer', id: m.unanswered.shift() ?? '' }
  else {
    m.stopped = true
    m.op = undefined
    return true
  }
  const op = m.op
  const done = op.kind === 'step' ? stepModel(script, m) : answerModel(script, m, op.id)
  if (done) m.op = undefined
  return done
}

function enabled(script: Script, m: Model): Action[] {
  const can: Action[] = []
  if (!m.stopped && m.opened < script.segments.length) can.push({ kind: 'say', segment: m.opened })
  if (m.op === undefined && m.unanswered.length === 0 && !m.over) can.push({ kind: 'step' })
  if (m.op === undefined && m.unanswered.length > 0) can.push({ kind: 'answer' })
  if (m.op !== undefined && !m.stopped) can.push({ kind: 'stop' })
  return can
}

const copy = (m: Model): Model => ({
  ...m,
  held: [...m.held],
  started: [...m.started],
  ended: [...m.ended],
  unanswered: [...m.unanswered],
})

function orders(script: Script): Move[][] {
  const all: Move[][] = []
  const walk = (m: Model, moves: Move[]) => {
    const can = enabled(script, m)
    if (can.length === 0) {
      all.push(moves)
      return
    }
    for (const action of can) {
      const next = copy(m)
      const done = apply(script, next, action)
      walk(next, [...moves, { action, done }])
    }
  }
  walk({ opened: 0, read: 0, held: [], started: [], ended: [], finished: false, stopped: false, over: false, unanswered: [] }, [])
  return all
}

function nameOf(script: Script, moves: Move[]): string {
  return moves.map(({ action }) => (action.kind === 'say' ? `say ${script.segments[action.segment]?.name}` : action.kind)).join(', ')
}

function world(on: On): MockClock {
  const clock = mock.clock(on)
  mock.env(on, { HOME: '/home/u' })
  agentStore(on, { a1: { harness: 'codex' } })
  on('agent.list', () => ({ value: [agentInfo({ id: 'a1', description: 'parent', type: 'via:codex' })] }))
  on('session.messages', () => ({ value: [] }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 0, isLink: false } }))
  pinned(on)
  pluginData(on)
  on('fs.write', () => ({ value: undefined }))
  on('process.run', () => ({ value: NODE }))
  return clock
}

type Use = { id: string; title: string; input: Record<string, unknown> }
type Answer = { use: Use; result: { result?: unknown; isError?: boolean; deny?: string }; opened: number; over: boolean; stopped: boolean }
type Op = { kind: 'step' | 'answer'; settled: () => boolean }
type Followed = {
  heard: TurnStepChunk[]
  uses: Use[]
  crowded: number[]
  answers: Answer[]
  last: TurnStepResult | undefined
  lastFrom: number
  stoppedAt: number | undefined
  unanswered: number
}

async function follow($: Dollar, r: Relay, clock: MockClock, moves: Move[]): Promise<Followed> {
  const f: Followed = { heard: [], uses: [], crowded: [], answers: [], last: undefined, lastFrom: 0, stoppedAt: undefined, unanswered: 0 }
  let op: Op | undefined
  let unanswered: Use[] = []
  let index = 0
  let stopping = false
  let failure: unknown
  const watch = (kind: Op['kind'], running: Promise<unknown>): Op => {
    let settled = false
    void running.then(
      () => {
        settled = true
      },
      (error: unknown) => {
        failure = error
        settled = true
      },
    )
    return { kind, settled: () => settled }
  }
  const settle = async (expectDone: boolean, what: string) => {
    await clock.settle()
    if (failure !== undefined) throw failure
    if (op === undefined) return
    const done = op.settled()
    if (expectDone && !done) throw new Error(`invariant 4, no step stays pending: ${what} still waits on the harness`)
    if (!expectDone && done) throw new Error(`invariant 2, never before the harness ended it: ${what} ended before the harness said so`)
    if (done) op = undefined
  }
  const step = (): Op => {
    const stream = $.turn.step({ ...STEP, index })
    index += 1
    const from = f.heard.length
    const done = (async () => {
      const chunks: TurnStepChunk[] = []
      for (;;) {
        const next = await stream.next()
        if (!next.done) {
          chunks.push(next.value)
          f.heard.push(next.value)
          continue
        }
        f.last = next.value
        f.lastFrom = from
        const tools = chunks.flatMap((c) => (c.kind === 'tool' && c.name === STEP_TOOL ? [c] : []))
        if (tools.length > 1) f.crowded.push(tools.length)
        for (const tool of tools) {
          const json = chunks.map((c) => (c.kind === 'input' && c.index === tool.index ? c.json : '')).join('')
          const input = JSON.parse(json || '{}') as Record<string, unknown>
          const use = { id: tool.id, title: String(input.title), input }
          f.uses.push(use)
          unanswered.push(use)
        }
        return
      }
    })()
    return watch('step', done)
  }
  const answer = (): Op => {
    const [use, ...rest] = unanswered
    unanswered = rest
    if (use === undefined) throw new Error('the order answers a call no step emitted')
    const done = $.tool.call({ tool: STEP_TOOL, tool_use_id: use.id, ...use.input } as never).then((result) => {
      f.answers.push({ use, result: result as Answer['result'], opened: r.opened, over: r.over, stopped: stopping })
    })
    return watch('answer', done)
  }
  for (const [at, { action, done }] of moves.entries()) {
    const what = `after ${at + 1} moves, the ${op?.kind ?? action.kind}`
    if (action.kind === 'say') {
      r.open()
      await settle(done, what)
    } else if (action.kind === 'stop') {
      if (op === undefined) throw new Error('the order stops nothing')
      f.stoppedAt = r.pulled
      stopping = true
      await clock.advance(1)
      stopping = false
      if (failure !== undefined) throw failure
      if (!op.settled()) throw new Error(`invariant 4, no step stays pending: the stopped ${op.kind} still waits`)
      op = undefined
    } else {
      op = action.kind === 'step' ? step() : answer()
      await settle(done, what)
    }
  }
  if (op !== undefined) throw new Error(`invariant 4, no step stays pending: the ${op.kind} still waits when the order ends`)
  f.unanswered = unanswered.length
  return f
}

const textOf = (chunks: TurnStepChunk[]) => chunks.map((c) => (c.kind === 'text' ? c.text : '')).join('')

function check(script: Script, f: Followed, pulled: number) {
  const said = script.segments.flatMap((s, at) => s.pieces.flatMap((p) => p.said.map((one) => ({ one, at }))))
  const calls = said.flatMap(({ one }) => (one.kind === 'call' ? [one] : []))
  const ends = said.flatMap(({ one, at }) => (one.kind === 'end' ? [{ ...one, at }] : []))

  const ids = f.uses.map((u) => u.id)
  expect(new Set(ids).size, 'invariant 1, one answer per step tool_use: a tool_use id came twice').toBe(ids.length)
  expect(f.answers.map((a) => a.use.id).sort(), 'invariant 1, one answer per step tool_use').toEqual([...ids].sort())
  expect(f.crowded, 'invariant 1, one answer per step tool_use: a step carried more than one').toEqual([])
  for (const a of f.answers) expect(a.result.deny, `invariant 1, one answer per step tool_use: ${a.use.title} was refused`).toBeUndefined()

  for (const a of f.answers) {
    if (a.stopped) continue
    const call = calls.find((c) => c.title === a.use.title)
    expect(call, `invariant 2, its own output: ${a.use.title} names no call the harness made`).toBeDefined()
    const end = ends.find((e) => e.id === call?.id)
    const others = ends.filter((e) => e.id !== call?.id).map((e) => e.output)
    expect(others, `invariant 2, its own output: ${a.use.title} was answered with another call's`).not.toContain(a.result.result)
    if (end !== undefined && end.at < a.opened) {
      expect(a.result.result, `invariant 2, its own output: ${a.use.title}`).toBe(end.output)
      expect(a.result.isError === true, `invariant 2, its own output: whether ${a.use.title} failed`).toBe(end.failed)
    } else {
      expect(a.over, `invariant 2, never before the harness ended it: ${a.use.title} was answered while the run went on`).toBe(true)
      expect(a.result.result, `invariant 2, never before the harness ended it: ${a.use.title}`).not.toBe(end?.output)
    }
  }

  expect(f.last?.stopReason, 'invariant 4, the run ends with its turn').toBe('end_turn')
  expect(f.unanswered, 'invariant 4, no call stays unanswered').toBe(0)

  const heard = textOf(f.heard)
  const stoppedAt = f.stoppedAt
  if (stoppedAt !== undefined)
    for (const { one, at } of said)
      if (one.kind === 'text' && at < stoppedAt) expect(heard, `invariant 5, a stopped step loses nothing: ${one.text}`).toContain(one.text)

  const texts = said.flatMap(({ one, at }) => (one.kind === 'text' && at < pulled ? [one] : []))
  const lastMessage = texts
    .filter((t) => t.message === texts.at(-1)?.message)
    .map((t) => t.text)
    .join('')
    .trim()
  const before = textOf(f.heard.slice(0, f.lastFrom))
  const answer = textOf(f.heard.slice(f.lastFrom))
  const repeats = lastMessage === '' ? [] : positions(answer, lastMessage)
  const readings = [heard, ...repeats.map((at) => before + answer.slice(0, at) + answer.slice(at + lastMessage.length))]
  expect(
    readings.some((reading) =>
      onceInOrder(
        reading,
        texts.map((t) => t.text),
      ),
    ),
    `invariant 3, every text once and in order, the answer repeating only the last message: ${JSON.stringify(heard)}`,
  ).toBe(true)
}

function positions(text: string, part: string): number[] {
  const found: number[] = []
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + 1)) found.push(at)
  return found
}

function onceInOrder(heard: string, texts: string[]): boolean {
  let from = 0
  for (const t of texts) {
    const found = heard.indexOf(t)
    if (found < from || heard.split(t).length !== 2) return false
    from = found
  }
  return true
}

for (const script of SCRIPTS)
  describe(script.name, () => {
    for (const moves of orders(script))
      test(nameOf(script, moves), { plugins: [STOPPER] }, async ($, on) => {
        const clock = world(on)
        const r = relay(on, script)
        await $.turn.start({ turnId: STEP.turnId, agentId: STEP.agentId, text: 'go' })
        check(script, await follow($, r, clock, moves), r.pulled)
      })
  })
