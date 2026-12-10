import type { EngineInterface, Timer } from 'claude-code'
import type { Records } from './record'

export type Starting = {
  readonly harness: string
  agentId: string | undefined
  readonly skipped: Set<string>
  readonly saved: Promise<string | undefined>
}

export type Starts = { starting: Set<Starting> }

export type Start = { readonly entry: Starting; readonly publish: (agentId?: string) => void }

const START_WAIT_MS = 2_000

export function beginStart(world: Starts, harness: string, agentId: string | undefined): Start {
  let publish!: (agentId?: string) => void
  const saved = new Promise<string | undefined>((resolve) => {
    publish = resolve
  })
  const entry: Starting = { harness, agentId, skipped: new Set(), saved }
  world.starting.add(entry)
  return { entry, publish }
}

export function endStart(world: Starts, start: Start): void {
  world.starting.delete(start.entry)
  start.publish()
}

export function startingHarness(world: Starts, agentId: string): string | undefined {
  return [...world.starting].find((entry) => entry.agentId === agentId)?.harness
}

export function turnEnded(world: Starts, agentId: string): void {
  for (const entry of world.starting) if (entry.agentId === undefined || entry.agentId === agentId) entry.skipped.add(agentId)
}

type Pending = { readonly entries: readonly Starting[]; readonly identified: boolean }

function pendingFor(world: Starts & Records, agentId: string, harness: string | undefined): Pending {
  const candidates = [...world.starting].filter((entry) => harness === undefined || entry.harness === harness)
  const identified = candidates.filter((entry) => entry.agentId === agentId)
  if (identified.length > 0 || world.records.has(agentId)) return { entries: identified, identified: true }
  return { entries: candidates.filter((entry) => entry.agentId === undefined), identified: false }
}

function settled(pending: Pending, agentId: string): Promise<boolean> {
  const all = Promise.all(pending.entries.map((entry) => entry.saved))
  if (pending.identified) return all.then((ids) => ids.every((id) => id === agentId))
  return new Promise((resolve) => {
    for (const entry of pending.entries) void entry.saved.then((id) => id === agentId && resolve(true))
    void all.then(() => resolve(true))
  })
}

async function bounded($: Pick<EngineInterface, 'clock'>, ready: Promise<boolean>): Promise<boolean> {
  let timer: Timer | undefined
  try {
    return await Promise.race([
      ready,
      new Promise<boolean>((resolve) => {
        timer = $.clock.after(START_WAIT_MS, () => resolve(false))
      }),
    ])
  } finally {
    timer?.cancel()
  }
}

export async function startSaved(
  world: Starts & Records,
  $: Pick<EngineInterface, 'clock'>,
  agentId: string,
  harness: string | undefined,
): Promise<boolean> {
  const pending = pendingFor(world, agentId, harness)
  if (pending.entries.length === 0) return true
  const saved = await bounded($, settled(pending, agentId))
  if (!saved) for (const entry of pending.entries) entry.skipped.add(agentId)
  return saved
}
