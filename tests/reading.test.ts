import { expect, test } from 'claude-code/testing'
import { advance, oweAt, oweNow, type Reading, reading, take } from '../hooks/run/core/reading'

type Item = { log: number } | { mark: number }
type Op = { k: 'append' } | { k: 'take'; ahead: number } | { k: 'owe-now'; n: number } | { k: 'owe-at-end' } | { k: 'advance' }

function random(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function ops(seed: number): Op[] {
  const r = random(seed)
  return Array.from({ length: 40 }, (): Op => {
    const x = r()
    if (x < 0.35) return { k: 'append' }
    if (x < 0.45) return { k: 'take', ahead: Math.floor(r() * 4) }
    if (x < 0.55) return { k: 'owe-now', n: 1 + Math.floor(r() * 3) }
    if (x < 0.62) return { k: 'owe-at-end' }
    return { k: 'advance' }
  })
}

type Run = {
  readonly log: readonly Item[]
  readonly given: readonly Item[]
  readonly taken: ReadonlySet<number>
  readonly dueAt: ReadonlyMap<number, number>
  readonly queued: readonly number[]
}

function run(seed: number): Run {
  const log: Item[] = []
  let r: Reading<Item> = reading()
  let marks = 0
  const given: Item[] = []
  const taken = new Set<number>()
  const dueAt = new Map<number, number>()
  let model: number[] = []
  const queued: number[] = []
  const lastLog = () => given.reduce((n, g) => ('log' in g ? Math.max(n, g.log) : n), -1)
  const step = () => {
    const { item, reading: after } = advance(r, log)
    r = after
    if (item === undefined) return false
    if ('mark' in item) {
      const [head, ...rest] = model
      queued.push(head ?? -1)
      model = rest
    }
    given.push(item)
    return true
  }
  for (const op of ops(seed)) {
    if (op.k === 'append') log.push({ log: log.length })
    if (op.k === 'take') {
      const at = lastLog() + 1 + op.ahead
      if (at < log.length) {
        taken.add(at)
        r = take(r, at)
      }
    }
    if (op.k === 'owe-now') {
      const ids = Array.from({ length: op.n }, () => marks++)
      for (const id of ids) dueAt.set(id, lastLog() + 1)
      r = oweNow(
        r,
        ids.map((mark) => ({ mark })),
      )
      model = [...ids, ...model]
    }
    if (op.k === 'owe-at-end') {
      dueAt.set(marks, log.length)
      model = [...model, marks]
      r = oweAt(r, { mark: marks++ }, log.length)
    }
    if (op.k === 'advance') step()
  }
  while (step()) {}
  return { log, given, taken, dueAt, queued }
}

const seeds = Array.from({ length: 300 }, (_, i) => i + 1)
const logsOf = (items: readonly Item[]) => items.flatMap((g) => ('log' in g ? [g.log] : []))

test('a reading gives each log entry once, in log order, unless it was taken first', () => {
  for (const seed of seeds) {
    const { log, given, taken } = run(seed)
    const logs = logsOf(given)
    expect(logs.filter((i) => taken.has(i))).toEqual([])
    expect(logs).toEqual([...logs].sort((a, b) => a - b))
    expect([...logs, ...taken].sort((a, b) => a - b)).toEqual(log.map((_, i) => i))
  }
})

test('a reading gives owed marks in the order they were queued: marks owed now ahead of all, in their order; marks owed at a place behind', () => {
  for (const seed of seeds) {
    const { given, queued } = run(seed)
    expect(given.flatMap((g) => ('mark' in g ? [g.mark] : []))).toEqual(queued)
  }
})

test('a reading gives each owed mark once the log reaches its place: after every entry before it, before every entry at or past it', () => {
  for (const seed of seeds) {
    const { given, dueAt } = run(seed)
    const marks = given.flatMap((g) => ('mark' in g ? [g.mark] : []))
    expect([...marks].sort((a, b) => a - b)).toEqual([...dueAt.keys()].sort((a, b) => a - b))
    for (const [mark, due] of dueAt) {
      const position = given.findIndex((g) => 'mark' in g && g.mark === mark)
      expect(logsOf(given.slice(0, position)).filter((i) => i >= due)).toEqual([])
      expect(logsOf(given.slice(position)).filter((i) => i < due)).toEqual([])
    }
  }
})
