import type { TurnStepResult } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import * as steps from '../hooks/acp/steps'

async function finish(stream: ReturnType<typeof steps.pump>): Promise<TurnStepResult> {
  for (;;) {
    const next = await stream.next()
    if (next.done) return next.value
  }
}

test('a read that threw ends its step with an explicit answer, and is not kept', async () => {
  const job = steps.startJob('t1', () =>
    (async function* () {
      yield* []
      throw new Error('producer failed')
    })(),
  )
  const world: steps.Steps = {
    tool: 'mcp__plugin_via_step__step',
    spawns: new Map(),
    jobs: new Map([['fixture', job]]),
    calls: new Map(),
    handed: new Map(),
  }
  const event = { turnId: 't1', index: 0, agentId: 'fixture' }
  const never = () => new Promise<void>(() => {})
  const first = await finish(steps.pump(world, job, event, new AbortController().signal, never))
  expect(first.stopReason).toBe('end_turn')
  expect(first.answer).toContain('could not be followed')
  const second = await finish(steps.pump(world, job, { ...event, index: 1 }, new AbortController().signal, never))
  expect(second.stopReason).toBe('end_turn')
})

test('a tool call waits on a silent harness through the bounded wait, and a failed wait answers it', async () => {
  const job = steps.startJob('t1', () =>
    (async function* () {
      await new Promise<never>(() => {})
      return { turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage: null }
    })(),
  )
  const world: steps.Steps = {
    tool: 'mcp__plugin_via_step__step',
    spawns: new Map(),
    jobs: new Map([['fixture', job]]),
    calls: new Map([['toolu_one', { agentId: 'fixture', id: 'one' }]]),
    handed: new Map(),
  }
  let waits = 0
  const wait = () => {
    waits += 1
    return waits < 3 ? Promise.resolve() : Promise.reject(new Error('engine wait failed'))
  }
  const answer = await steps.answerCall(world, 'toolu_one', new AbortController().signal, wait, () => Promise.resolve(0))
  expect(waits).toBe(3)
  expect(answer).toEqual({ result: 'The harness run could not be followed: its producer or its wait failed.' })
  expect(steps.jobRunning(job)).toBe(false)
})

test('a tool call whose clock cannot be read ends its step as a failed wait does', async () => {
  const job = steps.startJob('t1', () =>
    (async function* () {
      await new Promise<never>(() => {})
      return { turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage: null }
    })(),
  )
  const world: steps.Steps = {
    tool: 'mcp__plugin_via_step__step',
    spawns: new Map(),
    jobs: new Map([['fixture', job]]),
    calls: new Map([['toolu_one', { agentId: 'fixture', id: 'one' }]]),
    handed: new Map(),
  }
  const answer = await steps.answerCall(
    world,
    'toolu_one',
    new AbortController().signal,
    () => Promise.resolve(),
    () => Promise.reject(new Error('clock failed')),
  )
  expect(answer).toEqual({ result: 'The harness run could not be followed: its producer or its wait failed.' })
  expect(steps.jobRunning(job)).toBe(false)
})
