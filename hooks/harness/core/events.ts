// biome-ignore-all lint/style/noExcessiveLinesPerFile: over the limit when it was set; #97
import { isRecord } from '../../shared/json'
import { unhidden } from '../../shared/text'
import type { Ask, Norm, Question } from './norm'
import type { SessionUpdate, UsageRead } from './wire'
import type { AskOption, Heard, RelayKind, Unchecked } from './wire-relay'

const V1_DIFF = 'via/v1Diff'

export const relative = (title: string, cwd: string) =>
  cwd ? title.replace(new RegExp(`(^|[\\s'"(=])${cwd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`, 'g'), '$1') : title

export const clip = (text: string) => (text.length > 100 ? `${text.slice(0, 100)}…` : text)

export const cap = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)
export const tail = (text: string, max: number) => (text.length > max ? `…${text.slice(-max)}` : text)

const UNFINISHED: Readonly<Record<string, string>> = {
  refusal: "it refused this request, and its next turn won't include this message",
  max_tokens: 'its reply reached the output token limit',
  max_turn_requests: 'it reached its limit of model requests for this turn',
}
export const unfinished = (stopReason: unknown) => (typeof stopReason === 'string' ? UNFINISHED[stopReason] : undefined)

const tokens = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

export function compactionOutput(c: { before?: number; after?: number; why?: string; summary?: string }): string {
  const sizes = c.before !== undefined ? `${tokens(c.before)}${c.after !== undefined ? ` → ${tokens(c.after)}` : ''} tokens` : ''
  const head = [sizes, c.why].filter(Boolean).join(' · ')
  return [head, c.summary?.trim()].filter(Boolean).join('\n\n')
}

export const diffRows = (path: string, changed: string[]) =>
  changed.length > 40 ? `${[path, ...changed.slice(0, 40)].join('\n')}\n…` : [path, ...changed].join('\n')

export function diffOf(path: string, oldText: string, newText: string): string {
  const before = oldText ? oldText.split('\n') : []
  const after = newText ? newText.split('\n') : []
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1
  let endBefore = before.length
  let endAfter = after.length
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore -= 1
    endAfter -= 1
  }
  return diffRows(path, [...before.slice(start, endBefore).map((l) => `- ${l}`), ...after.slice(start, endAfter).map((l) => `+ ${l}`)])
}

const sized = (bytes: number) =>
  bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`

const resourceLinkText = (block: Record<string, unknown>) => {
  const link = `[Resource link: ${String(block.name ?? '')}] ${String(block.uri ?? '')}`
  return typeof block.description === 'string' && block.description ? `${link} (${block.description})` : link
}

const binaryLead = (block: Record<string, unknown>, resource: Record<string, unknown> | undefined, from: string) => {
  if (block.type === 'image') return `[Image from ${from}] `
  if (block.type === 'audio') return `[Audio from ${from}] `
  return resource ? `[Resource from ${from} at ${String(resource.uri ?? '')}] ` : undefined
}

const binaryText = (block: Record<string, unknown>, resource: Record<string, unknown> | undefined, lead: string) => {
  const mimeType = String((resource ?? block).mimeType ?? '') || 'unknown type'
  const relay = isRecord(block._meta) && isRecord(block._meta.relay) ? block._meta.relay : {}
  const size = typeof relay.size === 'number' ? relay.size : Math.floor((String(resource ? resource.blob : block.data).length * 3) / 4)
  if (typeof relay.saved === 'string') return `${lead}Binary content (${mimeType}, ${sized(size)}) saved to ${relay.saved}`
  const why = typeof relay.notSaved === 'string' ? relay.notSaved : 'the relay saves no files'
  return `${lead}Binary content (${mimeType}, ${size} bytes) could not be saved to disk: ${why}`
}

export function blockText(block: unknown, from: string): string {
  if (!isRecord(block)) return ''
  if (block.type === 'text') return typeof block.text === 'string' ? block.text : ''
  if (block.type === 'resource_link') return resourceLinkText(block)
  const resource = block.type === 'resource' && isRecord(block.resource) ? block.resource : undefined
  if (resource && typeof resource.text === 'string') return `[Resource from ${from} at ${String(resource.uri ?? '')}] ${resource.text}`
  const lead = binaryLead(block, resource, from)
  return lead === undefined ? '' : binaryText(block, resource, lead)
}

function patchRows(text: string): string[] {
  const rows: string[] = []
  let header = false
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git')) header = true
    else if (line.startsWith('@@')) header = false
    else if (!header && (line.startsWith('+') || line.startsWith('-'))) rows.push(`${line.slice(0, 1)} ${line.slice(1)}`)
  }
  return rows
}

function changesDiffOf(item: Record<string, unknown>, cwd: string): string {
  const changes = (Array.isArray(item.changes) ? item.changes.filter(isRecord) : []).flatMap((change) =>
    typeof change.path === 'string'
      ? [{ operation: typeof change.operation === 'string' ? change.operation : 'change', path: relative(change.path, cwd) }]
      : [],
  )
  const first = changes[0]
  if (!first) return ''
  const kept = isRecord(item._meta) && isRecord(item._meta[V1_DIFF]) ? item._meta[V1_DIFF] : undefined
  if (kept && typeof kept.newText === 'string')
    return diffOf(first.path, typeof kept.oldText === 'string' ? kept.oldText : '', kept.newText)
  const patch = isRecord(item.patch) && item.patch.format === 'git_patch' && typeof item.patch.text === 'string' ? item.patch.text : ''
  const rows = patchRows(patch)
  if (rows.length > 0) return diffRows(changes.map((change) => change.path).join(', '), rows)
  return changes.map((change) => `${change.operation} ${change.path}`).join('\n')
}

function partsOf(content: unknown, cwd: string, from: string): string[] {
  const parts: string[] = []
  for (const item of Array.isArray(content) ? content.filter(isRecord) : []) {
    if (item.type === 'content' && blockText(item.content, from)) parts.push(blockText(item.content, from))
    else if (item.type === 'diff') {
      const shown = changesDiffOf(item, cwd)
      if (shown) parts.push(shown)
    }
  }
  return parts
}

function outputOf(u: { readonly content?: unknown; readonly rawOutput?: unknown }, cwd: string, from: string): string {
  const parts = partsOf(u.content, cwd, from)
  const raw = u.rawOutput
  if (parts.length === 0 && raw !== undefined && raw !== null) {
    if (typeof raw === 'string') parts.push(raw)
    else if (isRecord(raw) && typeof raw.output === 'string') parts.push(raw.output)
    else if (!(isRecord(raw) && typeof raw.exit_code === 'number' && Object.keys(raw).length === 1)) parts.push(JSON.stringify(raw))
  }
  return cap(parts.join('\n').trim(), 2000)
}

function ask(e: Extract<Heard, { relay: 'ask' }>): Ask | undefined {
  if (typeof e.id !== 'string' || !Array.isArray(e.options)) return undefined
  const options = e.options
    .filter(isRecord)
    .map((o): Unchecked<AskOption> => o)
    .flatMap((o) =>
      typeof o.optionId === 'string' && typeof o.name === 'string' && typeof o.kind === 'string'
        ? [{ optionId: o.optionId, name: o.name, kind: o.kind }]
        : [],
    )
  return {
    id: e.id,
    title: typeof e.title === 'string' ? e.title : '',
    kind: typeof e.kind === 'string' ? e.kind : 'other',
    ...(typeof e.command === 'string' ? { command: e.command } : {}),
    options,
  }
}

function shownSchema(value: unknown, key = ''): unknown {
  if (typeof value === 'string') return key === 'title' || key === 'description' || key === 'default' ? unhidden(value) : value
  if (Array.isArray(value))
    return value.map((item) => (key === 'enumNames' && typeof item === 'string' ? unhidden(item) : shownSchema(item)))
  if (!isRecord(value)) return value
  const shown = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shownSchema(v, key === 'properties' ? '' : k)]))
  if (key === 'properties')
    return Object.fromEntries(
      Object.entries(shown).map(([name, field]) =>
        isRecord(field) && !field.title && unhidden(name) !== name ? [name, { ...field, title: unhidden(name) }] : [name, field],
      ),
    )
  const choices = value.enum
  if (Array.isArray(choices) && value.enumNames === undefined && choices.some((c) => typeof c === 'string' && unhidden(c) !== c))
    shown.enumNames = choices.map((c) => unhidden(String(c)))
  if (typeof value.const === 'string' && !value.title && unhidden(value.const) !== value.const) shown.title = unhidden(value.const)
  return shown
}

function question(e: Extract<Heard, { relay: 'question' }>): Question | undefined {
  if (typeof e.id !== 'string' || typeof e.message !== 'string') return undefined
  const message = unhidden(e.message)
  if (e.mode === 'url') {
    let host: string
    try {
      const url = new URL(String(e.url))
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
      host = url.host
    } catch {
      return undefined
    }
    return typeof e.url === 'string' && typeof e.elicitationId === 'string'
      ? { id: e.id, message: `${message} (opens ${host})`, mode: 'url', url: e.url, elicitationId: e.elicitationId }
      : undefined
  }
  return e.mode === 'form' && isRecord(e.requestedSchema)
    ? { id: e.id, mode: 'form', message, requestedSchema: shownSchema(e.requestedSchema) as Record<string, unknown> }
    : undefined
}

const planOf = (entries: unknown): Norm[] => {
  const kept = (Array.isArray(entries) ? entries.filter((entry) => isRecord(entry)) : []).flatMap((entry) =>
    typeof entry.content === 'string'
      ? [{ content: entry.content, status: typeof entry.status === 'string' ? entry.status : 'pending' }]
      : [],
  )
  return kept.length > 0 ? [{ k: 'plan', entries: kept }] : []
}

const trimmed = (value: unknown) => (typeof value === 'string' ? unhidden(value).trim() : '')
const severityLabel = (severity: unknown) => (severity === 'warning' ? 'Warning: ' : severity === 'error' ? 'Error: ' : '')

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

type Update<K extends SessionUpdate['sessionUpdate']> = Extract<SessionUpdate, { sessionUpdate: K }>
type Handlers = {
  [K in SessionUpdate['sessionUpdate']]?: (u: Update<K>, cwd: string, report: Record<string, unknown>) => Norm[]
}

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: over the limit when it was set; #97
function sessionEvents(cwdOf: () => string, from: string) {
  let context = 0
  let speaking: string | undefined
  const spoken = new Set<string>()
  const thought = new Set<string>()
  const streamed = new Map<string, string>()
  const terminals = new Map<string, Set<string>>()
  const terminalBytes = new Map<string, Uint8Array>()
  const terminalExit = new Map<string, number>()
  const shown = new Set<string>()
  const ended = new Set<string>()
  const titles = new Map<string, string>()
  const compactions = new Map<string, { before: number; summary: string }>()
  const kinds = new Map<string, string>()
  const printed = new Map<string, string>()
  const exits = new Map<string, number>()
  const paths = new Map<string, string>()
  const reported = new Map<string, string>()
  const chunkText = (content: unknown) => {
    const block = blockText(content, from)
    return isRecord(content) && content.type !== 'text' && block ? `\n${block}\n` : block
  }
  const speak = (id: string, text: string): Norm[] => {
    if (!text) return []
    const out: Norm[] = []
    if (id !== speaking) {
      speaking = id
      out.push({ k: 'message' })
    }
    out.push({ k: 'text', t: text })
    return out
  }
  const thoughtText = (content: unknown) =>
    isRecord(content) && content.type === 'text' && typeof content.text === 'string' ? content.text : ''
  const refer = (call: string, items: unknown) => {
    for (const item of Array.isArray(items) ? items.filter(isRecord) : [])
      if (item.type === 'terminal' && typeof item.terminalId === 'string')
        terminals.set(item.terminalId, (terminals.get(item.terminalId) ?? new Set()).add(call))
  }
  const terminalsOf = (call: string) => [...terminals].flatMap(([terminal, owners]) => (owners.has(call) ? [terminal] : []))
  const agentMessageChunk = (u: Update<'agent_message_chunk'>): Norm[] => {
    const text = chunkText(u.content)
    if (typeof u.messageId !== 'string' || !text) return []
    spoken.add(u.messageId)
    return speak(u.messageId, text)
  }
  const agentMessage = (u: Update<'agent_message'>): Norm[] => {
    if (typeof u.messageId !== 'string' || spoken.has(u.messageId)) return []
    const text = (Array.isArray(u.content) ? u.content : []).map(chunkText).join('')
    if (!text) return []
    spoken.add(u.messageId)
    return speak(u.messageId, text)
  }
  const agentThoughtChunk = (u: Update<'agent_thought_chunk'>): Norm[] => {
    const text = thoughtText(u.content)
    if (typeof u.messageId !== 'string' || !text) return []
    thought.add(u.messageId)
    return [{ k: 'thinking', t: text }]
  }
  const agentThought = (u: Update<'agent_thought'>): Norm[] => {
    if (typeof u.messageId !== 'string' || thought.has(u.messageId)) return []
    const text = (Array.isArray(u.content) ? u.content : []).map(thoughtText).join('')
    if (!text) return []
    thought.add(u.messageId)
    return [{ k: 'thinking', t: text }]
  }
  const toolCallContentChunk = (u: Update<'tool_call_content_chunk'>, cwd: string): Norm[] => {
    if (typeof u.toolCallId !== 'string' || ended.has(u.toolCallId)) return []
    const id = u.toolCallId
    refer(id, [u.content])
    const before = streamed.get(id) ?? reported.get(id) ?? ''
    const more = before.length >= STREAMED_CHARS ? '' : partsOf([u.content], cwd, from).join('\n')
    streamed.set(id, more ? (before ? `${before}\n${more}` : more) : before)
    return []
  }
  const terminalUpdate = (u: Update<'terminal_update'>): Norm[] => {
    if (typeof u.terminalId !== 'string') return []
    const terminal = u.terminalId
    const snapshot = isRecord(u.output) ? u.output.data : undefined
    if (u.output === null) terminalBytes.delete(terminal)
    if (typeof snapshot === 'string') terminalBytes.set(terminal, appended(undefined, bytesOf(snapshot)))
    const code = isRecord(u.exitStatus) ? u.exitStatus.exitCode : undefined
    if (u.exitStatus === null) terminalExit.delete(terminal)
    if (typeof code === 'number') terminalExit.set(terminal, code)
    return []
  }
  const terminalOutputChunk = (u: Update<'terminal_output_chunk'>): Norm[] => {
    if (typeof u.terminalId !== 'string') return []
    const terminal = u.terminalId
    terminalBytes.set(terminal, appended(terminalBytes.get(terminal), bytesOf(u.data)))
    return []
  }
  const noteCall = (id: string, u: Update<'tool_call_update'>) => {
    if (typeof u.title === 'string') titles.set(id, u.title)
    if (typeof u.kind === 'string') kinds.set(id, u.kind)
    const where = Array.isArray(u.locations) ? u.locations.find((l) => isRecord(l)) : undefined
    if (typeof where?.path === 'string') paths.set(id, where.path)
  }
  const noteOutput = (id: string, u: Update<'tool_call_update'>, report: Record<string, unknown>) => {
    const delta = isRecord(report.terminal_output_delta) ? report.terminal_output_delta.data : undefined
    if (typeof delta === 'string') printed.set(id, tail((printed.get(id) ?? '') + delta, 2000))
    const raw = isRecord(u.rawOutput) ? (u.rawOutput as Record<string, unknown>).exit_code : undefined
    const exit = isRecord(report.terminal_exit) ? report.terminal_exit.exit_code : raw
    if (typeof exit === 'number') exits.set(id, exit)
  }
  const noteContent = (id: string, u: Update<'tool_call_update'>, cwd: string) => {
    if (u.content === null || (Array.isArray(u.content) && u.content.some((item) => isRecord(item) && item.type === 'terminal'))) {
      streamed.delete(id)
      reported.delete(id)
    }
    if (Array.isArray(u.content)) {
      refer(id, u.content)
      const rendered = partsOf(u.content, cwd, from).join('\n')
      if (streamed.has(id) && rendered) streamed.set(id, rendered.slice(0, STREAMED_CHARS))
    }
    const now = Array.isArray(u.content) && u.content.length > 0 ? outputOf(u, cwd, from) : ''
    if (now) reported.set(id, now)
  }
  const callOf = (id: string, cwd: string): Norm => {
    const path = paths.get(id)
    return {
      k: 'call',
      id,
      kind: kinds.get(id) ?? 'other',
      title: clip(relative(titles.get(id) ?? 'tool', cwd)),
      ...(path ? { path } : {}),
    }
  }
  const opened = (id: string, cwd: string): Norm[] => {
    if (shown.has(id)) return []
    shown.add(id)
    return [callOf(id, cwd)]
  }
  const printedBy = (id: string) =>
    printed.get(id) ??
    tail(
      terminalsOf(id)
        .map((t) => new TextDecoder().decode(terminalBytes.get(t)))
        .join(''),
      2000,
    )
  const outputBy = (id: string, u: Update<'tool_call_update'>, cwd: string) => {
    const gathered = streamed.get(id)
    const own =
      gathered === undefined ? outputOf(u, cwd, from) : cap(gathered.trim(), 2000) || outputOf({ rawOutput: u.rawOutput }, cwd, from)
    const said = own || reported.get(id) || printedBy(id).trim()
    const code = exits.get(id) ?? terminalsOf(id).flatMap((t) => terminalExit.get(t) ?? [])[0]
    return code && !said.includes(`exit code ${code}`) ? `${said}${said ? '\n' : ''}exit code ${code}` : said
  }
  const release = (id: string) => {
    for (const terminal of terminalsOf(id)) {
      const owners = terminals.get(terminal)
      owners?.delete(id)
      if (owners?.size === 0) {
        terminals.delete(terminal)
        terminalBytes.delete(terminal)
        terminalExit.delete(terminal)
      }
    }
  }
  const closed = (id: string, u: Update<'tool_call_update'>, cwd: string): Norm[] => {
    ended.add(id)
    const output = outputBy(id, u, cwd)
    const called: Norm = {
      k: 'called',
      id,
      output: output || (u.status === 'cancelled' ? 'cancelled' : ''),
      failed: u.status !== 'completed',
    }
    streamed.delete(id)
    release(id)
    return [called]
  }
  const toolCallUpdate = (u: Update<'tool_call_update'>, cwd: string, report: Record<string, unknown>): Norm[] => {
    if (typeof u.toolCallId !== 'string' || ended.has(u.toolCallId)) return []
    const id = u.toolCallId
    noteCall(id, u)
    noteOutput(id, u, report)
    noteContent(id, u, cwd)
    if (u.status === 'in_progress') return opened(id, cwd)
    if (u.status === 'completed' || u.status === 'failed' || u.status === 'cancelled') return [...opened(id, cwd), ...closed(id, u, cwd)]
    return []
  }
  const notice = (u: Update<'notice'>): Norm[] => {
    const title = trimmed(u.title)
    if (!title) return []
    const description = trimmed(u.description)
    const detail = description ? `${/[.!?:]$/.test(title) ? '' : '.'} ${description}` : ''
    return [{ k: 'notice', t: `${severityLabel(u.severity)}${title}${detail}` }]
  }
  const planUpdate = (u: Update<'plan_update'>): Norm[] => (isRecord(u.plan) && u.plan.type === 'items' ? planOf(u.plan.entries) : [])
  const compactionStart = (id: string): Norm[] => {
    if (compactions.has(id)) return []
    compactions.set(id, { before: context, summary: '' })
    return [{ k: 'call', id, kind: 'compact', title: 'conversation' }]
  }
  const summaryText = (u: Update<'compaction_summary_chunk' | 'compaction_update'>) => {
    const blocks = u.sessionUpdate === 'compaction_summary_chunk' ? [u.content] : Array.isArray(u.summary) ? u.summary : []
    return blocks.map((b) => (isRecord(b) && b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('')
  }
  const compactionEnd = (
    u: Update<'compaction_summary_chunk' | 'compaction_update'>,
    id: string,
    c: { before: number; summary: string },
  ): Norm[] => {
    if (u.sessionUpdate !== 'compaction_update' || u.status === 'in_progress' || ended.has(id)) return []
    ended.add(id)
    const failed = u.status !== 'completed'
    const output = failed
      ? (typeof u.error === 'string' && u.error) || `Compaction ${u.status}.`
      : compactionOutput({ before: c.before || undefined, summary: c.summary })
    return [{ k: 'called', id, output, failed }]
  }
  const compaction = (u: Update<'compaction_summary_chunk' | 'compaction_update'>): Norm[] => {
    if (typeof u.compactionId !== 'string') return []
    const id = `compaction:${u.compactionId}`
    const started = compactionStart(id)
    const c = compactions.get(id) ?? { before: context, summary: '' }
    const said = summaryText(u)
    c.summary = u.sessionUpdate === 'compaction_summary_chunk' ? c.summary + said : u.summary === undefined ? c.summary : said
    return [...started, ...compactionEnd(u, id, c)]
  }
  const usageUpdate = (u: Update<'usage_update'>): Norm[] => {
    if (typeof u.used !== 'number') return []
    context = u.used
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
  const read = (u: SessionUpdate, report: Record<string, unknown> = {}): Norm[] => {
    const cwd = cwdOf()
    if (!Object.hasOwn(handlers, u.sessionUpdate)) return []
    const handle = handlers[u.sessionUpdate] as
      | ((update: SessionUpdate, cwd: string, report: Record<string, unknown>) => Norm[])
      | undefined
    return handle?.(u, cwd, report) ?? []
  }
  return {
    read,
    context: () => context,
    steered: () => {
      speaking = undefined
    },
  }
}

const SHOWN: ReadonlySet<string> = new Set(['message', 'text', 'thinking', 'plan', 'call', 'called', 'notice'])

const ENDS: readonly RelayKind[] = ['interrupted', 'error', 'done']

type Message = { to?: string; from?: string; other?: string; blocks: unknown[]; said: boolean }
type Seen = { session: string | undefined; ending: boolean }
type LineHandlers = {
  [K in SessionUpdate['sessionUpdate']]?: (u: Update<K>, seen: Seen) => Norm[]
}
type RelayHandlers = { [K in RelayKind]: (e: Extract<Heard, { relay: K }>) => Norm[] }

const idOf = (value: unknown) => (typeof value === 'string' ? value : undefined)

const outgoing = (m: Message, session: string) => (m.to !== undefined ? m.to !== session : m.from === session)

const held = (moving: ReadonlySet<string> | undefined, session: string, m: Message | undefined, sent: boolean) =>
  (moving !== undefined && !moving.has(session) && !(sent && m?.to !== undefined && moving.has(m.to))) || (sent && m?.to === undefined)

const failureOf = (error: unknown) => (isRecord(error) && typeof error.message === 'string' ? error.message : 'error')

const parseLine = (line: string): Record<string, unknown> | undefined => {
  try {
    const parsed: unknown = JSON.parse(line)
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

const movingOf = (u: SessionUpdate, session: string | undefined): ReadonlySet<string> =>
  new Set([session, u.sessionUpdate === 'subagent_update' ? u.sessionId : undefined].filter((s) => typeof s === 'string'))

const modelOf = (u: Update<'config_option_update'>) => {
  const option = (Array.isArray(u.configOptions) ? u.configOptions : []).find((o) => isRecord(o) && o.category === 'model')
  return isRecord(option) && typeof option.currentValue === 'string' ? option.currentValue : undefined
}

const childUpdate = (u: Update<'subagent_update'>, seen: Seen): Norm[] => {
  if (typeof u.sessionId !== 'string' || seen.session === undefined) return []
  const now = isRecord(u.state) ? u.state : undefined
  const state = typeof now?.state === 'string' ? now.state : undefined
  const idle = now?.state === 'idle' ? now : undefined
  const failure = idle?.stopReason === 'error' ? failureOf(idle.error) : unfinished(idle?.stopReason)
  return [
    {
      k: 'child',
      id: u.sessionId,
      parent: seen.session,
      ...(typeof u.title === 'string' ? { title: u.title } : {}),
      ...(typeof u.description === 'string' ? { description: u.description } : {}),
      ...(state ? { state } : {}),
      ...(failure ? { failure } : {}),
      ...(idle?.stopReason === 'cancelled' ? { cancelled: true } : {}),
    },
  ]
}

const relayHandlers = (set: {
  session: (e: Extract<Heard, { relay: 'session' }>) => Norm[]
  steered: () => Norm[]
  interrupted: () => Norm[]
}): RelayHandlers => ({
  session: set.session,
  model: (e) => (typeof e.name === 'string' ? [{ k: 'model', name: e.name }] : []),
  steered: set.steered,
  interrupted: set.interrupted,
  question_closed: (e) => (typeof e.id === 'string' ? [{ k: 'question-closed', id: e.id }] : []),
  question: (e) => {
    const asked = question(e)
    return asked ? [{ k: 'question', question: asked }] : []
  },
  ask: (e) => {
    const asked = ask(e)
    return asked ? [{ k: 'ask', ask: asked }] : []
  },
  error: (e) => [{ k: 'error', message: typeof e.message === 'string' ? e.message : 'the relay failed' }],
  session_lost: () => [{ k: 'lost' }],
  agent_exit: () => [],
  done: () => [],
  forgotten: () => [],
})

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: over the limit when it was set; #97
export function relayEvents(from = 'the agent'): (line: string) => Norm[] {
  let live = false
  let working = false
  let cwd = ''
  let root: string | undefined
  const own = sessionEvents(() => cwd, from)
  const children = new Map<string, ReturnType<typeof sessionEvents>>()
  const messages = new Map<string, Message>()
  const waiting = new Set<string>()
  let kept = false
  let moving: ReadonlySet<string> | undefined
  const entry = (key: string) => {
    const found = messages.get(key)
    if (found) return found
    const made: Message = { blocks: [], said: false }
    messages.set(key, made)
    return made
  }
  const link = (a: string, b: string) => {
    entry(a).other = b
    entry(b).other = a
  }
  const said = (blocks: readonly unknown[]) =>
    blocks
      .map((block) => blockText(block, from))
      .filter(Boolean)
      .join('')
  const keepWhole = (u: Update<'session_message'>, m: Message, key: string, session: string) => {
    if (u.recipientSessionId !== undefined) m.to = idOf(u.recipientSessionId)
    if (u.senderSessionId !== undefined) m.from = idOf(u.senderSessionId)
    if (u.content !== undefined) m.blocks = Array.isArray(u.content) ? [...u.content] : []
    const sent = outgoing(m, session)
    if (sent && m.to !== undefined && typeof u.recipientMessageId === 'string') link(key, `${m.to}\n${u.recipientMessageId}`)
    if (!sent && m.from !== undefined && typeof u.senderMessageId === 'string') link(key, `${m.from}\n${u.senderMessageId}`)
  }
  const keep = (u: Update<'session_message' | 'session_message_chunk'>, session: string) => {
    kept = true
    if (typeof u.messageId !== 'string') return
    const key = `${session}\n${u.messageId}`
    const m = entry(key)
    if (u.sessionUpdate === 'session_message') keepWhole(u, m, key, session)
    else if (isRecord(u.content)) m.blocks.push(u.content)
    if (!m.said) waiting.add(key)
  }
  const toldTo = (to: string, t: string): Norm => (to === root ? { k: 'told', t } : { k: 'of', child: to, norm: { k: 'told', t } })
  const tell = (m: Message, sent: boolean, session: string): Norm | undefined => {
    if (m.said) return undefined
    const other = m.other === undefined ? undefined : messages.get(m.other)
    if (other?.said) {
      m.said = true
      return undefined
    }
    const t = said(m.blocks)
    if (!t || (sent && other !== undefined && said(other.blocks))) return undefined
    m.said = true
    if (other) other.said = true
    return toldTo(sent ? (m.to as string) : session, t)
  }
  const flush = (): Norm[] => {
    const out: Norm[] = []
    for (const key of waiting) {
      const session = key.slice(0, key.indexOf('\n'))
      const m = messages.get(key)
      const sent = m !== undefined && outgoing(m, session)
      if (held(moving, session, m, sent)) continue
      waiting.delete(key)
      const told = m === undefined ? undefined : tell(m, sent, session)
      if (told) out.push(told)
    }
    return out
  }
  const finished = (stopReason: unknown, raw: unknown): Norm[] => {
    const usage: Unchecked<Record<UsageRead, unknown>> = isRecord(raw) ? raw : {}
    const output = typeof usage.outputTokens === 'number' ? usage.outputTokens : 0
    const why = unfinished(stopReason)
    return [
      { k: 'usage', usage: { input: own.context(), cacheRead: 0, cacheWrite: 0, output } },
      ...(why ? [{ k: 'unfinished', why } as const] : []),
    ]
  }
  const relayKinds = relayHandlers({
    session: (e) => {
      if (typeof e.cwd === 'string' && e.cwd) cwd = e.cwd.replace(/\/+$/, '')
      if (typeof e.sessionId === 'string') root = e.sessionId
      return typeof e.sessionId === 'string' ? [{ k: 'session', id: e.sessionId }] : []
    },
    steered: () => {
      live = true
      working = true
      own.steered()
      return [{ k: 'steered' }]
    },
    interrupted: () => {
      live = false
      return [{ k: 'interrupted' }, { k: 'tool', t: '\n▸ interrupted\n' }]
    },
  })
  const relayLine = (e: Heard): Norm[] => {
    if (!ENDS.includes(e.relay)) moving = new Set()
    if (!Object.hasOwn(relayKinds, e.relay)) return []
    return (relayKinds[e.relay] as (e: Heard) => Norm[])(e)
  }
  const stateUpdate = (u: Update<'state_update'>, seen: Seen): Norm[] => {
    if (!seen.ending) return []
    const failed = u.stopReason === 'error' ? [{ k: 'error', message: failureOf(u.error) } as const] : []
    return [...finished(u.stopReason, u.usage), ...failed]
  }
  const lineKinds: LineHandlers = {
    state_update: stateUpdate,
    session_message: (u, seen) => {
      if (seen.session !== undefined) keep(u, seen.session)
      return []
    },
    session_message_chunk: (u, seen) => {
      if (seen.session !== undefined) keep(u, seen.session)
      return []
    },
    subagent_update: childUpdate,
  }
  const childOf = (session: string) => {
    const known = children.get(session)
    if (known) return known
    const made = sessionEvents(() => cwd, from)
    children.set(session, made)
    return made
  }
  const nested = (u: SessionUpdate, report: Record<string, unknown>, session: string): Norm[] => {
    if (u.sessionUpdate === 'config_option_update') {
      const value = modelOf(u)
      return value ? [{ k: 'of', child: session, norm: { k: 'model', name: value } }] : []
    }
    return childOf(session)
      .read(u, report)
      .flatMap((norm): Norm[] => (SHOWN.has(norm.k) ? [{ k: 'of', child: session, norm }] : []))
  }
  const track = (u: SessionUpdate, ofRoot: boolean) => {
    if (u.sessionUpdate === 'state_update' && ofRoot && (u.state === 'running' || u.state === 'requires_action')) working = true
    const ending = u.sessionUpdate === 'state_update' && u.state === 'idle' && ofRoot && working
    if (ending) working = false
    return ending
  }
  const update = (e: Record<string, unknown>, u: SessionUpdate): Norm[] => {
    const session = typeof e.sessionId === 'string' ? e.sessionId : root
    const ofRoot = root === undefined || session === undefined || session === root
    const ending = track(u, ofRoot)
    moving = ending ? undefined : movingOf(u, session)
    if (Object.hasOwn(lineKinds, u.sessionUpdate)) {
      const handle = lineKinds[u.sessionUpdate] as ((update: SessionUpdate, seen: Seen) => Norm[]) | undefined
      return handle?.(u, { session, ending }) ?? []
    }
    const report = isRecord(e._meta) ? e._meta : {}
    return ofRoot || session === undefined ? own.read(u, report) : nested(u, report, session)
  }
  const read = (line: string): Norm[] => {
    const e = parseLine(line)
    if (e === undefined) return []
    if (e.relay !== undefined) return typeof e.relay === 'string' ? relayLine(e as Heard) : []
    if (!live || !isRecord(e.update) || typeof e.update.sessionUpdate !== 'string') return []
    return update(e, e.update as SessionUpdate)
  }
  return (line) => {
    kept = false
    moving = undefined
    const norms = read(line)
    return kept ? norms : [...flush(), ...norms]
  }
}
