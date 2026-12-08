import type * as v2 from '@agentclientprotocol/sdk/experimental/v2/unstable'
import type * as v1 from '@agentclientprotocol/sdk/unstable'
import { expect, test } from 'claude-code/testing'
import { relayEvents } from '../hooks/acp/events'
import type { Norm } from '../hooks/acp/norm'
import { translator } from '../relay/src/v1.mts'

const ROOT = 'root'
const CHILD = 'child'
const CWD = '/repo'

const text = (value: string): v1.ContentBlock & v2.ContentBlock => ({ type: 'text', text: value })
const usage: v1.Usage & v2.Usage = { totalTokens: 15, inputTokens: 10, outputTokens: 5 }

type Relay =
  | { readonly relay: 'session'; readonly sessionId: string; readonly cwd: string }
  | { readonly relay: 'steered' }
  | { readonly relay: 'prompt_done'; readonly stopReason: v1.StopReason; readonly usage: v1.Usage | null }
type Item = Relay | v1.SessionNotification

const heard = (update: v1.SessionUpdate, sessionId = ROOT, _meta?: v1.SessionNotification['_meta']): v1.SessionNotification => ({
  sessionId,
  update,
  ...(_meta ? { _meta } : {}),
})
const OPEN: Item[] = [{ relay: 'session', sessionId: ROOT, cwd: CWD }, { relay: 'steered' }]
const END = (stopReason: v1.StopReason = 'end_turn'): Item => ({ relay: 'prompt_done', stopReason, usage })

const asV1 = (items: readonly Item[]): Norm[] => {
  const parse = relayEvents()
  return items.flatMap((item) => parse(JSON.stringify(item)))
}

const asV2 = (items: readonly Item[]): Norm[] => {
  const parse = relayEvents()
  const t = translator()
  const lines = (notifications: readonly v2.UpdateSessionNotification[]) => notifications.flatMap((n) => parse(JSON.stringify(n)))
  return items.flatMap((item) => {
    if (!('relay' in item)) return lines(t.update(item))
    if (item.relay === 'prompt_done') return lines(t.promptEnded(ROOT, item.stopReason, item.usage))
    return [...parse(JSON.stringify(item)), ...(item.relay === 'steered' ? lines(t.promptStarted(ROOT)) : [])]
  })
}

const modelOption: v1.SessionConfigOption = {
  id: 'model',
  name: 'Model',
  category: 'model',
  type: 'select',
  currentValue: 'fast',
  options: [{ value: 'fast', name: 'Fast' }],
}

const CASES: readonly (readonly [name: string, items: readonly Item[], shows: readonly Norm['k'][]])[] = [
  [
    'unnamed text split by a tool call, and a thought',
    [
      ...OPEN,
      heard({ sessionUpdate: 'agent_thought_chunk', content: text('hmm') }),
      heard({ sessionUpdate: 'agent_message_chunk', content: text('Looking ') }),
      heard({ sessionUpdate: 'agent_message_chunk', content: text('now.') }),
      heard({ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Read a.ts', kind: 'read', status: 'in_progress' }),
      heard({
        sessionUpdate: 'tool_call_update',
        toolCallId: 't1',
        status: 'completed',
        content: [{ type: 'content', content: text('ok') }],
      }),
      heard({ sessionUpdate: 'agent_message_chunk', content: text('Done.') }),
      END(),
    ],
    ['steered', 'thinking', 'message', 'text', 'text', 'call', 'called', 'message', 'text', 'usage'],
  ],
  [
    'named messages and a non-text block',
    [
      ...OPEN,
      heard({ sessionUpdate: 'agent_message_chunk', messageId: 'm1', content: text('one') }),
      heard({ sessionUpdate: 'agent_message_chunk', messageId: 'm1', content: { type: 'resource_link', name: 'doc', uri: 'file:///doc' } }),
      heard({ sessionUpdate: 'agent_message_chunk', messageId: 'm2', content: text('two') }),
      END(),
    ],
    ['steered', 'message', 'text', 'text', 'message', 'text', 'usage'],
  ],
  [
    'a tool call that fails with a locations path and a raw output',
    [
      ...OPEN,
      heard({
        sessionUpdate: 'tool_call',
        toolCallId: 't1',
        title: `Run ${CWD}/x.sh`,
        kind: 'execute',
        status: 'in_progress',
        locations: [{ path: `${CWD}/x.sh` }],
      }),
      heard({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'failed', rawOutput: { output: 'boom', exit_code: 3 } }),
      END(),
    ],
    ['steered', 'call', 'called', 'usage'],
  ],
  [
    'a tool call that completes before it was seen starting, with a string raw output',
    [
      ...OPEN,
      heard({ sessionUpdate: 'tool_call_update', toolCallId: 't1', title: 'Fetch', kind: 'fetch', status: 'completed', rawOutput: 'body' }),
      END(),
    ],
    ['steered', 'call', 'called', 'usage'],
  ],
  [
    'a tool call with a diff and a new file',
    [
      ...OPEN,
      heard({ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Edit', kind: 'edit', status: 'in_progress' }),
      heard({
        sessionUpdate: 'tool_call_update',
        toolCallId: 't1',
        status: 'completed',
        content: [
          { type: 'diff', path: `${CWD}/src/a.ts`, oldText: 'one\ntwo\nthree', newText: 'one\n2\nthree' },
          { type: 'diff', path: `${CWD}/src/b.ts`, newText: 'new' },
        ],
      }),
      END(),
    ],
    ['steered', 'call', 'called', 'usage'],
  ],
  [
    "codex's terminal output and exit in the tool call's meta",
    [
      ...OPEN,
      heard({
        sessionUpdate: 'tool_call',
        toolCallId: 't1',
        title: 'Run ls',
        kind: 'execute',
        status: 'in_progress',
        _meta: { terminal_info: { terminal_id: 'x' } },
      }),
      heard({ sessionUpdate: 'tool_call_update', toolCallId: 't1', _meta: { terminal_output_delta: { terminal_id: 'x', data: 'a\n' } } }),
      heard({
        sessionUpdate: 'tool_call_update',
        toolCallId: 't1',
        status: 'failed',
        _meta: {
          terminal_output_delta: { terminal_id: 'x', data: 'b\n' },
          terminal_exit: { terminal_id: 'x', exit_code: 2, signal: null },
        },
      }),
      END(),
    ],
    ['steered', 'call', 'called', 'usage'],
  ],
  [
    'a plan',
    [
      ...OPEN,
      heard({
        sessionUpdate: 'plan',
        entries: [
          { content: 'Edit a.ts', priority: 'medium', status: 'in_progress' },
          { content: 'Test', priority: 'low', status: 'pending' },
        ],
      }),
      END(),
    ],
    ['steered', 'plan', 'usage'],
  ],
  [
    'a compaction with its summary, a usage update and a notice',
    [
      ...OPEN,
      heard({ sessionUpdate: 'usage_update', used: 120_000, size: 200_000 }),
      heard({ sessionUpdate: 'compaction_update', compactionId: 'c1', status: 'in_progress' }),
      heard({ sessionUpdate: 'compaction_summary_chunk', compactionId: 'c1', content: text('Kept the plan.') }),
      heard({ sessionUpdate: 'compaction_update', compactionId: 'c1', status: 'completed' }),
      heard({ sessionUpdate: 'notice', severity: 'warning', title: 'Slow down', description: 'Rate limited' }),
      END(),
    ],
    ['steered', 'usage', 'call', 'called', 'notice', 'usage'],
  ],
  [
    'a subagent that works, changes model, and ends',
    [
      ...OPEN,
      heard({ sessionUpdate: 'subagent_update', sessionId: CHILD, title: 'Reviewer', description: 'Reviews', state: { state: 'running' } }),
      heard({ sessionUpdate: 'config_option_update', configOptions: [modelOption] }, CHILD),
      heard({ sessionUpdate: 'agent_message_chunk', content: text('Looking.') }, CHILD),
      heard({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'Read', kind: 'read', status: 'in_progress' }, CHILD),
      heard({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed', rawOutput: 'text' }, CHILD),
      heard({ sessionUpdate: 'subagent_update', sessionId: CHILD, state: { state: 'idle', stopReason: 'end_turn' } }),
      END(),
    ],
    ['steered', 'child', 'of', 'of', 'of', 'of', 'of', 'child', 'usage'],
  ],
  [
    'a subagent that fails, and one that is cancelled',
    [
      ...OPEN,
      heard({ sessionUpdate: 'subagent_update', sessionId: CHILD, title: 'A', state: { state: 'running' } }),
      heard({
        sessionUpdate: 'subagent_update',
        sessionId: CHILD,
        state: { state: 'idle', stopReason: 'error', error: { code: -32603, message: 'bad' } },
      }),
      heard({ sessionUpdate: 'subagent_update', sessionId: 'other', title: 'B', state: { state: 'idle', stopReason: 'cancelled' } }),
      END(),
    ],
    ['steered', 'child', 'child', 'child', 'usage'],
  ],
  [
    'messages to a subagent, said when the prompt ends',
    [
      ...OPEN,
      heard({ sessionUpdate: 'subagent_update', sessionId: CHILD, title: 'Reviewer', state: { state: 'running' } }),
      heard({
        sessionUpdate: 'session_message',
        messageId: 'spawn',
        senderSessionId: ROOT,
        recipientSessionId: CHILD,
        content: [text('Review a.ts')],
      }),
      END(),
    ],
    ['steered', 'child', 'of', 'usage'],
  ],
  [
    'a prompt that stopped early',
    [...OPEN, heard({ sessionUpdate: 'agent_message_chunk', content: text('cut') }), END('max_tokens')],
    ['steered', 'message', 'text', 'usage', 'unfinished'],
  ],
  ['a refusal', [...OPEN, END('refusal')], ['steered', 'usage', 'unfinished']],
  [
    'updates v1 read as nothing',
    [
      ...OPEN,
      heard({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'x', description: 'y' }] }),
      heard({ sessionUpdate: 'session_info_update', title: 'T' }),
      END(),
    ],
    ['steered', 'usage'],
  ],
]

for (const [name, items, shows] of CASES) {
  test(`${name}: v1 lines and the same lines translated to v2 give the same events`, () => {
    const direct = asV1(items)
    expect(direct.map((n) => n.k)).toEqual(['session', ...shows])
    expect(asV2(items)).toEqual(direct)
  })
}

const line = (update: v2.SessionUpdate, sessionId = ROOT, _meta?: v2.UpdateSessionNotification['_meta']): string => {
  const notification: v2.UpdateSessionNotification = { sessionId, update, ...(_meta ? { _meta } : {}) }
  return JSON.stringify(notification)
}

const begin = () => {
  const parse = relayEvents()
  parse(JSON.stringify({ relay: 'session', sessionId: ROOT, cwd: CWD }))
  parse(JSON.stringify({ relay: 'steered' }))
  return parse
}

const base64 = (value: string) => btoa(value)
const bytes = (...values: number[]) => btoa(String.fromCharCode(...values))

const running = (id: string, title = 'Run'): v2.SessionUpdate => ({
  sessionUpdate: 'tool_call_update',
  toolCallId: id,
  title,
  kind: 'execute',
  status: 'in_progress',
})
const called = (id: string, output: string, failed = false): Norm => ({ k: 'called', id, output, failed })
const call = (id: string, title = 'Run'): Norm => ({ k: 'call', id, kind: 'execute', title })

test('a v2 tool call is one tool_call_update per id, started in progress and ended by its status', () => {
  const parse = begin()
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't1', title: 'Read', kind: 'read', status: 'pending' }))).toEqual([])
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'in_progress' }))).toEqual([
    { k: 'call', id: 't1', kind: 'read', title: 'Read' },
  ])
  expect(
    parse(
      line({
        sessionUpdate: 'tool_call_update',
        toolCallId: 't1',
        status: 'completed',
        content: [{ type: 'content', content: text('ok') }],
      }),
    ),
  ).toEqual([called('t1', 'ok')])
})

test('a cancelled tool call ends as failed, saying cancelled only when nothing else was said', () => {
  const parse = begin()
  parse(line(running('a')))
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'cancelled' }))).toEqual([called('a', 'cancelled', true)])
  parse(line(running('b')))
  expect(
    parse(
      line({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'b',
        status: 'cancelled',
        content: [{ type: 'content', content: text('partial') }],
      }),
    ),
  ).toEqual([called('b', 'partial', true)])
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'c', title: 'Never seen', status: 'cancelled' }))).toEqual([
    { k: 'call', id: 'c', kind: 'other', title: 'Never seen' },
    called('c', 'cancelled', true),
  ])
})

test('a paused tool call is neither started nor ended, and starts when it runs', () => {
  const parse = begin()
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'p', title: 'Wait', kind: 'execute', status: 'paused' }))).toEqual([])
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'p', status: 'in_progress' }))).toEqual([call('p', 'Wait')])
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'p', status: 'paused' }))).toEqual([])
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'p', status: 'completed', rawOutput: 'done' }))).toEqual([
    called('p', 'done'),
  ])
})

test('a native diff with a git patch shows its changed lines under its path', () => {
  const parse = begin()
  parse(line(running('e', 'Edit')))
  const patch = [
    `diff --git ${CWD}/src/a.ts ${CWD}/src/a.ts`,
    `--- ${CWD}/src/a.ts`,
    `+++ ${CWD}/src/a.ts`,
    '@@ -1,3 +1,3 @@',
    ' one',
    '-two',
    '+2',
    ' three',
    '\\ No newline at end of file',
  ].join('\n')
  expect(
    parse(
      line({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'e',
        status: 'completed',
        content: [
          {
            type: 'diff',
            changes: [{ operation: 'modify', path: `${CWD}/src/a.ts`, fileType: 'text' }],
            patch: { format: 'git_patch', text: patch },
          },
        ],
      }),
    ),
  ).toEqual([called('e', 'src/a.ts\n- two\n+ 2')])
})

test('a native diff without a patch lists its changes by operation and relative path', () => {
  const parse = begin()
  parse(line(running('e', 'Edit')))
  expect(
    parse(
      line({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'e',
        status: 'completed',
        content: [
          {
            type: 'diff',
            changes: [
              { operation: 'add', path: `${CWD}/img.png`, fileType: 'binary' },
              { operation: 'move', oldPath: `${CWD}/old.ts`, path: `${CWD}/new.ts` },
            ],
          },
        ],
      }),
    ),
  ).toEqual([called('e', 'add img.png\nmove new.ts')])
})

test("a tool call's content chunks append to its content before its output is read", () => {
  const parse = begin()
  parse(line(running('t')))
  const chunk = (value: string): v2.SessionUpdate => ({
    sessionUpdate: 'tool_call_content_chunk',
    toolCallId: 't',
    content: { type: 'content', content: text(value) },
  })
  expect(parse(line(chunk('first')))).toEqual([])
  parse(line(chunk('second')))
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' }))).toEqual([called('t', 'first\nsecond')])
})

test('a content update replaces what the chunks gathered, and later chunks append to it', () => {
  const parse = begin()
  parse(line(running('t')))
  parse(line({ sessionUpdate: 'tool_call_content_chunk', toolCallId: 't', content: { type: 'content', content: text('old') } }))
  parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't', content: [{ type: 'content', content: text('new') }] }))
  parse(line({ sessionUpdate: 'tool_call_content_chunk', toolCallId: 't', content: { type: 'content', content: text('more') } }))
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' }))).toEqual([called('t', 'new\nmore')])
})

test("an agent-owned terminal's output and exit code are its tool call's", () => {
  const parse = begin()
  parse(line(running('t')))
  parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't', content: [{ type: 'terminal', terminalId: 'term' }] }))
  parse(line({ sessionUpdate: 'terminal_update', terminalId: 'term', command: 'make', cwd: CWD, output: { data: base64('building\n') } }))
  parse(line({ sessionUpdate: 'terminal_output_chunk', terminalId: 'term', data: bytes(0xc3) }))
  parse(line({ sessionUpdate: 'terminal_output_chunk', terminalId: 'term', data: bytes(0xa9) }))
  parse(line({ sessionUpdate: 'terminal_output_chunk', terminalId: 'term', data: base64('\nfailed\n') }))
  parse(line({ sessionUpdate: 'terminal_update', terminalId: 'term', exitStatus: { exitCode: 2 } }))
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'failed' }))).toEqual([
    called('t', 'building\né\nfailed\nexit code 2', true),
  ])
})

test('a terminal snapshot replaces what its chunks gathered, and a terminal announced before its call is found', () => {
  const parse = begin()
  parse(line({ sessionUpdate: 'terminal_output_chunk', terminalId: 'early', data: base64('lost') }))
  parse(line({ sessionUpdate: 'terminal_update', terminalId: 'early', output: { data: base64('kept') }, exitStatus: { exitCode: 0 } }))
  parse(line({ sessionUpdate: 'terminal_output_chunk', terminalId: 'early', data: base64(' more') }))
  parse(line(running('t')))
  parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't', content: [{ type: 'terminal', terminalId: 'early' }] }))
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' }))).toEqual([called('t', 'kept more')])
})

test("a terminal's output is said only when the tool call said nothing else", () => {
  const parse = begin()
  parse(line(running('t')))
  parse(
    line({
      sessionUpdate: 'tool_call_update',
      toolCallId: 't',
      content: [
        { type: 'terminal', terminalId: 'term' },
        { type: 'content', content: text('summary') },
      ],
    }),
  )
  parse(line({ sessionUpdate: 'terminal_output_chunk', terminalId: 'term', data: base64('noise') }))
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' }))).toEqual([called('t', 'summary')])
})

test("codex's terminal meta on the notification is read as it is on the update", () => {
  const parse = begin()
  parse(line(running('t')))
  parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't' }, ROOT, { terminal_output_delta: { terminal_id: 'x', data: 'out\n' } }))
  expect(
    parse(
      line({ sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'failed' }, ROOT, {
        terminal_exit: { terminal_id: 'x', exit_code: 4 },
      }),
    ),
  ).toEqual([called('t', 'out\nexit code 4', true)])
})

test('a v2 plan with items is a plan; a markdown plan and a removed plan say nothing', () => {
  const parse = begin()
  expect(
    parse(
      line({
        sessionUpdate: 'plan_update',
        plan: { type: 'items', planId: 'p', entries: [{ content: 'Do it', priority: 'high', status: 'in_progress' }] },
      }),
    ),
  ).toEqual([{ k: 'plan', entries: [{ content: 'Do it', status: 'in_progress' }] }])
  expect(parse(line({ sessionUpdate: 'plan_update', plan: { type: 'markdown', planId: 'p', content: '# Plan' } }))).toEqual([])
  expect(parse(line({ sessionUpdate: 'plan_removed', planId: 'p' }))).toEqual([])
})

test('a whole agent message is said unless a chunk of it was, and never twice', () => {
  const parse = begin()
  expect(parse(line({ sessionUpdate: 'agent_message', messageId: 'a', content: [text('whole '), text('message')] }))).toEqual([
    { k: 'message' },
    { k: 'text', t: 'whole message' },
  ])
  expect(parse(line({ sessionUpdate: 'agent_message', messageId: 'a', content: [text('whole message')] }))).toEqual([])
  parse(line({ sessionUpdate: 'agent_message_chunk', messageId: 'b', content: text('chunked') }))
  expect(parse(line({ sessionUpdate: 'agent_message', messageId: 'b', content: [text('chunked')] }))).toEqual([])
  expect(parse(line({ sessionUpdate: 'agent_message', messageId: 'c' }))).toEqual([])
  expect(parse(line({ sessionUpdate: 'agent_message', messageId: 'c', content: [text('later')] }))).toEqual([
    { k: 'message' },
    { k: 'text', t: 'later' },
  ])
})

test('a whole agent thought is said unless a chunk of it was, and never twice', () => {
  const parse = begin()
  expect(parse(line({ sessionUpdate: 'agent_thought', messageId: 'a', content: [text('think')] }))).toEqual([{ k: 'thinking', t: 'think' }])
  expect(parse(line({ sessionUpdate: 'agent_thought', messageId: 'a', content: [text('think')] }))).toEqual([])
  parse(line({ sessionUpdate: 'agent_thought_chunk', messageId: 'b', content: text('chunked') }))
  expect(parse(line({ sessionUpdate: 'agent_thought', messageId: 'b', content: [text('chunked')] }))).toEqual([])
})

test("a root session's idle state ends the prompt as prompt_done does", () => {
  const parse = begin()
  parse(line({ sessionUpdate: 'usage_update', used: 90, size: 100 }))
  expect(parse(line({ sessionUpdate: 'state_update', state: 'running' }))).toEqual([])
  expect(parse(line({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn', usage }))).toEqual([
    { k: 'usage', usage: { input: 90, cacheRead: 0, cacheWrite: 0, output: 5 } },
  ])
  expect(parse(line({ sessionUpdate: 'state_update', state: 'running' }))).toEqual([])
  expect(parse(line({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'max_tokens' }))).toEqual([
    { k: 'usage', usage: { input: 90, cacheRead: 0, cacheWrite: 0, output: 0 } },
    { k: 'unfinished', why: 'its reply reached the output token limit' },
  ])
})

test('an idle state that stopped on an error gives the error after the usage', () => {
  const parse = begin()
  expect(
    parse(
      line({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'error', error: { code: -32603, message: 'model overloaded' } }),
    ),
  ).toEqual([
    { k: 'usage', usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 } },
    { k: 'error', message: 'model overloaded' },
  ])
})

test('the other states, and a child session idling, give nothing', () => {
  const parse = begin()
  parse(line({ sessionUpdate: 'subagent_update', sessionId: CHILD, title: 'Reviewer' }))
  expect(parse(line({ sessionUpdate: 'state_update', state: 'requires_action' }))).toEqual([])
  expect(parse(line({ sessionUpdate: 'state_update', state: 'unknown' }))).toEqual([])
  expect(parse(line({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' }, CHILD))).toEqual([])
  expect(
    parse(line({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'error', error: { code: 1, message: 'x' } }, CHILD)),
  ).toEqual([])
})

test('an idle state ends the prompt for a held message to a subagent, as prompt_done does', () => {
  const parse = begin()
  parse(line({ sessionUpdate: 'subagent_update', sessionId: CHILD, title: 'Reviewer', state: { state: 'running' } }))
  expect(
    parse(
      line({
        sessionUpdate: 'session_message',
        messageId: 'spawn',
        senderSessionId: ROOT,
        recipientSessionId: CHILD,
        content: [text('Review a.ts')],
      }),
    ),
  ).toEqual([])
  expect(parse(line({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' })).map((n) => n.k)).toEqual(['of', 'usage'])
})

test("a subagent's model is read from its config option's configId and category", () => {
  const parse = begin()
  parse(line({ sessionUpdate: 'subagent_update', sessionId: CHILD, title: 'Reviewer' }))
  expect(
    parse(
      line(
        {
          sessionUpdate: 'config_option_update',
          configOptions: [
            {
              type: 'select',
              configId: 'mode',
              name: 'Mode',
              category: 'mode',
              currentValue: 'ask',
              options: [{ value: 'ask', name: 'Ask' }],
            },
            {
              type: 'select',
              configId: 'model',
              name: 'Model',
              category: 'model',
              currentValue: 'fast',
              options: [{ value: 'fast', name: 'Fast' }],
            },
          ],
        },
        CHILD,
      ),
    ),
  ).toEqual([{ k: 'of', child: CHILD, norm: { k: 'model', name: 'fast' } }])
})

const NOTHING: readonly v2.SessionUpdate[] = [
  { sessionUpdate: 'user_message', messageId: 'u', content: [text('hi')] },
  { sessionUpdate: 'user_message_chunk', messageId: 'u', content: text('hi') },
  { sessionUpdate: 'cursor_update', cursorId: 'c' },
  { sessionUpdate: 'replay_complete' },
  { sessionUpdate: 'prompt_suggestions_update', suggestions: [] },
  { sessionUpdate: 'plan_removed', planId: 'p' },
]

for (const update of NOTHING) {
  test(`a v2 ${update.sessionUpdate} says nothing`, () => {
    expect(begin()(line(update))).toEqual([])
  })
}

test('a git patch drops its headers, and keeps in-hunk lines that start like them, across sections', () => {
  const parse = begin()
  parse(line(running('e', 'Edit')))
  const patch = [
    `diff --git ${CWD}/a.c ${CWD}/a.c`,
    'index 1111111..2222222 100644',
    `--- ${CWD}/a.c`,
    `+++ ${CWD}/a.c`,
    '@@ -1,3 +1,3 @@',
    '--- note',
    '+++i;',
    ' keep',
    `diff --git ${CWD}/b.c ${CWD}/b.c`,
    `--- ${CWD}/b.c`,
    `+++ ${CWD}/b.c`,
    '@@ -1 +1 @@',
    '-old',
    '+new',
  ].join('\n')
  expect(
    parse(
      line({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'e',
        status: 'completed',
        content: [
          {
            type: 'diff',
            changes: [
              { operation: 'modify', path: `${CWD}/a.c` },
              { operation: 'modify', path: `${CWD}/b.c` },
            ],
            patch: { format: 'git_patch', text: patch },
          },
        ],
      }),
    ),
  ).toEqual([called('e', 'a.c, b.c\n- -- note\n+ ++i;\n- old\n+ new')])
})

test('many content chunks are read as one output, the first 2000 characters of them', () => {
  const parse = begin()
  parse(line(running('t')))
  const lines = Array.from({ length: 20_000 }, (_, i) => `line ${i}`)
  for (const one of lines)
    parse(line({ sessionUpdate: 'tool_call_content_chunk', toolCallId: 't', content: { type: 'content', content: text(one) } }))
  const [done] = parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' }))
  expect(done).toEqual(called('t', `${lines.join('\n').slice(0, 2000)}…`))
})

test("an ended call's terminals and chunks are let go, and a later update of it says nothing", () => {
  const parse = begin()
  parse(line(running('a')))
  parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'a', content: [{ type: 'terminal', terminalId: 'term' }] }))
  parse(line({ sessionUpdate: 'terminal_output_chunk', terminalId: 'term', data: base64('old') }))
  parse(line({ sessionUpdate: 'terminal_update', terminalId: 'term', exitStatus: { exitCode: 9 } }))
  parse(line({ sessionUpdate: 'tool_call_content_chunk', toolCallId: 'a', content: { type: 'content', content: text('chunk') } }))
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed' }))).toEqual([
    called('a', 'chunk\nexit code 9'),
  ])
  parse(line({ sessionUpdate: 'tool_call_content_chunk', toolCallId: 'a', content: { type: 'content', content: text('late') } }))
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed', rawOutput: 'again' }))).toEqual([])
  parse(line(running('b')))
  parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'b', content: [{ type: 'terminal', terminalId: 'term' }] }))
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'b', status: 'completed' }))).toEqual([called('b', '')])
})

test('a repeated idle state is a snapshot, not another end; running or requires_action starts the next', () => {
  const parse = begin()
  parse(line({ sessionUpdate: 'usage_update', used: 7, size: 100 }))
  expect(parse(line({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn', usage })).map((n) => n.k)).toEqual(['usage'])
  expect(parse(line({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' }))).toEqual([])
  expect(parse(line({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn', usage }))).toEqual([])
  parse(line({ sessionUpdate: 'state_update', state: 'requires_action' }))
  expect(parse(line({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' })).map((n) => n.k)).toEqual(['usage'])
  parse(JSON.stringify({ relay: 'steered' }))
  expect(parse(line({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' })).map((n) => n.k)).toEqual(['usage'])
})

test('a null content clears what a tool call showed, chunks included', () => {
  const parse = begin()
  parse(line(running('a')))
  parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'a', content: [{ type: 'content', content: text('shown') }] }))
  parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'a', content: null }))
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed' }))).toEqual([called('a', '')])
  parse(line(running('b')))
  parse(line({ sessionUpdate: 'tool_call_content_chunk', toolCallId: 'b', content: { type: 'content', content: text('chunked') } }))
  parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'b', content: null }))
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'b', status: 'completed' }))).toEqual([called('b', '')])
})

test("a terminal update with a null output clears the terminal's output, and a null exit status its exit", () => {
  const parse = begin()
  parse(line(running('t')))
  parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't', content: [{ type: 'terminal', terminalId: 'term' }] }))
  parse(line({ sessionUpdate: 'terminal_update', terminalId: 'term', output: { data: base64('gone') }, exitStatus: { exitCode: 5 } }))
  parse(line({ sessionUpdate: 'terminal_update', terminalId: 'term', output: null, exitStatus: null }))
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' }))).toEqual([called('t', '')])
})

test('a terminal a later call references again shows that call only what it printed since', () => {
  const parse = begin()
  const refer = (id: string): v2.SessionUpdate => ({
    sessionUpdate: 'tool_call_update',
    toolCallId: id,
    content: [{ type: 'terminal', terminalId: 'T' }],
  })
  parse(line(running('a')))
  parse(line(refer('a')))
  parse(line({ sessionUpdate: 'terminal_output_chunk', terminalId: 'T', data: base64('listening') }))
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed' }))).toEqual([called('a', 'listening')])
  parse(line(running('b')))
  parse(line(refer('b')))
  parse(line({ sessionUpdate: 'terminal_output_chunk', terminalId: 'T', data: base64('GET / 500') }))
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'b', status: 'completed' }))).toEqual([called('b', 'GET / 500')])
})

test('a terminal two open calls reference keeps its output until both end', () => {
  const parse = begin()
  const refer = (id: string): v2.SessionUpdate => ({
    sessionUpdate: 'tool_call_update',
    toolCallId: id,
    content: [{ type: 'terminal', terminalId: 'T' }],
  })
  parse(line(running('a')))
  parse(line(running('b')))
  parse(line(refer('a')))
  parse(line(refer('b')))
  parse(line({ sessionUpdate: 'terminal_output_chunk', terminalId: 'T', data: base64('shared') }))
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed' }))).toEqual([called('a', 'shared')])
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'b', status: 'completed' }))).toEqual([called('b', 'shared')])
})

test('an empty content array leaves earlier output and streamed chunks as they are', () => {
  const parse = begin()
  parse(line(running('t')))
  parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't', content: [{ type: 'content', content: text('A') }] }))
  parse(line({ sessionUpdate: 'tool_call_content_chunk', toolCallId: 't', content: { type: 'content', content: text('B') } }))
  parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't', content: [] }))
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' }))).toEqual([called('t', 'A\nB')])
})

test("a content array with a terminal reference replaces what the call showed, so the terminal's output shows", () => {
  const parse = begin()
  parse(line(running('t')))
  parse(line({ sessionUpdate: 'tool_call_content_chunk', toolCallId: 't', content: { type: 'content', content: text('Starting...') } }))
  parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't', content: [{ type: 'terminal', terminalId: 'U' }] }))
  parse(line({ sessionUpdate: 'terminal_output_chunk', terminalId: 'U', data: base64('real output') }))
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' }))).toEqual([called('t', 'real output')])
})
