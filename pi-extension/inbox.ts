import { existsSync, readFileSync } from 'node:fs'
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'

type Polling = {
  path: string
  pi: ExtensionAPI
  abort: () => void
  offset: number
}

function completeLines(text: string, offset: number): { lines: string[]; next: number } | undefined {
  if (text.length <= offset) return undefined
  const fresh = text.slice(offset)
  const end = fresh.lastIndexOf('\n')
  if (end < 0) return undefined
  return { lines: fresh.slice(0, end).split('\n'), next: offset + end + 1 }
}

function deliverLine(line: string, polling: Polling): void {
  if (!line.trim()) return
  const value: unknown = JSON.parse(line)
  if (typeof value === 'string') void polling.pi.sendUserMessage(value, { deliverAs: 'steer' })
  else polling.abort()
}

function poll(polling: Polling): void {
  if (!existsSync(polling.path)) return
  const found = completeLines(readFileSync(polling.path, 'utf8'), polling.offset)
  if (found === undefined) return
  polling.offset = found.next
  for (const line of found.lines) deliverLine(line, polling)
}

export default function (pi: ExtensionAPI) {
  const path = process.env.PI_INBOX
  let timer: ReturnType<typeof setInterval> | undefined
  pi.on('session_start', (_event, ctx) => {
    if (!path || timer) return
    const polling: Polling = { path, pi, abort: () => ctx.abort(), offset: 0 }
    timer = setInterval(() => poll(polling), 300)
  })
  pi.on('session_shutdown', () => {
    if (timer) clearInterval(timer)
    timer = undefined
  })
}
