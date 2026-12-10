import type { EngineInterface } from 'claude-code'
import type { Choice } from '../../types'

export type AgentRecord = {
  harness: string
  nested?: true
  handback: boolean
  mode: string
  description?: string
  choice?: Choice
  session?: string
  sessionStored?: true
  cwd?: string
  runningUntil?: number
  report?: string
  handedBack?: boolean
  rebuilt?: true
  forgotten?: true
}

export type Records = {
  records: Map<string, AgentRecord>
  writing?: Promise<void>
  unsaved?: true
  cleared?: true
}

const INDEX = 'agent-ids'
const KEPT = 50
const FORGOTTEN = 'forgotten-ids'
const FORGOTTEN_KEPT = 200
const REPORT_KEPT = 16_000
const keyOf = (agentId: string) => `agent:${agentId}`
type Store = Pick<EngineInterface, 'store' | 'ui'>

const isRecord = (value: unknown): value is AgentRecord =>
  typeof value === 'object' && value !== null && typeof (value as AgentRecord).harness === 'string'

function unsaved(world: Records, $: Store, error: unknown): void {
  if (world.unsaved) return
  world.unsaved = true
  try {
    let why = 'unknown error'
    try {
      why = String(error)
    } catch {}
    $.ui.log(
      `via could not read or save its agent records (${why}): an agent resumed after a restart runs in the mode of the last via spawn, or its harness's own default, without its last answer.`,
    )
  } catch {}
}

export async function recordOf(world: Records, $: Store, agentId: string): Promise<AgentRecord | undefined> {
  const held = world.records.get(agentId)
  if (held !== undefined) return held
  const stored = await $.store.get(keyOf(agentId)).catch((error: unknown) => unsaved(world, $, error))
  if (!isRecord(stored)) return undefined
  const raced = world.records.get(agentId)
  if (raced !== undefined) return raced
  world.records.set(agentId, stored)
  return stored
}

export async function forgottenElsewhere(world: Records, $: Store, agentId: string): Promise<boolean> {
  let forgotten: unknown
  try {
    forgotten = await $.store.get(FORGOTTEN)
  } catch (error: unknown) {
    unsaved(world, $, error)
    return false
  }
  return Array.isArray(forgotten) && forgotten.includes(agentId)
}

function persist(world: Records, $: Store, write: () => Promise<void>): Promise<void> {
  world.writing = (world.writing ?? Promise.resolve()).then(write).catch((error: unknown) => unsaved(world, $, error))
  return world.writing
}

function stored(record: AgentRecord): AgentRecord {
  const report = record.report
  const saved =
    report === undefined || report.length <= REPORT_KEPT
      ? { ...record }
      : { ...record, report: `[earlier part cut; the whole answer is in the transcript]\n…${report.slice(-REPORT_KEPT)}` }
  delete saved.forgotten
  return saved
}

export function createRecord(world: Records, $: Store, agentId: string, record: AgentRecord): Promise<void> {
  record.sessionStored = true
  world.records.set(agentId, record)
  return persist(world, $, async () => {
    if (await forgottenElsewhere(world, $, agentId)) {
      record.forgotten = true
      return
    }
    if (!world.cleared) {
      world.cleared = true
      await $.store.delete('agents').catch(() => undefined)
    }
    const listed = await $.store.get(INDEX)
    const ids = [...(Array.isArray(listed) ? listed.filter((id): id is string => typeof id === 'string' && id !== agentId) : []), agentId]
    for (const old of ids.splice(0, Math.max(0, ids.length - KEPT))) await $.store.delete(keyOf(old)).catch(() => undefined)
    await $.store.set(keyOf(agentId), stored(record))
    await $.store.set(INDEX, ids)
  })
}

export function updateRecord(world: Records, $: Store, agentId: string, change: Partial<AgentRecord>): Promise<void> {
  const held = world.records.get(agentId)
  if (held === undefined) return Promise.resolve()
  Object.assign(held, change)
  if (held.rebuilt || held.forgotten) return Promise.resolve()
  const snapshot = stored(held)
  return persist(world, $, async () => {
    if (await forgottenElsewhere(world, $, agentId)) {
      held.forgotten = true
      return
    }
    await $.store.set(keyOf(agentId), snapshot)
  })
}

export async function freshRecord(world: Records, $: Store, agentId: string): Promise<AgentRecord | undefined> {
  await world.writing
  const stored = await $.store.get(keyOf(agentId)).catch(() => undefined)
  return isRecord(stored) ? stored : world.records.get(agentId)
}

export async function listRecords(world: Records, $: Store): Promise<[string, AgentRecord][]> {
  await world.writing
  const listed = await $.store.get(INDEX)
  const ids = Array.isArray(listed) ? listed.filter((id): id is string => typeof id === 'string') : []
  const found = await Promise.all(ids.map(async (id) => [id, await $.store.get(keyOf(id)).catch(() => undefined)] as const))
  return found.flatMap(([id, record]) => (isRecord(record) ? [[id, record] as [string, AgentRecord]] : [])).reverse()
}

export function forgetRecord(world: Records, $: Store, agentId: string): Promise<void> {
  world.records.delete(agentId)
  const done = (world.writing ?? Promise.resolve()).then(async () => {
    const listed = await $.store.get(INDEX)
    if (Array.isArray(listed))
      await $.store.set(
        INDEX,
        listed.filter((id) => id !== agentId),
      )
    try {
      const forgotten = await $.store.get(FORGOTTEN)
      const forgottenIds = [...(Array.isArray(forgotten) ? forgotten.filter((id): id is string => typeof id === 'string') : []), agentId]
      await $.store.set(FORGOTTEN, forgottenIds.slice(-FORGOTTEN_KEPT))
    } catch (error: unknown) {
      unsaved(world, $, error)
    }
    await $.store.delete(keyOf(agentId))
  })
  world.writing = done.catch(() => undefined)
  return done
}
