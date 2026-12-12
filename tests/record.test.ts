import { expect, test } from 'claude-code/testing'
import { createRecord, forgetRecord, type Records, recordOf, updateRecord } from '../hooks/agents/record'

type Engine = Parameters<typeof createRecord>[1]

function memory() {
  const held = new Map<string, unknown>()
  const logged: string[] = []
  const $ = {
    store: {
      get: async (key: string) => held.get(key),
      set: async (key: string, value: unknown) => {
        held.set(key, value)
      },
      delete: async (key: string) => {
        held.delete(key)
      },
      keys: async () => [...held.keys()],
    },
    ui: { log: (text: string) => logged.push(text) },
  }
  return { held, $: $ as unknown as Engine, logged }
}

test('the store keeps the newest 50 agents by its own keys, with no index', async () => {
  const { held, $ } = memory()
  const w: Records = { records: new Map() }
  for (let i = 0; i < 51; i += 1) void createRecord(w, $, `a${i}`, { harness: 'pi', handback: false, mode: 'default' })
  await w.writing
  const agentKeys = [...held.keys()].filter((key) => key.startsWith('agent:'))
  expect(held.has('agent-ids')).toBe(false)
  expect(agentKeys).toHaveLength(50)
  expect(held.has('agent:a0')).toBe(false)
  expect(held.has('agent:a50')).toBe(true)
})

test('an agent created again moves to the newest place, so the next spawn does not evict it', async () => {
  const { held, $ } = memory()
  const w: Records = { records: new Map() }
  for (let i = 0; i < 50; i += 1) void createRecord(w, $, `a${i}`, { harness: 'pi', handback: false, mode: 'default' })
  void createRecord(w, $, 'a0', { harness: 'pi', handback: false, mode: 'default' })
  void createRecord(w, $, 'a50', { harness: 'pi', handback: false, mode: 'default' })
  await w.writing
  expect(held.has('agent:a0')).toBe(true)
  expect(held.has('agent:a1')).toBe(false)
})

test('a new process reads the record another process wrote, with its latest changes', async () => {
  const { $ } = memory()
  const old: Records = { records: new Map() }
  await createRecord(old, $, 'a1', { harness: 'codex', handback: true, mode: 'auto' })
  await updateRecord(old, $, 'a1', { report: 'done', handedBack: true })
  const fresh: Records = { records: new Map() }
  expect(await recordOf(fresh, $, 'a1')).toEqual({
    harness: 'codex',
    handback: true,
    mode: 'auto',
    sessionStored: true,
    report: 'done',
    handedBack: true,
  })
})

test('a store that refuses leaves the record in memory, and the step goes on', async () => {
  const $ = {
    store: {
      get: async () => {
        throw new Error('no store')
      },
      set: async () => {
        throw new Error('no store')
      },
      delete: async () => undefined,
      keys: async () => [],
    },
    ui: { log: (text: string) => logged.push(text) },
  } as unknown as Engine
  const logged: string[] = []
  const w: Records = { records: new Map() }
  await createRecord(w, $, 'a1', { harness: 'pi', handback: false, mode: 'default' })
  expect(await recordOf(w, $, 'a1')).toMatchObject({ harness: 'pi' })
  expect(await recordOf(w, $, 'a2')).toBeUndefined()
  expect(logged).toHaveLength(1)
  expect(logged[0]).toContain("runs in its harness's own default mode, without its last answer")
})

test('a long answer is stored by its end, so the store cannot fill; memory keeps it whole', async () => {
  const { held, $ } = memory()
  const w: Records = { records: new Map() }
  await createRecord(w, $, 'a1', { harness: 'pi', handback: false, mode: 'default' })
  const answer = `${'x'.repeat(100_000)}\n\n— answered by pi, kimi`
  await updateRecord(w, $, 'a1', { report: answer })
  const saved = (held.get('agent:a1') as { report: string }).report
  expect(saved.length).toBeLessThan(17_000)
  expect(saved.endsWith('— answered by pi, kimi')).toBe(true)
  expect(w.records.get('a1')?.report).toBe(answer)
})

test('the first write removes the keys older versions kept', async () => {
  const { held, $ } = memory()
  held.set('agents', { a0: { harness: 'pi', handback: false } })
  held.set('agent-ids', ['a0'])
  held.set('forgotten-ids', ['a0'])
  const w: Records = { records: new Map() }
  await createRecord(w, $, 'a1', { harness: 'pi', handback: false, mode: 'default' })
  expect(held.has('agents')).toBe(false)
  expect(held.has('agent-ids')).toBe(false)
  expect(held.has('forgotten-ids')).toBe(false)
})

test('forgetting an agent leaves a forgotten mark under its key, and no index or forgotten-ids list', async () => {
  const { held, $ } = memory()
  const w: Records = { records: new Map([['a1', { harness: 'pi', handback: false, mode: 'default' }]]) }
  held.set('agent:a1', { harness: 'pi', handback: false, mode: 'default' })
  await forgetRecord(w, $, 'a1')
  expect(w.records.has('a1')).toBe(false)
  expect(held.get('agent:a1')).toEqual({ forgotten: true })
  expect(held.has('agent-ids')).toBe(false)
  expect(held.has('forgotten-ids')).toBe(false)
})
