import type { StreamHook } from 'claude-code'
import { type AgentRecord, recordOf } from '../agents/record'
import { startingHarness, startSaved } from '../agents/starting'
import type { Adapter } from '../harness/adapter'
import type { World } from '../world'

type Engine = Parameters<StreamHook<'turn.step'>>[0]

export async function adapterOf(world: World, $: Engine, agentId: string): Promise<Adapter | undefined> {
  const starting = startingHarness(world, agentId)
  if (starting !== undefined) return world.adapters.get(starting)
  if (world.others.has(agentId)) return undefined
  const record = await recordOf(world, $, agentId)
  const known = record ? world.adapters.get(record.harness) : undefined
  if (known) return known
  const agent = (await $.agent.list()).find((a) => a.id === agentId)
  if (agent === undefined) return undefined
  const [plugin, name = ''] = agent.type.split(':')
  const adapter = plugin === $.plugin.name ? world.adapters.get(name) : undefined
  if (!adapter) world.others.add(agentId)
  return adapter
}

function recordFor(world: World, agentId: string, adapter: Adapter): AgentRecord {
  const held = world.records.get(agentId)
  if (held?.harness === adapter.name) return held
  const rebuilt: AgentRecord = { harness: adapter.name, handback: false, mode: 'plan', rebuilt: true }
  world.records.set(agentId, rebuilt)
  return rebuilt
}

export type Started = { readonly adapter: Adapter; readonly record: AgentRecord } | { readonly adapter: Adapter; readonly failure: string }

export async function startedAgent(world: World, $: Engine, agentId: string): Promise<Started | undefined> {
  const first = await adapterOf(world, $, agentId)
  if (first === undefined && world.others.has(agentId)) return undefined
  const saved = await startSaved(world, $, agentId, first?.name)
  const adapter = first ?? (await adapterOf(world, $, agentId))
  if (adapter === undefined) return undefined
  if (saved) return { adapter, record: recordFor(world, agentId, adapter) }
  world.seeds.delete(agentId)
  return { adapter, failure: `via could not confirm the permission record before starting ${adapter.name}. The prompt was not sent.` }
}
