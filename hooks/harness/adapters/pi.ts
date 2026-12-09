import { isRecord } from '../../shared/json'
import type { Adapter, Norm } from '../adapter'
import { cap, clip, compactionOutput, diffOf, diffRows, relative, tail } from '../core/events'
import type { PiEvent } from '../core/pi-wire'

const THINKING = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

const READ_TOOLS = new Set(['read', 'grep', 'find', 'ls'])
const readsOnly = (tools: string) => tools.split(',').every((tool) => READ_TOOLS.has(tool.trim()))

function parse(line: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(line)
    return isRecord(parsed) && typeof parsed.type === 'string' ? parsed : undefined
  } catch {
    return undefined
  }
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')

const KINDS: Record<string, string> = {
  read: 'read',
  edit: 'edit',
  write: 'edit',
  bash: 'execute',
  grep: 'search',
  find: 'search',
  ls: 'search',
}

function titleOf(tool: string, args: Record<string, unknown>): string {
  const path = text(args.path)
  switch (tool) {
    case 'read':
      return `Read ${path}`
    case 'edit':
      return `Edit ${path}`
    case 'write':
      return `Write ${path}`
    case 'bash':
      return text(args.command)
    case 'grep':
    case 'find':
      return [tool, text(args.pattern), path].filter(Boolean).join(' ')
    case 'ls':
      return ['ls', path].filter(Boolean).join(' ')
    default:
      return `${tool}: ${JSON.stringify(args)}`
  }
}

type Finished = {
  readonly tool: string
  readonly args: Record<string, unknown>
  readonly result: unknown
  readonly failed: boolean
  readonly cwd: string
}

function editRows(patch: string, path: string): string | undefined {
  const lines = patch.split('\n')
  const first = lines.findIndex((l) => l.startsWith('@@'))
  if (first < 0) return undefined
  const changed = lines.slice(first).filter((l) => l.startsWith('-') || l.startsWith('+'))
  return diffRows(
    path,
    changed.map((l) => `${l[0]} ${l.slice(1)}`),
  )
}

function outputOf(done: Finished): string {
  const { tool, args, result, failed, cwd } = done
  const resultRecord = isRecord(result) ? result : {}
  const path = relative(text(args.path), cwd)
  const patch = isRecord(resultRecord.details) ? text(resultRecord.details.patch) : ''
  const edited = tool === 'edit' ? editRows(patch, path) : undefined
  if (edited !== undefined) return edited
  if (tool === 'write' && !failed && typeof args.content === 'string') return diffOf(path, '', args.content)
  const said = (Array.isArray(resultRecord.content) ? resultRecord.content : []).flatMap((c) =>
    isRecord(c) && c.type === 'text' ? [text(c.text)] : [],
  )
  const output = said.join('\n').trim()
  return tool === 'bash' ? tail(output, 2000) : cap(output, 2000)
}

type PiHandlers = { [K in PiEvent['type']]: (event: Extract<PiEvent, { type: K }>) => Norm[] }

const messageStart = (e: Extract<PiEvent, { type: 'message_start' }>): Norm[] =>
  e.message?.role === 'assistant' ? [{ k: 'message' }, { k: 'model', name: `${e.message.provider}/${e.message.model}` }] : []

function messageEnd(event: Extract<PiEvent, { type: 'message_end' }>): Norm[] {
  if (event.message?.role === 'user') return [{ k: 'steered' }]
  if (event.message?.role !== 'assistant') return []
  const messageUsage = event.message.usage
  const usage = {
    input: messageUsage?.input ?? 0,
    cacheRead: messageUsage?.cacheRead ?? 0,
    cacheWrite: messageUsage?.cacheWrite ?? 0,
    output: messageUsage?.output ?? 0,
  }
  return event.message.stopReason === 'error'
    ? [
        { k: 'usage', usage },
        { k: 'error', message: event.message.errorMessage ?? 'unknown error' },
      ]
    : [{ k: 'usage', usage }]
}

function messageUpdate(event: Extract<PiEvent, { type: 'message_update' }>): Norm[] {
  const assistantEvent = event.assistantMessageEvent
  if (assistantEvent?.type === 'text_delta' && typeof assistantEvent.delta === 'string') return [{ k: 'text', t: assistantEvent.delta }]
  if (assistantEvent?.type === 'thinking_delta' && typeof assistantEvent.delta === 'string')
    return [{ k: 'thinking', t: assistantEvent.delta }]
  return []
}

function compactionEnd(event: Extract<PiEvent, { type: 'compaction_end' }>, id: string): Norm[] {
  const result = event.result
  const why = event.reason === 'threshold' ? undefined : event.reason
  const output = result
    ? compactionOutput({ before: result.tokensBefore, after: result.estimatedTokensAfter, why, summary: result.summary })
    : event.errorMessage || (event.aborted ? 'Stopped.' : 'pi could not compact.')
  return [{ k: 'called', id, output, failed: result === undefined }]
}

function toolCall(id: string, tool: string, given: Record<string, unknown>, cwd: string): Norm {
  const path = text(given.path)
  const absolute = path.startsWith('/') ? path : path && cwd ? `${cwd}/${path}` : ''
  return {
    k: 'call',
    id,
    kind: KINDS[tool] ?? 'other',
    title: clip(relative(titleOf(tool, given), cwd)),
    ...(absolute ? { path: absolute } : {}),
  }
}

function piEvents() {
  let cwd = ''
  const args = new Map<string, Record<string, unknown>>()
  let compactions = 0
  const toolStart = (event: Extract<PiEvent, { type: 'tool_execution_start' }>): Norm[] => {
    const given = isRecord(event.args) ? event.args : {}
    const tool = text(event.toolName)
    if (typeof event.toolCallId !== 'string') return [{ k: 'tool', t: `\n▸ ${clip(`${tool}: ${JSON.stringify(given)}`)}\n` }]
    args.set(event.toolCallId, given)
    return [toolCall(event.toolCallId, tool, given, cwd)]
  }
  const toolEnd = (event: Extract<PiEvent, { type: 'tool_execution_end' }>): Norm[] => {
    if (typeof event.toolCallId !== 'string') return []
    const given = args.get(event.toolCallId) ?? {}
    args.delete(event.toolCallId)
    const failed = event.isError === true
    return [
      {
        k: 'called',
        id: event.toolCallId,
        output: outputOf({ tool: text(event.toolName), args: given, result: event.result, failed, cwd }),
        failed,
      },
    ]
  }
  const handlers: PiHandlers = {
    message_start: messageStart,
    message_end: messageEnd,
    message_update: messageUpdate,
    tool_execution_start: toolStart,
    tool_execution_end: toolEnd,
    compaction_start: () => {
      compactions += 1
      return [{ k: 'call', id: `pi-compaction-${compactions}`, kind: 'compact', title: 'conversation' }]
    },
    compaction_end: (e) => compactionEnd(e, `pi-compaction-${compactions}`),
  }
  return (line: string): Norm[] => {
    const raw = parse(line)
    if (raw?.type === 'session' && typeof raw.cwd === 'string') cwd = raw.cwd.replace(/\/+$/, '')
    if (raw === undefined || !Object.hasOwn(handlers, raw.type as string)) return []
    const handle = handlers[(raw as PiEvent).type] as (event: PiEvent) => Norm[]
    return handle(raw as PiEvent)
  }
}

export const pi = {
  name: 'pi',
  bin: 'pi',
  about: "pi CLI agent: any provider's model, own tools (edits files).",
  catalogue: {
    argv: ['pi', '--list-models'],
    preferred: {
      file: '.pi/agent/settings.json',
      pick: (text: string) => {
        try {
          const settings = JSON.parse(text) as { defaultProvider?: unknown; defaultModel?: unknown }
          return typeof settings.defaultProvider === 'string' && typeof settings.defaultModel === 'string'
            ? `${settings.defaultProvider}/${settings.defaultModel}`
            : undefined
        } catch {
          return undefined
        }
      },
    },
    ids: (stdout: string) =>
      stdout
        .split('\n')
        .slice(1)
        .map((line) => line.trim().split(/\s+/))
        .filter((cells) => cells.length >= 2)
        .map(([provider, model]) => `${provider}/${model}`),
  },
  readOnly: 'enforced',
  thinking: THINKING,
  steer: true,
  defaultModel: true,
  sessionOf: (agentId) => `pi-${agentId}`,
  reopen: { argv: (session) => ['pi', '--session', session], midRun: false },
  start: ({ choice, prompt, agentId, root, inbox }) => ({
    argv: [
      'pi',
      '-p',
      '--mode',
      'json',
      '--session-id',
      `pi-${agentId}`,
      '-e',
      `${root}/pi-extension/inbox.ts`,
      ...(choice.model ? ['--model', choice.model] : []),
      ...(choice.tools ? ['--tools', choice.tools, ...(readsOnly(choice.tools) ? ['-na'] : [])] : []),
      ...(choice.thinking ? ['--thinking', choice.thinking] : []),
    ],
    env: { PI_INBOX: inbox ?? '' },
    input: prompt,
  }),
  events: piEvents,
  model: () => undefined,
  models: 'pi --list-models <search> finds patterns.',
} as const satisfies Adapter
