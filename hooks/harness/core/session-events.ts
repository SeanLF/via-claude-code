import { isRecord } from '../../shared/json'
import { blockText, cap, clip, compactionOutput, noticeText, outputOf, partsOf, planOf, relative, tail } from './events'
import type { Norm } from './norm'
import type { SessionUpdate } from './wire'

export type Compaction = { before: number; summary: string }

export type SessionState = {
  readonly from: string
  context: number
  speaking: string | undefined
  readonly spoken: Set<string>
  readonly thought: Set<string>
  readonly streamed: Map<string, string>
  readonly terminals: Map<string, Set<string>>
  readonly terminalBytes: Map<string, Uint8Array>
  readonly terminalExit: Map<string, number>
  readonly shown: Set<string>
  readonly ended: Set<string>
  readonly titles: Map<string, string>
  readonly compactions: Map<string, Compaction>
  readonly kinds: Map<string, string>
  readonly printed: Map<string, string>
  readonly terminalOutputs: Set<string>
  readonly exits: Map<string, number>
  readonly paths: Map<string, string>
  readonly reported: Map<string, string>
}

export type SessionInput = { readonly update: SessionUpdate; readonly cwd: string; readonly report: Record<string, unknown> }

export type Update<K extends SessionUpdate['sessionUpdate']> = Extract<SessionUpdate, { sessionUpdate: K }>
type Handlers = {
  [K in SessionUpdate['sessionUpdate']]?: (state: SessionState, update: Update<K>, cwd: string, report: Record<string, unknown>) => Norm[]
}

export function sessionState(from: string): SessionState {
  return {
    from,
    context: 0,
    speaking: undefined,
    spoken: new Set(),
    thought: new Set(),
    streamed: new Map(),
    terminals: new Map(),
    terminalBytes: new Map(),
    terminalExit: new Map(),
    shown: new Set(),
    ended: new Set(),
    titles: new Map(),
    compactions: new Map(),
    kinds: new Map(),
    printed: new Map(),
    terminalOutputs: new Set(),
    exits: new Map(),
    paths: new Map(),
    reported: new Map(),
  }
}

const TERMINAL_BYTES = 8192
const STREAMED_CHARS = 4000

const bytesOf = (data: unknown): Uint8Array => {
  if (typeof data !== 'string') return new Uint8Array()
  try {
    return Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  } catch {
    return new Uint8Array()
  }
}

const appended = (before: Uint8Array | undefined, more: Uint8Array): Uint8Array => {
  const all = new Uint8Array((before?.length ?? 0) + more.length)
  all.set(before ?? new Uint8Array())
  all.set(more, before?.length ?? 0)
  return all.slice(-TERMINAL_BYTES)
}

const chunkText = (state: SessionState, content: unknown) => {
  const block = blockText(content, state.from)
  return isRecord(content) && content.type !== 'text' && block ? `\n${block}\n` : block
}

const speak = (state: SessionState, id: string, text: string): Norm[] => {
  if (!text) return []
  const fresh = id !== state.speaking
  state.speaking = id
  return [...(fresh ? [{ k: 'message' as const }] : []), { k: 'text', t: text }]
}

const thoughtText = (content: unknown) =>
  isRecord(content) && content.type === 'text' && typeof content.text === 'string' ? content.text : ''

const refer = (state: SessionState, call: string, items: unknown) => {
  for (const item of Array.isArray(items) ? items.filter(isRecord) : [])
    if (item.type === 'terminal' && typeof item.terminalId === 'string')
      state.terminals.set(item.terminalId, (state.terminals.get(item.terminalId) ?? new Set()).add(call))
}

const terminalsOf = (s: SessionState, call: string) =>
  [...s.terminals].flatMap(([terminal, owners]) => (owners.has(call) ? [terminal] : []))

const agentMessageChunk = (state: SessionState, update: Update<'agent_message_chunk'>): Norm[] => {
  const text = chunkText(state, update.content)
  if (typeof update.messageId !== 'string' || !text) return []
  state.spoken.add(update.messageId)
  return speak(state, update.messageId, text)
}

const agentMessage = (state: SessionState, update: Update<'agent_message'>): Norm[] => {
  if (typeof update.messageId !== 'string' || state.spoken.has(update.messageId)) return []
  const text = (Array.isArray(update.content) ? update.content : []).map((content) => chunkText(state, content)).join('')
  if (!text) return []
  state.spoken.add(update.messageId)
  return speak(state, update.messageId, text)
}

const agentThoughtChunk = (state: SessionState, update: Update<'agent_thought_chunk'>): Norm[] => {
  const text = thoughtText(update.content)
  if (typeof update.messageId !== 'string' || !text) return []
  state.thought.add(update.messageId)
  return [{ k: 'thinking', t: text }]
}

const agentThought = (state: SessionState, update: Update<'agent_thought'>): Norm[] => {
  if (typeof update.messageId !== 'string' || state.thought.has(update.messageId)) return []
  const text = (Array.isArray(update.content) ? update.content : []).map(thoughtText).join('')
  if (!text) return []
  state.thought.add(update.messageId)
  return [{ k: 'thinking', t: text }]
}

const toolCallContentChunk = (state: SessionState, update: Update<'tool_call_content_chunk'>, cwd: string): Norm[] => {
  if (typeof update.toolCallId !== 'string' || state.ended.has(update.toolCallId)) return []
  const id = update.toolCallId
  refer(state, id, [update.content])
  const before = state.streamed.get(id) ?? state.reported.get(id) ?? ''
  const more = before.length >= STREAMED_CHARS ? '' : partsOf([update.content], cwd, state.from).join('\n')
  state.streamed.set(id, more ? (before ? `${before}\n${more}` : more) : before)
  return []
}

const terminalUpdate = (state: SessionState, update: Update<'terminal_update'>): Norm[] => {
  if (typeof update.terminalId !== 'string') return []
  const terminal = update.terminalId
  const snapshot = isRecord(update.output) ? update.output.data : undefined
  if (update.output === null) state.terminalBytes.delete(terminal)
  if (typeof snapshot === 'string') state.terminalBytes.set(terminal, appended(undefined, bytesOf(snapshot)))
  const code = isRecord(update.exitStatus) ? update.exitStatus.exitCode : undefined
  if (update.exitStatus === null) state.terminalExit.delete(terminal)
  if (typeof code === 'number') state.terminalExit.set(terminal, code)
  return []
}

const terminalOutputChunk = (state: SessionState, update: Update<'terminal_output_chunk'>): Norm[] => {
  if (typeof update.terminalId !== 'string') return []
  const terminal = update.terminalId
  state.terminalBytes.set(terminal, appended(state.terminalBytes.get(terminal), bytesOf(update.data)))
  return []
}

const noteCall = (state: SessionState, id: string, update: Update<'tool_call_update'>) => {
  if (typeof update.title === 'string') state.titles.set(id, update.title)
  if (typeof update.kind === 'string') state.kinds.set(id, update.kind)
  const where = Array.isArray(update.locations) ? update.locations.find((l) => isRecord(l)) : undefined
  if (typeof where?.path === 'string') state.paths.set(id, where.path)
}

const noteOutput = (state: SessionState, id: string, update: Update<'tool_call_update'>, report: Record<string, unknown>) => {
  const delta = isRecord(report.terminal_output_delta) ? report.terminal_output_delta.data : undefined
  const whole = isRecord(report.terminal_output) ? report.terminal_output.data : undefined
  if (typeof whole === 'string') {
    state.printed.set(id, tail((state.printed.get(id) ?? '') + whole, 2000))
    state.terminalOutputs.add(id)
  } else if (typeof delta === 'string') state.printed.set(id, tail((state.printed.get(id) ?? '') + delta, 2000))
  const raw = isRecord(update.rawOutput) ? (update.rawOutput as Record<string, unknown>).exit_code : undefined
  const exit = isRecord(report.terminal_exit) ? report.terminal_exit.exit_code : raw
  const reportedExit = state.terminalOutputs.has(id) && /exited with code -?\d+\.?$/.test((state.printed.get(id) ?? '').trim())
  if (typeof exit === 'number' && !reportedExit) state.exits.set(id, exit)
}

const noteContent = (state: SessionState, id: string, call: Update<'tool_call_update'>, cwd: string) => {
  if (call.content === null || (Array.isArray(call.content) && call.content.some((item) => isRecord(item) && item.type === 'terminal'))) {
    state.streamed.delete(id)
    state.reported.delete(id)
  }
  if (Array.isArray(call.content)) {
    refer(state, id, call.content)
    const rendered = partsOf(call.content, cwd, state.from).join('\n')
    if (state.streamed.has(id) && rendered) state.streamed.set(id, rendered.slice(0, STREAMED_CHARS))
  }
  const now = Array.isArray(call.content) && call.content.length > 0 ? outputOf(call, cwd, state.from) : ''
  if (now) state.reported.set(id, now)
}

const callOf = (state: SessionState, id: string, cwd: string): Norm => {
  const path = state.paths.get(id)
  return {
    k: 'call',
    id,
    kind: state.kinds.get(id) ?? 'other',
    title: clip(relative(state.titles.get(id) ?? 'tool', cwd)),
    ...(path ? { path } : {}),
  }
}

const opened = (state: SessionState, id: string, cwd: string): Norm[] => {
  if (state.shown.has(id)) return []
  state.shown.add(id)
  return [callOf(state, id, cwd)]
}

const printedBy = (state: SessionState, id: string) => {
  const text = terminalsOf(state, id)
    .map((terminal) => new TextDecoder().decode(state.terminalBytes.get(terminal)))
    .join('')
  return state.printed.get(id) ?? tail(text, 2000)
}

const outputBy = (state: SessionState, id: string, update: Update<'tool_call_update'>, cwd: string) => {
  const gathered = state.streamed.get(id)
  const own =
    gathered === undefined
      ? outputOf(update, cwd, state.from)
      : cap(gathered.trim(), 2000) || outputOf({ rawOutput: update.rawOutput }, cwd, state.from)
  const said = own || state.reported.get(id) || printedBy(state, id).trim()
  const code = state.exits.get(id) ?? terminalsOf(state, id).flatMap((t) => state.terminalExit.get(t) ?? [])[0]
  return code && !said.includes(`exit code ${code}`) ? `${said}${said ? '\n' : ''}exit code ${code}` : said
}

const release = (state: SessionState, id: string) => {
  for (const terminal of terminalsOf(state, id)) {
    const owners = state.terminals.get(terminal)
    owners?.delete(id)
    if (owners?.size === 0) {
      state.terminals.delete(terminal)
      state.terminalBytes.delete(terminal)
      state.terminalExit.delete(terminal)
    }
  }
}

const closed = (state: SessionState, id: string, update: Update<'tool_call_update'>, cwd: string): Norm[] => {
  state.ended.add(id)
  const called: Norm = {
    k: 'called',
    id,
    output: outputBy(state, id, update, cwd) || (update.status === 'cancelled' ? 'cancelled' : ''),
    failed: update.status !== 'completed',
  }
  state.streamed.delete(id)
  release(state, id)
  return [called]
}

const toolCallUpdate = (state: SessionState, update: Update<'tool_call_update'>, cwd: string, report: Record<string, unknown>): Norm[] => {
  if (typeof update.toolCallId !== 'string' || state.ended.has(update.toolCallId)) return []
  const id = update.toolCallId
  noteCall(state, id, update)
  noteOutput(state, id, update, report)
  noteContent(state, id, update, cwd)
  if (update.status === 'in_progress') return opened(state, id, cwd)
  if (update.status === 'completed' || update.status === 'failed' || update.status === 'cancelled')
    return [...opened(state, id, cwd), ...closed(state, id, update, cwd)]
  return []
}

const notice = (_: SessionState, update: Update<'notice'>): Norm[] => {
  const text = noticeText(update.title, update.description, update.severity)
  return text ? [{ k: 'notice', t: text }] : []
}

const planUpdate = (_: SessionState, u: Update<'plan_update'>): Norm[] =>
  isRecord(u.plan) && u.plan.type === 'items' ? planOf(u.plan.entries) : []

type CompactionUpdate = Update<'compaction_summary_chunk' | 'compaction_update'>

const compactionStart = (state: SessionState, id: string): Norm[] => {
  if (state.compactions.has(id)) return []
  state.compactions.set(id, { before: state.context, summary: '' })
  return [{ k: 'call', id, kind: 'compact', title: 'conversation' }]
}

const summaryText = (event: CompactionUpdate) => {
  const blocks = event.sessionUpdate === 'compaction_summary_chunk' ? [event.content] : Array.isArray(event.summary) ? event.summary : []
  return blocks.map((b) => (isRecord(b) && b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('')
}

const compactionEnd = (state: SessionState, update: CompactionUpdate, id: string, entry: Compaction): Norm[] => {
  if (update.sessionUpdate !== 'compaction_update' || update.status === 'in_progress' || state.ended.has(id)) return []
  state.ended.add(id)
  const failed = update.status !== 'completed'
  const output = failed
    ? (typeof update.error === 'string' && update.error) || `Compaction ${update.status}.`
    : compactionOutput({ before: entry.before || undefined, summary: entry.summary })
  return [{ k: 'called', id, output, failed }]
}

const compaction = (state: SessionState, update: CompactionUpdate): Norm[] => {
  if (typeof update.compactionId !== 'string') return []
  const id = `compaction:${update.compactionId}`
  const started = compactionStart(state, id)
  const entry = state.compactions.get(id) ?? { before: state.context, summary: '' }
  const said = summaryText(update)
  entry.summary =
    update.sessionUpdate === 'compaction_summary_chunk' ? entry.summary + said : update.summary === undefined ? entry.summary : said
  return [...started, ...compactionEnd(state, update, id, entry)]
}

const usageUpdate = (state: SessionState, update: Update<'usage_update'>): Norm[] => {
  if (typeof update.used !== 'number') return []
  state.context = update.used
  return [{ k: 'usage', usage: { input: update.used, cacheRead: 0, cacheWrite: 0, output: 0 } }]
}

const handlers: Handlers = {
  agent_message_chunk: agentMessageChunk,
  agent_message: agentMessage,
  agent_thought_chunk: agentThoughtChunk,
  agent_thought: agentThought,
  tool_call_content_chunk: toolCallContentChunk,
  terminal_update: terminalUpdate,
  terminal_output_chunk: terminalOutputChunk,
  tool_call_update: toolCallUpdate,
  notice,
  plan_update: planUpdate,
  compaction_summary_chunk: compaction,
  compaction_update: compaction,
  usage_update: usageUpdate,
}

export function sessionStep(state: SessionState, input: SessionInput): Norm[] {
  const update = input.update
  if (!Object.hasOwn(handlers, update.sessionUpdate)) return []
  const handle = handlers[update.sessionUpdate] as
    | ((state: SessionState, update: SessionUpdate, cwd: string, report: Record<string, unknown>) => Norm[])
    | undefined
  return handle?.(state, update, input.cwd, input.report) ?? []
}
