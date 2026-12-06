import type { TurnStepResult } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import * as steps from '../hooks/acp/steps'
import { agentStore, NODE, pinned, pluginData, run, STEP } from './helpers'

async function finish(stream: ReturnType<typeof steps.pump>): Promise<TurnStepResult> {
  for (;;) {
    const next = await stream.next()
    if (next.done) return next.value
  }
}

const settle = async () => {
  for (let i = 0; i < 30; i += 1) await Promise.resolve()
}

test('a later step joins one retained producer read through bounded waits, advancing the producer once', async () => {
  let release = () => {}
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  let starts = 0
  const job: steps.Job = {
    turnId: 't1',
    count: 0,
    abort: new AbortController(),
    outputs: new Map(),
    held: [{ kind: 'call-start', id: 'one', input: { kind: 'execute', title: 'synthetic command' }, usage: null }],
    gen: (async function* () {
      starts += 1
      await pending
      yield { kind: 'text' as const, index: 0, text: 'finished after silence' }
      return { turnId: 't1', index: 1, answer: 'finished after silence', toolUses: [], stopReason: 'end_turn' as const, usage: null }
    })(),
  }
  const world: steps.Steps = {
    tool: 'mcp__plugin_via_step__step',
    spawns: new Map(),
    jobs: new Map([['fixture', job]]),
    calls: new Map(),
    handed: new Map(),
  }
  const timers: { wake: () => void; cancelled: boolean }[] = []
  let waits = 0
  const wait = () => {
    waits += 1
    return steps.waitStep(world, 'fixture', 't1', (wake) => {
      const timer = { wake, cancelled: false }
      timers.push(timer)
      return {
        cancel: () => {
          timer.cancelled = true
        },
      }
    })
  }
  const event = { turnId: 't1', index: 0, agentId: 'fixture' }
  expect((await finish(steps.pump(world, job, event, job.abort.signal, wait))).stopReason).toBe('tool_use')
  const answer = finish(steps.pump(world, job, { ...event, index: 1 }, job.abort.signal, wait))
  await settle()
  expect(waits).toBe(1)
  expect(starts).toBe(1)
  for (let i = 0; i < 3; i += 1) {
    timers[i]?.wake()
    await settle()
    expect(waits).toBe(i + 2)
    expect(starts).toBe(1)
    expect(timers[i]?.cancelled).toBe(true)
  }
  release()
  expect((await answer).answer).toBe('finished after silence')
  expect(starts).toBe(1)
  expect(timers.every((timer) => timer.cancelled)).toBe(true)
})

test('an aborted run ends its step instead of waiting again for a read that never settles', async () => {
  const job: steps.Job = {
    turnId: 't1',
    count: 0,
    abort: new AbortController(),
    outputs: new Map(),
    held: [],
    gen: (async function* () {
      await new Promise<never>(() => {})
      yield { kind: 'text' as const, index: 0, text: 'never' }
      return { turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage: null }
    })(),
  }
  const world: steps.Steps = {
    tool: 'mcp__plugin_via_step__step',
    spawns: new Map(),
    jobs: new Map([['fixture', job]]),
    calls: new Map(),
    handed: new Map(),
  }
  let waits = 0
  const wait = () => {
    waits += 1
    if (waits > 3) throw new Error('waited again on an aborted run')
    return steps.waitStep(world, 'fixture', 't1', (wake) => {
      if (job.abort.signal.aborted) void Promise.resolve().then(wake)
      else job.abort.signal.addEventListener('abort', wake, { once: true })
      return { cancel: () => {} }
    })
  }
  const first = finish(steps.pump(world, job, { turnId: 't1', index: 0, agentId: 'fixture' }, new AbortController().signal, wait))
  await settle()
  await steps.endJob(world, 'fixture')
  const result = await first
  expect(result.stopReason).toBe('end_turn')
  expect(waits).toBeLessThanOrEqual(2)
})

test('a replaced run is never read by the step that held the old one', async () => {
  let newerReads = 0
  const job: steps.Job = {
    turnId: 't1',
    count: 0,
    abort: new AbortController(),
    outputs: new Map(),
    held: [],
    gen: (async function* () {
      await new Promise<never>(() => {})
      return { turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage: null }
    })(),
  }
  const newer: steps.Job = {
    turnId: 't2',
    count: 0,
    abort: new AbortController(),
    outputs: new Map(),
    held: [],
    gen: (async function* () {
      newerReads += 1
      yield* []
      return { turnId: 't2', index: 0, answer: 'new turn', toolUses: [], stopReason: 'end_turn' as const, usage: null }
    })(),
  }
  const world: steps.Steps = {
    tool: 'mcp__plugin_via_step__step',
    spawns: new Map(),
    jobs: new Map([['fixture', job]]),
    calls: new Map(),
    handed: new Map(),
  }
  const old = finish(
    steps.pump(world, job, { turnId: 't1', index: 0, agentId: 'fixture' }, new AbortController().signal, () =>
      steps.waitStep(world, 'fixture', 't1', (wake) => {
        void Promise.resolve().then(wake)
        return { cancel: () => {} }
      }),
    ),
  )
  await settle()
  await steps.endJob(world, 'fixture')
  world.jobs.set('fixture', newer)
  expect((await old).stopReason).toBe('end_turn')
  expect(world.jobs.get('fixture')).toBe(newer)
  expect(newerReads).toBe(0)
})

test('a tool call joins the read an earlier step left pending, in order', async () => {
  let release = () => {}
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const job: steps.Job = {
    turnId: 't1',
    count: 0,
    abort: new AbortController(),
    outputs: new Map(),
    held: [],
    gen: (async function* () {
      await pending
      yield { kind: 'call-end' as const, id: 'one', output: 'first', failed: false }
      yield { kind: 'call-end' as const, id: 'one', output: 'second', failed: false }
      return { turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage: null }
    })(),
  }
  const world: steps.Steps = {
    tool: 'mcp__plugin_via_step__step',
    spawns: new Map(),
    jobs: new Map([['fixture', job]]),
    calls: new Map([['toolu_one', { agentId: 'fixture', id: 'one' }]]),
    handed: new Map(),
  }
  await steps.waitStep(world, 'fixture', 't1', (wake) => {
    void Promise.resolve().then(wake)
    return { cancel: () => {} }
  })
  const answer = steps.answerCall(world, 'toolu_one', new AbortController().signal, (agentId, turnId) =>
    steps.waitStep(world, agentId, turnId, (wake) => {
      void Promise.resolve().then(wake)
      return { cancel: () => {} }
    }),
  )
  await settle()
  release()
  expect(await answer).toEqual({ result: 'first' })
})

function fixture(gen: steps.Job['gen']) {
  const logs: string[] = []
  const job: steps.Job = {
    turnId: 't1',
    count: 0,
    abort: new AbortController(),
    outputs: new Map(),
    held: [],
    gen,
    log: (event) => logs.push(event),
    process: { pid: 42, exit: 7 },
  }
  const world: steps.Steps = {
    tool: 'mcp__plugin_via_step__step',
    spawns: new Map(),
    jobs: new Map([['fixture', job]]),
    calls: new Map([['toolu_one', { agentId: 'fixture', id: 'one' }]]),
    handed: new Map(),
  }
  const event = { turnId: 't1', index: 0, agentId: 'fixture' }
  const pump = (wait: () => Promise<void>) => steps.pump(world, job, event, new AbortController().signal, wait)
  return { job, world, logs, pump }
}

const silent = () => new Promise<void>(() => {})
const answer = { turnId: 't1', index: 0, answer: 'finished', toolUses: [], stopReason: 'end_turn' as const, usage: null }
const transportError = () => Object.assign(new TypeError('private text and paths'), { code: 'ECONNRESET' })

for (const updates of [[], ['first', ' second', ' third']]) {
  test(`a producer rejection after ${updates.length} updates keeps partial text and reports a failed step`, async () => {
    const { world, logs, pump } = fixture(
      (async function* () {
        for (const text of updates) yield { kind: 'text' as const, index: 0, text }
        throw transportError()
      })(),
    )
    const stream = pump(silent)
    for (const text of updates) expect((await stream.next()).value).toEqual({ kind: 'text', index: 0, text })
    expect((await stream.next()).value).toMatchObject({ kind: 'text', text: expect.stringContaining('run failed') })
    expect((await stream.next()).value).toEqual({ kind: 'stop', stopReason: null, usage: null })
    const first = await finish(stream)
    expect(first.stopReason).toBe(null)
    expect(first.answer.startsWith(updates.join(''))).toBe(true)
    expect(world.jobs.size).toBe(0)
    expect(logs.map((line) => JSON.parse(line))).toEqual([
      {
        event: 'step-rejected',
        branch: 'producer',
        errorType: 'TypeError',
        errorCode: 'ECONNRESET',
        stage: updates.length === 0 ? 'before-first-update' : 'after-updates',
        pid: 42,
        exit: 7,
      },
    ])
  })
}

test('a quiet producer stays attached when a rejected wait recovers', async () => {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  let reads = 0
  const { job, logs, pump } = fixture(
    (async function* () {
      reads += 1
      await held
      yield { kind: 'text' as const, index: 0, text: 'finished' }
      return answer
    })(),
  )
  job.process = { pid: 42 }
  const delays: number[] = []
  job.retry = async (ms) => {
    delays.push(ms)
  }
  let waits = 0
  const result = await finish(
    pump(() => {
      waits += 1
      if (waits === 1) return Promise.reject(transportError())
      release()
      return silent()
    }),
  )
  expect(result).toEqual(answer)
  expect(reads).toBe(1)
  expect(job.abort.signal.aborted).toBe(false)
  expect(delays).toEqual([100])
  expect(logs.map((line) => JSON.parse(line))).toEqual([
    { event: 'step-rejected', branch: 'wait', errorType: 'TypeError', errorCode: 'ECONNRESET', stage: 'before-first-update', pid: 42 },
  ])
})

test('repeated wait rejections fail the held tool, then report an unknown turn with bounded cleanup', async () => {
  const { job, world, logs, pump } = fixture(
    (async function* () {
      yield* []
      await silent()
      return answer
    })(),
  )
  const delays: number[] = []
  let cleanups = 0
  job.retry = async (ms) => {
    delays.push(ms)
  }
  job.process = {
    pid: 42,
    stop: async () => {
      cleanups += 1
      return false
    },
  }
  const tool = await steps.answerCall(world, 'toolu_one', job.abort.signal, async () => {
    throw transportError()
  })
  expect(tool).toMatchObject({ result: expect.stringContaining('could not verify'), isError: true })
  expect(delays).toEqual([100, 250, 500])
  expect(logs).toHaveLength(4)
  expect(job.abort.signal.aborted).toBe(true)
  const result = await finish(pump(silent))
  expect(result.stopReason).toBe(null)
  expect(result.answer).toContain('run status is unknown')
  expect(cleanups).toBe(1)
})

for (const persistent of [false, true]) {
  test(`a real hook turn with ${persistent ? 'persistent' : 'transient'} wait rejection starts its relay once`, async ($, on) => {
    const clock = mock.clock(on)
    mock.env(on, { HOME: '/home/u' })
    agentStore(on, { a1: { harness: 'codex', mode: 'default' } })
    pluginData(on)
    pinned(on)
    on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 0, isLink: false } }))
    on('fs.remove', () => ({ value: undefined }))
    on('process.run', () => ({ value: NODE }))
    on('session.messages', () => ({ value: [] }))
    on('turn.start', (_, e) => ({ turnId: e.turnId }))
    const logs: string[] = []
    on('ui.log', (_, e) => {
      logs.push(e.text)
      return { value: undefined }
    })
    let release!: () => void
    const quiet = new Promise<void>((resolve) => {
      release = resolve
    })
    let waits = 0
    on('viaSteps.wait', (_, e, next) => {
      waits += 1
      if (persistent || waits === 1) return { deny: 'stub engine wait rejected' }
      release()
      return next(e)
    })
    let writes = 0
    let stopFile: string | undefined
    on('fs.write', (_, e) => {
      if (e.path === stopFile) {
        writes += 1
        release()
      }
      return { value: undefined }
    })
    let spawns = 0
    on('process.spawn', async function* (_, e) {
      spawns += 1
      stopFile = e.env?.RELAY_STOP
      yield {
        stream: 'stdout',
        text: '{"relay":"started","pid":42}\n{"relay":"session","sessionId":"s1","cwd":"/repo"}\n{"relay":"steered"}\n',
      }
      await quiet
      if (!persistent) {
        yield {
          stream: 'stdout',
          text: '{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"finished"}}}\n',
        }
      }
      yield { stream: 'stdout', text: '{"relay":"cleanup","groupExited":true}\n' }
      return { value: { code: 0, signal: null } }
    })
    await $.turn.start({ turnId: STEP.turnId, agentId: STEP.agentId, text: 'go' })
    const pending = run($)
    await clock.settle()
    for (const ms of [100, 250, 500]) {
      await clock.advance(ms)
      await clock.settle()
    }
    const { chunks, result } = await pending
    expect(spawns).toBe(1)
    expect(writes).toBe(persistent ? 1 : 0)
    expect(result.stopReason).toBe(persistent ? null : 'end_turn')
    expect(result.answer).toContain(persistent ? 'run status is unknown' : 'finished')
    expect(result.answer).not.toContain('could not verify')
    expect(chunks.at(-1)).toMatchObject({ kind: 'stop', stopReason: result.stopReason })
    expect(logs.some((line) => line.includes('"branch":"wait"'))).toBe(true)
    if (persistent) {
      const again = await run($, { ...STEP, index: 1 })
      expect(again.result.stopReason).toBe(null)
      expect(again.result.answer).toBe(result.answer)
      expect(spawns).toBe(1)
    }
  })
}
