import type { EngineInterface } from 'claude-code'
import type { Adapter } from '../harness/adapter'
import { relayReady } from '../harness/install'
import type { World } from '../world'
import { type AgentRecord, forgetRecord, freshRecord, listRecords } from './record'

type Engine = Pick<EngineInterface, 'store' | 'ui' | 'process' | 'env' | 'fs' | 'plugin' | 'clock'>

export const AGENTS_TOOL = 'agents'

export const AGENTS_SPEC = {
  name: AGENTS_TOOL,
  description: [
    "via's recent agents (Codex, OpenCode, agy, pi and muse runs from Agent calls with a via: type), newest first.",
    "- list: each agent: harness, title, whether it is running (here or in another Claude Code session), and the shell command that opens its session in the harness's own UI (or why it cannot be opened now).",
    '- open (agent): that command alone. Run it in a terminal pane for the person to watch or take over; via opens nothing.',
    "- forget (agent): deletes the agent's harness session and via's record of it, once the person says yes in a dialog. The agent can no longer be resumed.",
  ].join('\n'),
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'open', 'forget'] },
      agent: { type: 'string', description: 'The agent id from list (open and forget).' },
    },
    required: ['action'],
    additionalProperties: false,
  },
}

const quote = (word: string) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`)

const sessionOf = (adapter: Adapter, agentId: string, record: AgentRecord) =>
  record.session || (record.sessionStored ? undefined : adapter.sessionOf?.(agentId))

async function running($: Engine, world: World, agentId: string, record: AgentRecord): Promise<boolean> {
  if (world.jobs.has(agentId)) return true
  return record.runningUntil !== undefined && (await $.clock.now()) < record.runningUntil
}

type Opening = { command: string; note?: string } | { why: string }

type Services = Map<string, Promise<boolean>>

type Reopen = NonNullable<Adapter['reopen']>
type Service = NonNullable<Reopen['service']>
type OpeningArgs = { w: World; agentId: string; record: AgentRecord; services?: Services }

async function checkService($: Engine, service: Service): Promise<boolean> {
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
  const status = await $.process.run([...service.argv], { ...(home ? { cwd: home } : {}), timeoutMs: 15_000 }).catch(() => undefined)
  return status !== undefined && status.exitCode === 0 && service.running(status.stdout)
}

async function serviceUp($: Engine, services: Services, name: string, service: Service): Promise<boolean> {
  if (!services.has(name)) services.set(name, checkService($, service))
  return (await services.get(name)) ?? false
}

function commandOf(record: AgentRecord, reopen: Reopen, session: string): Opening {
  const argv = reopen.argv(session).map(quote).join(' ')
  return {
    command: record.cwd ? `cd ${quote(record.cwd)} && ${argv}` : argv,
    ...(reopen.note || !record.cwd
      ? {
          note: [reopen.note, record.cwd ? '' : 'Run it in the folder the agent worked in: via did not record it.']
            .filter(Boolean)
            .join(' '),
        }
      : {}),
  }
}

async function opening($: Engine, args: OpeningArgs): Promise<Opening> {
  const { w, agentId, record } = args
  const services = args.services ?? new Map<string, Promise<boolean>>()
  const adapter = w.adapters.get(record.harness)
  if (adapter === undefined) return { why: `via no longer drives ${record.harness}.` }
  if (record.nested) return { why: `a subagent of a ${adapter.name} run: open its parent instead.` }
  const session = sessionOf(adapter, agentId, record)
  if (!session) return { why: `it has no ${adapter.name} session yet.` }
  const reopen = adapter.reopen
  if (reopen === undefined) return { why: `${adapter.name} has no way to open a session in its own UI.` }
  if (!reopen.midRun && (await running($, w, agentId, record)))
    return { why: `it is running: open it once its run ends, as a second ${adapter.name} on a session that is being written is unsafe.` }
  const service = reopen.service
  if (service && !(await serviceUp($, services, adapter.name, service))) return { why: service.why }
  return commandOf(record, reopen, session)
}

async function list($: Engine, world: World): Promise<string> {
  const agents = []
  const services: Services = new Map()
  for (const [agentId, record] of await listRecords(world, $)) {
    if (record.nested) continue
    const open = await opening($, { w: world, agentId, record, services })
    agents.push({
      agent: agentId,
      harness: record.harness,
      title: record.description ?? '',
      running: await running($, world, agentId, record),
      ...open,
    })
  }
  return agents.length === 0 ? 'via has no agents on record.' : JSON.stringify(agents, null, 1)
}

type Outcome = { result: string; isError?: true }
const failed = (result: string): Outcome => ({ result, isError: true })

type Forgetting = {
  w: World
  agentId: string
  record: AgentRecord
  adapter: Adapter
  session: string | undefined
  busy: string
}

type RelayLine = { relay?: unknown; how?: unknown; message?: unknown }
type Ran = { exitCode: number; stdout: string; stderr: string }

function questionOf(forgetting: Forgetting): string {
  const title = forgetting.record.description ? `"${forgetting.record.description}" ` : ''
  const what = forgetting.session
    ? `its ${forgetting.adapter.name} session (${forgetting.session}) and via's record of it`
    : "via's record of it (it has no harness session)"
  return `Forget the ${forgetting.adapter.name} agent ${title}(${forgetting.agentId})? This deletes ${what}, so it can't be resumed.`
}

async function askForget($: Engine, forgetting: Forgetting): Promise<Outcome | undefined> {
  const FORGET = 'Forget it'
  const answer = await $.ui.ask(questionOf(forgetting), { header: 'via', options: [FORGET, 'Keep it'] }).catch(() => undefined)
  if (answer === undefined) return failed(`Not forgotten: nobody answered the question (a -p run, or the dialog was dismissed).`)
  if (answer !== FORGET) return { result: `Not forgotten: the person chose "${answer}".` }
  const now = await freshRecord(forgetting.w, $, forgetting.agentId)
  if (now === undefined) return { result: `${forgetting.agentId} was already forgotten.` }
  if (await running($, forgetting.w, forgetting.agentId, now)) return failed(forgetting.busy)
  if (sessionOf(forgetting.adapter, forgetting.agentId, now) !== forgetting.session)
    return failed(`Not forgotten: ${forgetting.agentId}'s session changed while you were asked. Ask again.`)
  return undefined
}

function relayLines(stdout: string): RelayLine[] {
  return stdout
    .split('\n')
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as RelayLine]
      } catch {
        return []
      }
    })
    .filter((line) => typeof line.relay === 'string')
}

function failureWhy(said: readonly RelayLine[], ran: Ran): unknown {
  return said.find((line) => line.relay === 'error')?.message ?? (ran.stderr.trim().split('\n').pop() || `exit ${ran.exitCode}`)
}

function howOf(done: RelayLine): string {
  return done.how === 'archived' ? 'archived' : done.how === 'gone' ? 'already gone from' : 'deleted'
}

async function deleteSession($: Engine, forgetting: Forgetting): Promise<Outcome | string> {
  const session = forgetting.session
  const forget = forgetting.adapter.forget
  if (!session || forget === undefined) return 'deleted'
  const ready = forgetting.adapter.relay
    ? await relayReady(forgetting.w, $, forgetting.adapter, forgetting.w.latest.has(forgetting.adapter.name))
    : {}
  if (typeof ready === 'string') return failed(`Not forgotten: ${ready}`)
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
  const request = forget.request({ root: $.plugin.root, session, installed: ready.installed })
  const ran = await $.process
    .run([...request.argv], { env: request.env, stdin: '', ...(home ? { cwd: home } : {}), timeoutMs: 60_000 })
    .catch((error: unknown) => ({ exitCode: -1, stdout: '', stderr: String(error) }))
  const said = relayLines(ran.stdout)
  const done = said.find((line) => line.relay === 'forgotten')
  if (ran.exitCode !== 0 || done === undefined) {
    return failed(
      `Not forgotten: ${forgetting.adapter.name} did not delete session ${session}: ${String(failureWhy(said, ran))}. via kept its record.`,
    )
  }
  return howOf(done)
}

function harnessOf(forgetting: Forgetting, how: string): string {
  const session = forgetting.session
  if (!session) return 'it had no harness session'
  const base = `${forgetting.adapter.name} ${how === 'already gone from' ? `session ${session} was already gone` : `session ${session} ${how}`}`
  return forgetting.adapter.forget?.note ? `${base} (${forgetting.adapter.forget.note.replace('<session>', session)})` : base
}

async function finishForget($: Engine, forgetting: Forgetting, how: string): Promise<Outcome> {
  const kept = await forgetRecord(forgetting.w, $, forgetting.agentId).then(
    () => undefined,
    (error: unknown) => String(error),
  )
  const harness = harnessOf(forgetting, how)
  if (kept !== undefined)
    return failed(`Forgot ${forgetting.agentId} only in part: ${harness}, but via could not remove its record (${kept}).`)
  return { result: `Forgot ${forgetting.agentId}: ${harness}, and via's record removed.` }
}

async function forget($: Engine, world: World, agentId: string, record: AgentRecord): Promise<Outcome> {
  const adapter = world.adapters.get(record.harness)
  if (adapter === undefined) return failed(`via no longer drives ${record.harness}, so it cannot delete this agent's session.`)
  if (record.nested) return failed(`${agentId} is a subagent of a ${adapter.name} run: its session is part of its parent's.`)
  const busy = `${agentId} is running: stop it, or wait for its answer, before forgetting it.`
  if (await running($, world, agentId, record)) return failed(busy)
  const session = sessionOf(adapter, agentId, record)
  if (session && adapter.forget === undefined)
    return failed(
      `${adapter.name} offers via no way to delete its sessions, so via keeps this agent: its session stays in ${adapter.name}'s history.`,
    )
  const forgetting: Forgetting = { w: world, agentId, record, adapter, session, busy }
  const asked = await askForget($, forgetting)
  if (asked !== undefined) return asked
  const deleted = await deleteSession($, forgetting)
  if (typeof deleted !== 'string') return deleted
  return finishForget($, forgetting, deleted)
}

export async function agentsCall($: Engine, world: World, input: { action?: unknown; agent?: unknown }): Promise<Outcome> {
  if (input.action === 'list') return { result: await list($, world) }
  if (input.action !== 'open' && input.action !== 'forget') return failed('action must be list, open or forget.')
  const agentId = typeof input.agent === 'string' ? input.agent.trim() : ''
  if (!agentId) return failed(`${input.action} needs an agent: an id from list.`)
  const record = await freshRecord(world, $, agentId)
  if (record === undefined || record.rebuilt) return failed(`via has no record of agent ${agentId}: list shows the ones it has.`)
  if (input.action === 'forget') return forget($, world, agentId, record)
  const open = await opening($, { w: world, agentId, record })
  if ('why' in open) return failed(`${agentId} can't be opened now: ${open.why}`)
  return { result: open.note ? `${open.command}\n\n${open.note}` : open.command }
}
