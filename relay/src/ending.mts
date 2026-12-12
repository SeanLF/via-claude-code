import { spawnSync } from 'node:child_process'
import type * as v2 from '@agentclientprotocol/sdk/experimental/v2/unstable'
import type { Closed } from './relay.mts'

export type Print = (event: v2.UpdateSessionNotification) => void

const notice = (print: Print, sessionId: string | undefined, title: string | undefined): void => {
  if (sessionId === undefined || title === undefined) return
  print({ sessionId, update: { sessionUpdate: 'notice', severity: 'warning', title } })
}

export const closeOutcome = async (sendClose: (() => Promise<unknown>) | undefined): Promise<Closed> => {
  if (sendClose === undefined) return 'unoffered'
  try {
    await sendClose()
    return 'closed'
  } catch {
    return 'failed'
  }
}

export const warnClose = (print: Print, sessionId: string | undefined, closed: Closed | undefined, timedOut: boolean): void => {
  const title =
    timedOut || closed === 'timeout'
      ? 'The harness took more than 2 s to close its session, so processes it started may still be running.'
      : closed === 'failed'
        ? "The harness didn't close its session, so processes it started may still be running."
        : undefined
  notice(print, sessionId, title)
}

const alive = (pid: number): boolean => {
  try {
    process.kill(-pid, 0)
    return true
  } catch {
    return false
  }
}

export const descendants = (pid: number): number[] => {
  const ps = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' })
  if (ps.status !== 0) return []
  const children = new Map<number, number[]>()
  for (const line of ps.stdout.split('\n')) {
    const parts = line.trim().split(/\s+/)
    const child = Number(parts[0])
    const parent = Number(parts[1])
    if (!Number.isInteger(child) || !Number.isInteger(parent)) continue
    children.set(parent, [...(children.get(parent) ?? []), child])
  }
  const found: number[] = []
  const seen = new Set([pid])
  const queue = [pid]
  for (const parent of queue) {
    for (const child of children.get(parent) ?? []) {
      if (seen.has(child)) continue
      seen.add(child)
      found.push(child)
      queue.push(child)
    }
  }
  return found
}

const surviving = (pids: readonly number[]): number[] => {
  if (pids.length === 0) return []
  const ps = spawnSync('ps', ['-o', 'pid=,stat=', '-p', pids.join(',')], { encoding: 'utf8' })
  const still: number[] = []
  for (const line of (ps.stdout ?? '').split('\n')) {
    const parts = line.trim().split(/\s+/)
    const pid = Number(parts[0])
    const stat = parts[1] ?? ''
    if (!Number.isInteger(pid) || stat === '' || stat.includes('Z') || stat.includes('E')) continue
    still.push(pid)
  }
  return still.sort((a, b) => a - b)
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export const warnSurvivor = async (
  print: Print,
  sessionId: string | undefined,
  pid: number | undefined,
  listed: readonly number[],
): Promise<void> => {
  if (pid === undefined || sessionId === undefined) return
  let pids: number[] = []
  let group = false
  for (let waited = 0; ; waited += 50) {
    pids = surviving(listed)
    group = alive(pid)
    if (!group && pids.length === 0) return
    if (waited >= 1000) break
    await wait(50)
  }
  notice(
    print,
    sessionId,
    pids.length > 0
      ? `A process the harness started was still running 1 s after the run ended (pid ${pids.join(', ')}).`
      : group
        ? `A process the harness started was still running 1 s after the run ended (process group ${pid}).`
        : undefined,
  )
}

export const flushStdout = async (): Promise<void> => {
  await new Promise((resolve) => process.stdout.write('', resolve))
}
