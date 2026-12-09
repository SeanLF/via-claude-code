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
  readonly exits: Map<string, number>
  readonly paths: Map<string, string>
  readonly reported: Map<string, string>
}

export type SessionInput = { readonly update: SessionUpdate; readonly cwd: string; readonly report: Record<string, unknown> }

export type Update<K extends SessionUpdate['sessionUpdate']> = Extract<SessionUpdate, { sessionUpdate: K }>
type Handlers = {
  [K in SessionUpdate['sessionUpdate']]?: (s: SessionState, u: Update<K>, cwd: string, report: Record<string, unknown>) => Norm[]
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

const speak = (s: SessionState, id: string, text: string): Norm[] => {
  if (!text) return []
  const out: Norm[] = []
  if (id !== s.speaking) {
    s.speaking = id
    out.push({ k: 'message' })
  }
  out.push({ k: 'text', t: text })
  return out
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

const agentMessageChunk = (s: SessionState, u: Update<'agent_message_chunk'>): Norm[] => {
  const text = chunkText(s, u.content)
  if (typeof u.messageId !== 'string' || !text) return []
  s.spoken.add(u.messageId)
  return speak(s, u.messageId, text)
}

const agentMessage = (s: SessionState, u: Update<'agent_message'>): Norm[] => {
  if (typeof u.messageId !== 'string' || s.spoken.has(u.messageId)) return []
  const text = (Array.isArray(u.content) ? u.content : []).map((content) => chunkText(s, content)).join('')
  if (!text) return []
  s.spoken.add(u.messageId)
  return speak(s, u.messageId, text)
}

const agentThoughtChunk = (s: SessionState, u: Update<'agent_thought_chunk'>): Norm[] => {
  const text = thoughtText(u.content)
  if (typeof u.messageId !== 'string' || !text) return []
  s.thought.add(u.messageId)
  return [{ k: 'thinking', t: text }]
}

const agentThought = (s: SessionState, u: Update<'agent_thought'>): Norm[] => {
  if (typeof u.messageId !== 'string' || s.thought.has(u.messageId)) return []
  const text = (Array.isArray(u.content) ? u.content : []).map(thoughtText).join('')
  if (!text) return []
  s.thought.add(u.messageId)
  return [{ k: 'thinking', t: text }]
}

const toolCallContentChunk = (s: SessionState, u: Update<'tool_call_content_chunk'>, cwd: string): Norm[] => {
  if (typeof u.toolCallId !== 'string' || s.ended.has(u.toolCallId)) return []
  const id = u.toolCallId
  refer(s, id, [u.content])
  const before = s.streamed.get(id) ?? s.reported.get(id) ?? ''
  const more = before.length >= STREAMED_CHARS ? '' : partsOf([u.content], cwd, s.from).join('\n')
  s.streamed.set(id, more ? (before ? `${before}\n${more}` : more) : before)
  return []
}

const terminalUpdate = (s: SessionState, u: Update<'terminal_update'>): Norm[] => {
  if (typeof u.terminalId !== 'string') return []
  const terminal = u.terminalId
  const snapshot = isRecord(u.output) ? u.output.data : undefined
  if (u.output === null) s.terminalBytes.delete(terminal)
  if (typeof snapshot === 'string') s.terminalBytes.set(terminal, appended(undefined, bytesOf(snapshot)))
  const code = isRecord(u.exitStatus) ? u.exitStatus.exitCode : undefined
  if (u.exitStatus === null) s.terminalExit.delete(terminal)
  if (typeof code === 'number') s.terminalExit.set(terminal, code)
  return []
}

const terminalOutputChunk = (s: SessionState, u: Update<'terminal_output_chunk'>): Norm[] => {
  if (typeof u.terminalId !== 'string') return []
  const terminal = u.terminalId
  s.terminalBytes.set(terminal, appended(s.terminalBytes.get(terminal), bytesOf(u.data)))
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
  if (typeof delta === 'string') state.printed.set(id, tail((state.printed.get(id) ?? '') + delta, 2000))
  const raw = isRecord(update.rawOutput) ? (update.rawOutput as Record<string, unknown>).exit_code : undefined
  const exit = isRecord(report.terminal_exit) ? report.terminal_exit.exit_code : raw
  if (typeof exit === 'number') state.exits.set(id, exit)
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

const callOf = (s: SessionState, id: string, cwd: string): Norm => {
  const path = s.paths.get(id)
  return {
    k: 'call',
    id,
    kind: s.kinds.get(id) ?? 'other',
    title: clip(relative(s.titles.get(id) ?? 'tool', cwd)),
    ...(path ? { path } : {}),
  }
}

const opened = (s: SessionState, id: string, cwd: string): Norm[] => {
  if (s.shown.has(id)) return []
  s.shown.add(id)
  return [callOf(s, id, cwd)]
}

const printedBy = (s: SessionState, id: string) =>
  s.printed.get(id) ??
  tail(
    terminalsOf(s, id)
      .map((t) => new TextDecoder().decode(s.terminalBytes.get(t)))
      .join(''),
    2000,
  )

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

const closed = (s: SessionState, id: string, u: Update<'tool_call_update'>, cwd: string): Norm[] => {
  s.ended.add(id)
  const output = outputBy(s, id, u, cwd)
  const called: Norm = {
    k: 'called',
    id,
    output: output || (u.status === 'cancelled' ? 'cancelled' : ''),
    failed: u.status !== 'completed',
  }
  s.streamed.delete(id)
  release(s, id)
  return [called]
}

const toolCallUpdate = (s: SessionState, u: Update<'tool_call_update'>, cwd: string, report: Record<string, unknown>): Norm[] => {
  if (typeof u.toolCallId !== 'string' || s.ended.has(u.toolCallId)) return []
  const id = u.toolCallId
  noteCall(s, id, u)
  noteOutput(s, id, u, report)
  noteContent(s, id, u, cwd)
  if (u.status === 'in_progress') return opened(s, id, cwd)
  if (u.status === 'completed' || u.status === 'failed' || u.status === 'cancelled')
    return [...opened(s, id, cwd), ...closed(s, id, u, cwd)]
  return []
}

const notice = (_: SessionState, u: Update<'notice'>): Norm[] => {
  const text = noticeText(u.title, u.description, u.severity)
  return text ? [{ k: 'notice', t: text }] : []
}

const planUpdate = (_: SessionState, u: Update<'plan_update'>): Norm[] =>
  isRecord(u.plan) && u.plan.type === 'items' ? planOf(u.plan.entries) : []

type CompactionUpdate = Update<'compaction_summary_chunk' | 'compaction_update'>

const compactionStart = (s: SessionState, id: string): Norm[] => {
  if (s.compactions.has(id)) return []
  s.compactions.set(id, { before: s.context, summary: '' })
  return [{ k: 'call', id, kind: 'compact', title: 'conversation' }]
}

const summaryText = (event: CompactionUpdate) => {
  const blocks = event.sessionUpdate === 'compaction_summary_chunk' ? [event.content] : Array.isArray(event.summary) ? event.summary : []
  return blocks.map((b) => (isRecord(b) && b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('')
}

const compactionEnd = (s: SessionState, u: CompactionUpdate, id: string, c: Compaction): Norm[] => {
  if (u.sessionUpdate !== 'compaction_update' || u.status === 'in_progress' || s.ended.has(id)) return []
  s.ended.add(id)
  const failed = u.status !== 'completed'
  const output = failed
    ? (typeof u.error === 'string' && u.error) || `Compaction ${u.status}.`
    : compactionOutput({ before: c.before || undefined, summary: c.summary })
  return [{ k: 'called', id, output, failed }]
}

const compaction = (s: SessionState, u: CompactionUpdate): Norm[] => {
  if (typeof u.compactionId !== 'string') return []
  const id = `compaction:${u.compactionId}`
  const started = compactionStart(s, id)
  const entry = s.compactions.get(id) ?? { before: s.context, summary: '' }
  const said = summaryText(u)
  entry.summary = u.sessionUpdate === 'compaction_summary_chunk' ? entry.summary + said : u.summary === undefined ? entry.summary : said
  return [...started, ...compactionEnd(s, u, id, entry)]
}

const usageUpdate = (s: SessionState, u: Update<'usage_update'>): Norm[] => {
  if (typeof u.used !== 'number') return []
  s.context = u.used
  return [{ k: 'usage', usage: { input: u.used, cacheRead: 0, cacheWrite: 0, output: 0 } }]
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

export function sessionStep(s: SessionState, input: SessionInput): Norm[] {
  const update = input.update
  if (!Object.hasOwn(handlers, update.sessionUpdate)) return []
  const handle = handlers[update.sessionUpdate] as
    | ((s: SessionState, update: SessionUpdate, cwd: string, report: Record<string, unknown>) => Norm[])
    | undefined
  return handle?.(s, update, input.cwd, input.report) ?? []
}
