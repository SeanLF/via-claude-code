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

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export const warnSurvivor = async (print: Print, sessionId: string | undefined, pid: number | undefined): Promise<void> => {
  if (pid === undefined || sessionId === undefined) return
  for (let waited = 0; ; waited += 50) {
    if (!alive(pid)) return
    if (waited >= 1000) break
    await wait(50)
  }
  notice(print, sessionId, `A process the harness started was still running 1 s after the run ended (process group ${pid}).`)
}

export const flushStdout = async (): Promise<void> => {
  await new Promise((resolve) => process.stdout.write('', resolve))
}
