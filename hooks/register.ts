import type { AgentSpawnInput, AgentSpawnResult, EngineInterface, On, Register } from 'claude-code'
import { createRecord, recordOf, updateRecord } from './agents/record'
import { beginStart, endStart, type Start } from './agents/starting'
import type { Adapter } from './harness/adapter'
import { HARNESSES } from './harness/harnesses'
import { isModel, promptOf } from './harness/prompt'
import { woken } from './nested/core/children'
import { steer, typed } from './questions/steer'
import { onChecks, onLifecycle, onRender, onStarting, onTools, onTurnStep, sizeWindow } from './register-handlers'
import { CHILD_CALL } from './run/core/steps'
import type { World } from './world'

const SENT = 'The coordinator sent a message while you were working:\n'
const ADDRESS = '\n\nAddress this before completing your current task.'
function fromCoordinator(text: string): string | undefined {
  if (!text.startsWith(SENT) || !text.endsWith(ADDRESS)) return undefined
  return text.slice(SENT.length, -ADDRESS.length).trim()
}
const OPEN = '<teammate-message'
const CLOSE = '</teammate-message>'
const skipSpace = (text: string, from: number): number => {
  let at = from
  while (at < text.length && /\s/.test(text[at] as string)) at += 1
  return at
}

const quoteAfter = (quote: string, character: string): string => {
  if (quote) return character === quote ? '' : quote
  return character === '"' || character === "'" ? character : ''
}

function tagEnd(text: string, from: number): number {
  let quote = ''
  let end = from
  for (; end < text.length; end += 1) {
    const character = text[end] as string
    if (!quote && character === '>') break
    quote = quoteAfter(quote, character)
  }
  return end
}

const trimmedBody = (body: string): string => body.replace(/^\r?\n/, '').replace(/\r?\n$/, '')

function messageAt(text: string, at: number): { body: string; next: number } | undefined {
  if (!text.startsWith(OPEN, at) || !/[\s>]/.test(text[at + OPEN.length] ?? '')) return undefined
  const end = tagEnd(text, at + OPEN.length)
  const close = text.indexOf(CLOSE, end + 1)
  if (end >= text.length || close < 0) return undefined
  return { body: trimmedBody(text.slice(end + 1, close)), next: close + CLOSE.length }
}

function messagesIn(text: string): string[] | undefined {
  const inner: string[] = []
  let at = skipSpace(text, 0)
  while (at < text.length) {
    const taken = messageAt(text, at)
    if (taken === undefined) return undefined
    inner.push(taken.body)
    at = skipSpace(text, taken.next)
  }
  return inner
}

export function unwrapped(text: string): string {
  const sent = fromCoordinator(text)
  if (sent !== undefined) return sent
  const inner = messagesIn(text)
  return inner !== undefined && inner.length > 0 ? inner.join('\n\n') : text
}

const STEP = 'mcp__plugin_via_step__step'

function choiceOf(world: World, adapter: Adapter, prompt: string): { model?: string; thinking?: string } {
  const asked = promptOf(unwrapped(prompt), adapter)
  const fallback = adapter.defaultModel && isModel(world.defaultModel) ? world.defaultModel : undefined
  return { model: asked.model ?? fallback, thinking: asked.thinking }
}

function handsBack(event: { permissionMode?: string; isTeammate?: boolean; workflow?: unknown; fork?: boolean }): boolean {
  return event.permissionMode === 'auto' && !event.isTeammate && event.workflow === undefined && !event.fork
}

type Spawn = {
  world: World
  e: AgentSpawnInput
  next: (event: AgentSpawnInput) => Promise<AgentSpawnResult>
  start: Start
}

type Host = Pick<EngineInterface, 'plugin' | 'session' | 'store' | 'ui'>

async function spawnedChild(spawn: Spawn, $: Host, adapter: Adapter, key: string): Promise<AgentSpawnResult> {
  const { world, e, next } = spawn
  world.spawns.delete(e.tool_use_id)
  if (!e.background) {
    const channel = world.channels.get(key)
    if (channel) channel.read = true
    return { deny: "via shows a harness's subagent only as a background agent, and background tasks are off" }
  }
  const model = world.channels.get(key)?.model
  const started = await next({ ...e, model: model ?? adapter.name, ...(model ? { description: `${e.description} · ${model}` } : {}) })
  if (started.agentId) {
    spawn.start.entry.agentId = started.agentId
    world.nested.set(started.agentId, key)
    world.background.add(started.agentId)
    await createRecord(world, $, started.agentId, {
      harness: adapter.name,
      nested: true,
      handback: handsBack(e),
      mode: e.permissionMode ?? 'default',
      description: e.description,
    })
    spawn.start.publish(started.agentId)
  }
  return started
}

async function keepSpawn({ world, e, start }: Spawn, $: Host, adapter: Adapter, agentId: string): Promise<void> {
  start.entry.agentId = agentId
  if (e.background) world.background.add(agentId)
  else world.background.delete(agentId)
  const terms = { harness: adapter.name, handback: handsBack(e), mode: e.permissionMode ?? 'default' }
  const cwd = await $.session.cwd().catch(() => undefined)
  const kept = await recordOf(world, $, agentId)
  if (kept !== undefined && !kept.rebuilt)
    await updateRecord(world, $, agentId, { ...terms, description: e.description || kept.description, cwd: kept.cwd ?? cwd })
  else await createRecord(world, $, agentId, { ...terms, description: e.description, cwd })
  if (!start.entry.skipped.has(agentId)) world.seeds.set(agentId, e.prompt)
  start.publish(agentId)
}

async function spawnedOwn(spawn: Spawn, $: Host, adapter: Adapter): Promise<AgentSpawnResult> {
  const { world, e, next } = spawn
  const choice = e.resume ? undefined : choiceOf(world, adapter, e.prompt)
  const shown = choice && !e.workflow ? [choice.model, choice.thinking].filter(Boolean).join(' · ') : ''
  const started = await next(
    choice ? { ...e, model: choice.model ?? adapter.name, ...(shown ? { description: `${e.description} · ${shown}` } : {}) } : e,
  )
  if (started.agentId) await keepSpawn(spawn, $, adapter, started.agentId)
  return started
}

type Spawning = Omit<Spawn, 'start'>

async function spawned({ world, e, next }: Spawning, $: Host): Promise<AgentSpawnResult> {
  const [plugin, name = ''] = (e.subagentType ?? '').split(':')
  const adapter = plugin === $.plugin.name ? world.adapters.get(name) : undefined
  if (adapter === undefined) return next(e)
  const key = e.tool_use_id.startsWith(CHILD_CALL) ? world.spawns.get(e.tool_use_id) : undefined
  const spawn: Spawn = { world, e, next, start: beginStart(world, adapter.name, e.resume?.agentId) }
  try {
    return await (key !== undefined ? spawnedChild(spawn, $, adapter, key) : spawnedOwn(spawn, $, adapter))
  } finally {
    endStart(world, spawn.start)
  }
}

function onAppend(on: On, world: World): void {
  on('session.append', async ($, event, next) => {
    const inbox = event.agentId === undefined ? undefined : world.inboxes.get(event.agentId)
    const theirs = event.origin.kind === 'composer' || event.origin.kind === 'bridge'
    if (inbox !== undefined && theirs && event.message.type === 'attachment' && event.message.name === 'queued_command') {
      const message = typed(event.message.content)
      if (message)
        await steer($, inbox, message).catch((err: unknown) => $.ui.log(`via could not pass your message to ${inbox.name}: ${String(err)}`))
    }
    return next(event)
  })
}

function onTurnStart(on: On, world: World): void {
  on('turn.start', async ($, event, next) => {
    if (event.agentId === undefined) {
      await $.session
        .model()
        .then((main) => sizeWindow($, main))
        .catch(() => undefined)
    } else {
      const rest = woken(event.text, world.nested)
      if (rest === '') {
        world.turns.set(event.turnId, { prompt: '', wake: true })
        return next(event)
      }
      world.turns.set(event.turnId, { prompt: unwrapped(rest ?? event.text) })
    }
    return next(event)
  })
}

export const register: Register = (on, options) => {
  const asked = options.timeoutMinutes
  const world: World = {
    adapters: new Map<string, Adapter>(HARNESSES.map((adapter) => [adapter.name, adapter])),
    defaultModel: typeof options.defaultModel === 'string' ? options.defaultModel.trim() : '',
    latest: new Set(options.codexAcp === 'latest' ? ['codex'] : []),
    timeoutMinutes: typeof asked === 'number' && Number.isFinite(asked) && asked > 0 ? asked : 30,
    turns: new Map(),
    seeds: new Map(),
    starting: new Set(),
    records: new Map(),
    installs: new Map(),
    others: new Set(),
    inboxes: new Map(),
    channels: new Map(),
    nested: new Map(),
    parents: new Map(),
    spawns: new Map(),
    tool: STEP,
    jobs: new Map(),
    calls: new Map(),
    handed: new Map(),
    asking: new Map(),
    asked: 0,
    interactive: true,
    background: new Set(),
  }
  onStarting(on, world)
  onChecks(on, world, STEP)
  onAppend(on, world)
  on('agent.spawn', ($, e, next) => spawned({ world, e, next }, $))
  onTurnStart(on, world)
  onLifecycle(on, world)
  onTools(on, world, STEP)
  onRender(on, world)
  onTurnStep(on, world)
}
