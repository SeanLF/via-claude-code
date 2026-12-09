import { expect, test } from 'claude-code/testing'
import { compactionOutput } from '../hooks/harness/core/events'
import { relayEvents } from '../hooks/harness/core/relay-events'
import { drawCall } from '../hooks/run/render'
import { arrange, runTurn } from './helpers'

const update = (u: Record<string, unknown>) => JSON.stringify({ sessionId: 's', update: u })
const texts = (node: unknown): string[] =>
  typeof node === 'string'
    ? [node]
    : typeof node === 'object' && node !== null && 'children' in node
      ? ((node as { children?: unknown[] }).children ?? []).flatMap(texts)
      : []

test("an ACP agent's compaction is one row, its summary the row's output after the context it started from", () => {
  const parse = relayEvents()
  parse(JSON.stringify({ relay: 'steered' }))
  parse(update({ sessionUpdate: 'usage_update', used: 412_345, size: 1_000_000 }))
  expect(parse(update({ sessionUpdate: 'compaction_update', compactionId: 'c1', status: 'in_progress' }))).toEqual([
    { k: 'call', id: 'compaction:c1', kind: 'compact', title: 'conversation' },
  ])
  parse(update({ sessionUpdate: 'compaction_summary_chunk', compactionId: 'c1', content: { type: 'text', text: 'Kept the ' } }))
  parse(update({ sessionUpdate: 'compaction_summary_chunk', compactionId: 'c1', content: { type: 'text', text: 'plan.' } }))
  expect(parse(update({ sessionUpdate: 'compaction_update', compactionId: 'c1', status: 'completed' }))).toEqual([
    { k: 'called', id: 'compaction:c1', output: '412k tokens\n\nKept the plan.', failed: false },
  ])
  expect(parse(update({ sessionUpdate: 'compaction_update', compactionId: 'c1', status: 'completed' }))).toEqual([])
})

test('a compaction that fails says why, one never seen starting is announced as it ends', () => {
  const parse = relayEvents()
  parse(JSON.stringify({ relay: 'steered' }))
  expect(parse(update({ sessionUpdate: 'compaction_update', compactionId: 'c2', status: 'failed', error: 'model refused' }))).toEqual([
    { k: 'call', id: 'compaction:c2', kind: 'compact', title: 'conversation' },
    { k: 'called', id: 'compaction:c2', output: 'model refused', failed: true },
  ])
})

test('the reason shows unless it is the usual threshold', () => {
  expect(compactionOutput({ before: 500, why: 'manual' })).toBe('500 tokens · manual')
  expect(compactionOutput({})).toBe('')
})

test('a compaction row reads as Claude Code reads its own: one line, the summary behind ctrl+o', () => {
  const props = {
    tool_use_id: 't',
    tool: 'mcp__plugin_via_step__step',
    input: { kind: 'compact', title: 'conversation' },
    isRunning: false,
    isErrored: false,
    isInterrupted: false,
    output: '180k → 12k tokens\n\nKept the plan.',
  }
  expect(texts(drawCall({ ...props, isRunning: true, output: undefined })).join('')).toBe('Compacting conversation')
  const folded = texts(drawCall(props)).join('|')
  expect(folded).toContain('Compacted| |conversation|  ⎿  180k → 12k tokens')
  expect(folded).not.toContain('Kept the plan.')
  expect(folded).toContain('ctrl+o to expand')
  expect(texts(drawCall({ ...props, isExpanded: true })).join('|')).toContain('Kept the plan.')
})

const OPENING = [{ relay: 'session', sessionId: 'pi-a1' }, { relay: 'model', name: 'openrouter/kimi' }, { relay: 'steered' }]
const piRun = (events: unknown[]) => [{ stream: 'stdout' as const, text: `${events.map((event) => JSON.stringify(event)).join('\n')}\n` }]
const compacted = (status: string, extra: Record<string, unknown> = {}) => ({
  sessionId: 'pi-a1',
  update: { sessionUpdate: 'compaction_update', compactionId: 'c1', status, ...extra },
})
const done = compacted('completed', { summary: [{ type: 'text', text: 's' }] })

test('a task that compacted on the way and then said nothing still ended with no answer', async ($, on) => {
  arrange(on, [], piRun([...OPENING, compacted('in_progress'), done]))
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: 'go' })
  const { result } = await runTurn($)
  expect(result.answer).toContain('pi ended with no answer')
})

test('a /compact whose compaction failed is not answered as compacted', async ($, on) => {
  arrange(on, [], piRun([...OPENING, compacted('in_progress'), compacted('failed', { error: 'no model' })]))
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: '/compact' })
  const { result } = await runTurn($)
  expect(result.answer).not.toContain('Compacted the conversation.')
  expect(result.answer).toContain('pi ended with no answer')
})

test('a /compact that compacted and said nothing answers that it compacted', async ($, on) => {
  arrange(on, [], piRun([...OPENING, compacted('in_progress'), done]))
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: '/compact' })
  const { result } = await runTurn($)
  expect(result.answer).toContain('Compacted the conversation.')
})
