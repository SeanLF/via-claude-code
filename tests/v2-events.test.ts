import { expect, test } from 'claude-code/testing'
import type { Norm } from '../hooks/harness/core/norm'
import { relayEvents } from '../hooks/harness/core/relay-events'

const ROOT = 'root'
const CHILD = 'child'
const CWD = '/repo'

type Update = { readonly sessionUpdate: string; readonly [field: string]: unknown }

const text = (value: string) => ({ type: 'text', text: value })
const usage = { totalTokens: 15, inputTokens: 10, outputTokens: 5 }

const line = (update: Update, sessionId = ROOT, _meta?: Record<string, unknown>): string => {
  const notification = { sessionId, update, ...(_meta ? { _meta } : {}) }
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

const running = (id: string, title = 'Run'): Update => ({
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
  const chunk = (value: string): Update => ({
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

test("a tool call's terminal output and exit code are read from the notification's meta", () => {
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

test("a root session's idle state ends the prompt with its context and the output of its calls, and says why when it stopped early", () => {
  const parse = begin()
  parse(line({ sessionUpdate: 'usage_update', used: 90, size: 100 }))
  parse(line({ sessionUpdate: 'token_usage', usage }))
  parse(line({ sessionUpdate: 'token_usage', usage }))
  expect(parse(line({ sessionUpdate: 'state_update', state: 'running' }))).toEqual([])
  expect(parse(line({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' }))).toEqual([
    { k: 'usage', usage: { input: 90, cacheRead: 0, cacheWrite: 0, output: 10 } },
  ])
  expect(parse(line({ sessionUpdate: 'state_update', state: 'running' }))).toEqual([])
  expect(parse(line({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'max_tokens' }))).toEqual([
    { k: 'usage', usage: { input: 90, cacheRead: 0, cacheWrite: 0, output: 0 } },
    { k: 'unfinished', why: 'its reply reached the output token limit' },
  ])
})

test("a call's tokens are what the turn used, its cached tokens taken out of its input", () => {
  const parse = begin()
  const told = {
    totalTokens: 44380,
    inputTokens: 44302,
    outputTokens: 78,
    thoughtTokens: 9,
    cachedReadTokens: 44190,
    cachedWriteTokens: 110,
  }
  expect(parse(line({ sessionUpdate: 'token_usage', model: 'm', usage: told }))).toEqual([
    { k: 'used', used: { input: 2, cacheRead: 44190, cacheWrite: 110, output: 78 } },
  ])
})

test("a call that leaves out its input or its output has it from the total; one that leaves out both isn't counted", () => {
  const parse = begin()
  const read = (told: object) => parse(line({ sessionUpdate: 'token_usage', usage: told }))
  const counted = (input: number, cacheRead: number, output: number) => [{ k: 'used', used: { input, cacheRead, cacheWrite: 0, output } }]
  expect(read({ totalTokens: 1000, inputTokens: null, outputTokens: 50, cachedReadTokens: 800 })).toEqual(counted(150, 800, 50))
  expect(read({ totalTokens: 1000, inputTokens: 900 })).toEqual(counted(900, 0, 100))
  expect(read({ totalTokens: 1000 })).toEqual([])
})

test('a call with more cached tokens than input, no tokens or no usage gives nothing', () => {
  const parse = begin()
  for (const given of [{ inputTokens: 10, cachedReadTokens: 90, outputTokens: 5 }, { inputTokens: 0, outputTokens: 0 }, null])
    expect(parse(line({ sessionUpdate: 'token_usage', usage: given }))).toEqual([])
})

test("a subagent's calls are its own, never the run's", () => {
  const parse = begin()
  parse(line({ sessionUpdate: 'subagent_update', sessionId: CHILD, title: 'Reviewer' }))
  expect(parse(line({ sessionUpdate: 'token_usage', usage }, CHILD))).toEqual([
    { k: 'of', child: CHILD, norm: { k: 'used', used: { input: 10, cacheRead: 0, cacheWrite: 0, output: 5 } } },
  ])
  expect(parse(line({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' }))).toEqual([
    { k: 'usage', usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 } },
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

test('an idle state ends the prompt and says a held message to a subagent', () => {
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

const NOTHING: readonly Update[] = [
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

test('a message the harness read is marked, without its text', () => {
  expect(begin()(line({ sessionUpdate: 'user_message', messageId: 'u', content: [text('hi')] }))).toEqual([{ k: 'heard' }])
  expect(begin()(line({ sessionUpdate: 'user_message_chunk', messageId: 'u', content: text('hi') }))).toEqual([{ k: 'heard' }])
})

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

test("a raw output that is a tool result reads as its text, not as the result's JSON", () => {
  const parse = begin()
  parse(line(running('a')))
  const rawOutput = { content: [{ type: 'text', text: 'shell-ok\n' }], details: { wallTimeMs: 446 } }
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed', content: [], rawOutput }))).toEqual([
    called('a', 'shell-ok'),
  ])
})

test('a tool call that succeeds with no text shows none, not its JSON', () => {
  for (const content of [[], [{ type: 'text', text: '' }]]) {
    const parse = begin()
    parse(line(running('a')))
    const rawOutput = { content, details: { wallTimeMs: 12 } }
    expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed', rawOutput }))).toEqual([called('a', '')])
  }
})

test('a failed tool result with no text keeps its JSON, so the error in it is seen', () => {
  const parse = begin()
  parse(line(running('a')))
  const rawOutput = { content: [], details: { error: 'permission denied' } }
  expect(parse(line({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'failed', rawOutput }))).toEqual([
    called('a', JSON.stringify(rawOutput), true),
  ])
})

test('a repeated idle state is a snapshot, not another end; running or requires_action starts the next', () => {
  const parse = begin()
  parse(line({ sessionUpdate: 'usage_update', used: 7, size: 100 }))
  expect(parse(line({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' })).map((n) => n.k)).toEqual(['usage'])
  expect(parse(line({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' }))).toEqual([])
  expect(parse(line({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' }))).toEqual([])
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
  const refer = (id: string): Update => ({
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
  const refer = (id: string): Update => ({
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

test('a warning notice before steered is held until steered, after its own output', () => {
  const parse = relayEvents()
  const title = 'the agent offers no speed option, so this run goes without it'
  expect(parse(line({ sessionUpdate: 'notice', severity: 'warning', title }))).toEqual([])
  expect(parse(JSON.stringify({ relay: 'session', sessionId: ROOT, cwd: CWD }))).toEqual([{ k: 'session', id: ROOT, folder: CWD }])
  expect(parse(JSON.stringify({ relay: 'steered' }))).toEqual([{ k: 'steered' }, { k: 'notice', t: `Warning: ${title}` }])
})

test('an agent_message_chunk before steered is still dropped', () => {
  const parse = relayEvents()
  expect(parse(line({ sessionUpdate: 'agent_message_chunk', messageId: 'early', content: text('early') }))).toEqual([])
  parse(JSON.stringify({ relay: 'session', sessionId: ROOT, cwd: CWD }))
  expect(parse(JSON.stringify({ relay: 'steered' }))).toEqual([{ k: 'steered' }])
})
