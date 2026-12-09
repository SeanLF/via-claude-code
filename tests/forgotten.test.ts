import { expect, mock, type TestBody, test } from 'claude-code/testing'
import { agentStore, arrange, ENV, expectPiSpawn, lines, ROOT, run, type Spawn, STEP, split } from './helpers'

type On = Parameters<TestBody>[1]

function forgottenStore(on: On, held: Map<string, unknown>) {
  on('store.get', { key: 'forgotten-ids' }, () => ({ value: held.get('forgotten-ids') }))
  on('store.set', { key: 'forgotten-ids' }, (_, event) => {
    held.set(event.key, event.value)
    return { value: undefined }
  })
}

test('a turn on an agent forgotten in another session answers that it was forgotten instead of resuming its gone session', async ($, on) => {
  const spawns: Spawn[] = []
  const store = arrange(on, spawns, split(lines))
  forgottenStore(on, store.held)
  store.seed('a1', { session: 'pi-a1' })
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: 'go' })
  await run($)
  expect(spawns).toHaveLength(1)
  store.held.delete('agent:a1')
  store.held.set('forgotten-ids', ['a1'])
  await $.turn.start({ turnId: 't2', agentId: 'a1', text: 'again' })
  const { result } = await run($, { ...STEP, turnId: 't2', messageCount: 2 })
  expect(spawns).toHaveLength(1)
  expect(result.answer).toBe('This agent was forgotten in another Claude Code session, so its pi session is gone. Start a new agent.')

  expect(store.held.has('agent:a1')).toBe(false)
})

test('a turn on an agent whose record the store still holds resumes as before', async ($, on) => {
  const spawns: Spawn[] = []
  const store = arrange(on, spawns, split(lines))
  forgottenStore(on, store.held)
  store.seed('a1', { session: 'pi-a1' })
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: 'go' })
  await run($)
  await $.turn.start({ turnId: 't2', agentId: 'a1', text: 'again' })
  const { result } = await run($, { ...STEP, turnId: 't2', messageCount: 2 })
  expect(spawns).toHaveLength(2)
  expectPiSpawn(spawns[1], ROOT, { session: 'pi-a1' })
  expect(spawns[1]?.input).toBe('again')
  expect(store.record('a1')?.session).toBe('pi-a1')
  expect(result.answer.endsWith('all done\n\n— answered by pi, openrouter/kimi')).toBe(true)
})

test('a turn whose record the store lost to the cap resumes its session when forgotten-ids lacks the id', async ($, on) => {
  const spawns: Spawn[] = []
  const store = arrange(on, spawns, split(lines))
  forgottenStore(on, store.held)
  store.seed('a1', { session: 'pi-a1' })
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: 'go' })
  await run($)
  expect(spawns).toHaveLength(1)
  store.held.delete('agent:a1')
  await $.turn.start({ turnId: 't2', agentId: 'a1', text: 'again' })
  const { result } = await run($, { ...STEP, turnId: 't2', messageCount: 2 })
  expect(spawns).toHaveLength(2)
  expectPiSpawn(spawns[1], ROOT, { session: 'pi-a1' })
  expect(spawns[1]?.input).toBe('again')
  expect(store.record('a1')?.session).toBe('pi-a1')
  expect(result.answer.endsWith('all done\n\n— answered by pi, openrouter/kimi')).toBe(true)
})

test('a forgotten agent answers that it was forgotten on a second turn too, and never spawns again', async ($, on) => {
  const spawns: Spawn[] = []
  const store = arrange(on, spawns, split(lines))
  forgottenStore(on, store.held)
  store.seed('a1', { session: 'pi-a1' })
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: 'go' })
  await run($)
  expect(spawns).toHaveLength(1)
  store.held.delete('agent:a1')
  store.held.set('forgotten-ids', ['a1'])
  const forgotten = 'This agent was forgotten in another Claude Code session, so its pi session is gone. Start a new agent.'
  await $.turn.start({ turnId: 't2', agentId: 'a1', text: 'again' })
  const second = await run($, { ...STEP, turnId: 't2', messageCount: 2 })
  expect(second.result.answer).toBe(forgotten)
  expect(spawns).toHaveLength(1)
  await $.turn.start({ turnId: 't3', agentId: 'a1', text: 'still there' })
  const third = await run($, { ...STEP, turnId: 't3', messageCount: 3 })
  expect(third.result.answer).toBe(forgotten)
  expect(spawns).toHaveLength(1)
})

test('a handback agent forgotten in another session hands back the forgotten answer once', async ($, on) => {
  const spawns: Spawn[] = []
  const store = arrange(on, spawns, split(lines))
  forgottenStore(on, store.held)
  store.seed('a1', { session: 'pi-a1', handback: true })
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: 'go' })
  await run($)
  expect(spawns).toHaveLength(1)
  store.held.delete('agent:a1')
  store.held.set('forgotten-ids', ['a1'])
  const forgotten = 'This agent was forgotten in another Claude Code session, so its pi session is gone. Start a new agent.'
  await $.turn.start({ turnId: 't2', agentId: 'a1', text: 'again' })
  const step = { ...STEP, turnId: 't2', messageCount: 2 }
  const first = await run($, step)
  expect(first.result.toolUses).toEqual([{ name: 'SubagentHandback', input: { message: forgotten } }])
  const again = await run($, step)
  const handbacks = [...first.result.toolUses, ...again.result.toolUses].filter((use) => use.name === 'SubagentHandback')
  expect(handbacks).toHaveLength(1)
  expect(again.result.answer).toBe(forgotten)
  expect(spawns).toHaveLength(1)

  expect(store.held.has('agent:a1')).toBe(false)
})

test('resuming an agent forgotten in another session does not write its record back to the store', async ($, on) => {
  mock.env(on, ENV)
  const store = agentStore(on)
  forgottenStore(on, store.held)
  on('session.cwd', () => ({ value: '/work' }))
  on('agent.spawn', () => ({ model: 'gpt', agentId: 'c1' }))
  const spawn = { tool_use_id: 'toolu_1', subagentType: 'via:codex', prompt: 'go', description: 'd' }
  const engine = { provider: { plugin: 'engine', tier: 'core' }, parentModel: 'haiku', background: true, fork: false } as const
  await $.agent.spawn({ ...spawn, ...engine })
  store.seed('c1', { harness: 'codex', session: 'cs-1' })
  await $.agent.spawn({ ...spawn, ...engine, resume: 'c1' } as never)
  store.held.delete('agent:c1')
  store.held.set('forgotten-ids', ['c1'])
  await $.agent.spawn({ ...spawn, ...engine, resume: 'c1' } as never)
  expect(store.held.has('agent:c1')).toBe(false)
})

test('resuming an agent forgotten elsewhere from a session that never held it does not bring its record back', async ($, on) => {
  mock.env(on, ENV)
  const store = agentStore(on)
  forgottenStore(on, store.held)
  on('session.cwd', () => ({ value: '/work' }))
  on('agent.spawn', () => ({ model: 'gpt', agentId: 'c1' }))
  store.held.set('forgotten-ids', ['c1'])
  const spawn = { tool_use_id: 'toolu_1', subagentType: 'via:codex', prompt: 'go', description: 'd' }
  const engine = { provider: { plugin: 'engine', tier: 'core' }, parentModel: 'haiku', background: true, fork: false } as const
  await $.agent.spawn({ ...spawn, ...engine, resume: 'c1' } as never)
  expect(store.held.has('agent:c1')).toBe(false)
  expect(store.held.get('agent-ids')).toBeUndefined()
})

test('a forget that lands while a turn starts answers that it was forgotten instead of resuming', async ($, on) => {
  const spawns: Spawn[] = []
  const store = arrange(on, spawns, split(lines))
  let pending: unknown[] | undefined
  on('store.get', { key: 'forgotten-ids' }, () => ({
    value: pending === undefined ? undefined : pending.length > 1 ? pending.shift() : pending[0],
  }))
  store.seed('a1', { session: 'pi-a1' })
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: 'go' })
  await run($)
  expect(spawns).toHaveLength(1)
  pending = [[], ['a1']]
  await $.turn.start({ turnId: 't2', agentId: 'a1', text: 'again' })
  const { result } = await run($, { ...STEP, turnId: 't2', messageCount: 2 })
  expect(result.answer).toBe('This agent was forgotten in another Claude Code session, so its pi session is gone. Start a new agent.')
  expect(spawns).toHaveLength(1)
})
