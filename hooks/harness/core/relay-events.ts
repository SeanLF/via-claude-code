import { isRecord } from '../../shared/json'
import { ask, blockText, question, unfinished } from './events'
import type { Norm } from './norm'
import { type SessionState, sessionState, sessionStep, type Update } from './session-events'
import type { SessionUpdate, UsageRead } from './wire'
import type { Heard, RelayKind, Unchecked } from './wire-relay'

export type Message = { to?: string; from?: string; other?: string; blocks: unknown[]; said: boolean }

export type RelayState = {
  readonly from: string
  live: boolean
  working: boolean
  cwd: string
  root: string | undefined
  readonly own: SessionState
  readonly children: Map<string, SessionState>
  readonly messages: Map<string, Message>
  readonly waiting: Set<string>
  kept: boolean
  moving: ReadonlySet<string> | undefined
}

export function relayState(from: string): RelayState {
  return {
    from,
    live: false,
    working: false,
    cwd: '',
    root: undefined,
    own: sessionState(from),
    children: new Map(),
    messages: new Map(),
    waiting: new Set(),
    kept: false,
    moving: undefined,
  }
}

const SHOWN: ReadonlySet<string> = new Set(['message', 'text', 'thinking', 'plan', 'call', 'called', 'notice'])

const ENDS: readonly RelayKind[] = ['interrupted', 'error', 'done']

type Seen = { session: string | undefined; ending: boolean }
type LineHandlers = {
  [K in SessionUpdate['sessionUpdate']]?: (s: RelayState, u: Update<K>, seen: Seen) => Norm[]
}
type RelayHandlers = { [K in RelayKind]: (s: RelayState, e: Extract<Heard, { relay: K }>) => Norm[] }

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

const childUpdate = (_: RelayState, u: Update<'subagent_update'>, seen: Seen): Norm[] => {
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

const entry = (s: RelayState, key: string) => {
  const found = s.messages.get(key)
  if (found) return found
  const made: Message = { blocks: [], said: false }
  s.messages.set(key, made)
  return made
}

const link = (s: RelayState, a: string, b: string) => {
  entry(s, a).other = b
  entry(s, b).other = a
}

const said = (s: RelayState, blocks: readonly unknown[]) =>
  blocks
    .map((block) => blockText(block, s.from))
    .filter(Boolean)
    .join('')

const keepWhole = (s: RelayState, u: Update<'session_message'>, key: string, session: string) => {
  const m = entry(s, key)
  if (u.recipientSessionId !== undefined) m.to = idOf(u.recipientSessionId)
  if (u.senderSessionId !== undefined) m.from = idOf(u.senderSessionId)
  if (u.content !== undefined) m.blocks = Array.isArray(u.content) ? [...u.content] : []
  const sent = outgoing(m, session)
  if (sent && m.to !== undefined && typeof u.recipientMessageId === 'string') link(s, key, `${m.to}\n${u.recipientMessageId}`)
  if (!sent && m.from !== undefined && typeof u.senderMessageId === 'string') link(s, key, `${m.from}\n${u.senderMessageId}`)
}

const keep = (s: RelayState, u: Update<'session_message' | 'session_message_chunk'>, seen: Seen): Norm[] => {
  const session = seen.session
  if (session === undefined) return []
  s.kept = true
  if (typeof u.messageId !== 'string') return []
  const key = `${session}\n${u.messageId}`
  const m = entry(s, key)
  if (u.sessionUpdate === 'session_message') keepWhole(s, u, key, session)
  else if (isRecord(u.content)) m.blocks.push(u.content)
  if (!m.said) s.waiting.add(key)
  return []
}

const toldTo = (s: RelayState, to: string, t: string): Norm =>
  to === s.root ? { k: 'told', t } : { k: 'of', child: to, norm: { k: 'told', t } }

const tell = (s: RelayState, m: Message, sent: boolean, session: string): Norm | undefined => {
  if (m.said) return undefined
  const other = m.other === undefined ? undefined : s.messages.get(m.other)
  if (other?.said) {
    m.said = true
    return undefined
  }
  const t = said(s, m.blocks)
  if (!t || (sent && other !== undefined && said(s, other.blocks))) return undefined
  m.said = true
  if (other) other.said = true
  return toldTo(s, sent ? (m.to as string) : session, t)
}

const flush = (s: RelayState): Norm[] => {
  const out: Norm[] = []
  for (const key of s.waiting) {
    const session = key.slice(0, key.indexOf('\n'))
    const m = s.messages.get(key)
    const sent = m !== undefined && outgoing(m, session)
    if (held(s.moving, session, m, sent)) continue
    s.waiting.delete(key)
    const told = m === undefined ? undefined : tell(s, m, sent, session)
    if (told) out.push(told)
  }
  return out
}

const finished = (s: RelayState, stopReason: unknown, raw: unknown): Norm[] => {
  const usage: Unchecked<Record<UsageRead, unknown>> = isRecord(raw) ? raw : {}
  const output = typeof usage.outputTokens === 'number' ? usage.outputTokens : 0
  const why = unfinished(stopReason)
  return [
    { k: 'usage', usage: { input: s.own.context, cacheRead: 0, cacheWrite: 0, output } },
    ...(why ? [{ k: 'unfinished', why } as const] : []),
  ]
}

const relayKinds: RelayHandlers = {
  session: (s, e) => {
    if (typeof e.cwd === 'string' && e.cwd) s.cwd = e.cwd.replace(/\/+$/, '')
    if (typeof e.sessionId === 'string') s.root = e.sessionId
    return typeof e.sessionId === 'string' ? [{ k: 'session', id: e.sessionId }] : []
  },
  model: (_, e) => (typeof e.name === 'string' ? [{ k: 'model', name: e.name }] : []),
  steered: (s) => {
    s.live = true
    s.working = true
    s.own.speaking = undefined
    return [{ k: 'steered' }]
  },
  interrupted: (s) => {
    s.live = false
    return [{ k: 'interrupted' }, { k: 'tool', t: '\n▸ interrupted\n' }]
  },
  question_closed: (_, e) => (typeof e.id === 'string' ? [{ k: 'question-closed', id: e.id }] : []),
  question: (_, e) => {
    const asked = question(e)
    return asked ? [{ k: 'question', question: asked }] : []
  },
  ask: (_, e) => {
    const asked = ask(e)
    return asked ? [{ k: 'ask', ask: asked }] : []
  },
  error: (_, e) => [{ k: 'error', message: typeof e.message === 'string' ? e.message : 'the relay failed' }],
  session_lost: () => [{ k: 'lost' }],
  agent_exit: () => [],
  done: () => [],
  forgotten: () => [],
}

const relayLine = (s: RelayState, e: Heard): Norm[] => {
  if (!ENDS.includes(e.relay)) s.moving = new Set()
  if (!Object.hasOwn(relayKinds, e.relay)) return []
  return (relayKinds[e.relay] as (s: RelayState, e: Heard) => Norm[])(s, e)
}

const stateUpdate = (s: RelayState, u: Update<'state_update'>, seen: Seen): Norm[] => {
  if (!seen.ending) return []
  const failed = u.stopReason === 'error' ? [{ k: 'error', message: failureOf(u.error) } as const] : []
  return [...finished(s, u.stopReason, u.usage), ...failed]
}

const lineKinds: LineHandlers = {
  state_update: stateUpdate,
  session_message: keep,
  session_message_chunk: keep,
  subagent_update: childUpdate,
}

const childOf = (s: RelayState, session: string) => {
  const known = s.children.get(session)
  if (known) return known
  const made = sessionState(s.from)
  s.children.set(session, made)
  return made
}

const nested = (s: RelayState, u: SessionUpdate, report: Record<string, unknown>, session: string): Norm[] => {
  if (u.sessionUpdate === 'config_option_update') {
    const value = modelOf(u)
    return value ? [{ k: 'of', child: session, norm: { k: 'model', name: value } }] : []
  }
  return sessionStep(childOf(s, session), { update: u, cwd: s.cwd, report }).flatMap((norm): Norm[] =>
    SHOWN.has(norm.k) ? [{ k: 'of', child: session, norm }] : [],
  )
}

const track = (s: RelayState, u: SessionUpdate, ofRoot: boolean) => {
  if (u.sessionUpdate === 'state_update' && ofRoot && (u.state === 'running' || u.state === 'requires_action')) s.working = true
  const ending = u.sessionUpdate === 'state_update' && u.state === 'idle' && ofRoot && s.working
  if (ending) s.working = false
  return ending
}

const update = (s: RelayState, e: Record<string, unknown>, u: SessionUpdate): Norm[] => {
  const session = typeof e.sessionId === 'string' ? e.sessionId : s.root
  const ofRoot = s.root === undefined || session === undefined || session === s.root
  const ending = track(s, u, ofRoot)
  s.moving = ending ? undefined : movingOf(u, session)
  if (Object.hasOwn(lineKinds, u.sessionUpdate)) {
    const handle = lineKinds[u.sessionUpdate] as ((s: RelayState, update: SessionUpdate, seen: Seen) => Norm[]) | undefined
    return handle?.(s, u, { session, ending }) ?? []
  }
  const report = isRecord(e._meta) ? e._meta : {}
  return ofRoot || session === undefined ? sessionStep(s.own, { update: u, cwd: s.cwd, report }) : nested(s, u, report, session)
}

const read = (s: RelayState, line: string): Norm[] => {
  const e = parseLine(line)
  if (e === undefined) return []
  if (e.relay !== undefined) return typeof e.relay === 'string' ? relayLine(s, e as Heard) : []
  if (!s.live || !isRecord(e.update) || typeof e.update.sessionUpdate !== 'string') return []
  return update(s, e, e.update as SessionUpdate)
}

export function relayStep(s: RelayState, line: string): Norm[] {
  s.kept = false
  s.moving = undefined
  const norms = read(s, line)
  return s.kept ? norms : [...flush(s), ...norms]
}

export function relayEvents(from = 'the agent'): (line: string) => Norm[] {
  const s = relayState(from)
  return (line) => relayStep(s, line)
}
