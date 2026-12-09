import { expect, test } from 'claude-code/testing'
import { advance, oweAt, oweNow, type Reading, reading, take } from '../hooks/acp/reading'

type Item = { log: number } | { mark: number }
type Op = { k: 'append' } | { k: 'take'; ahead: number } | { k: 'owe-now' } | { k: 'owe-at-end' } | { k: 'advance' }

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
    if (x < 0.55) return { k: 'owe-now' }
    if (x < 0.62) return { k: 'owe-at-end' }
    return { k: 'advance' }
  })
}

type Run = { log: Item[]; given: Item[]; takenWhenGiven: number[]; dueAt: Map<number, number>; taken: ReadonlySet<number> }

function run(seed: number): Run {
  const log: Item[] = []
  let r: Reading<Item> = reading()
  let marks = 0
  const given: Item[] = []
  const takenWhenGiven: number[] = []
  const dueAt = new Map<number, number>()
  const step = () => {
    const { item, reading: after } = advance(r, log)
    r = after
    if (item === undefined) return false
    if ('log' in item && r.taken.has(item.log)) takenWhenGiven.push(item.log)
    given.push(item)
    return true
  }
  for (const op of ops(seed)) {
    if (op.k === 'append') log.push({ log: log.length })
    if (op.k === 'take') {
      const at = r.cursor + op.ahead
      if (at < log.length && !given.some((g) => 'log' in g && g.log === at)) r = take(r, at)
    }
    if (op.k === 'owe-now') {
      dueAt.set(marks, r.cursor)
      r = oweNow(r, [{ mark: marks++ }])
    }
    if (op.k === 'owe-at-end') {
      dueAt.set(marks, log.length)
      r = oweAt(r, { mark: marks++ }, log.length)
    }
    if (op.k === 'advance') step()
  }
  while (step()) {}
  return { log, given, takenWhenGiven, dueAt, taken: r.taken }
}

const seeds = Array.from({ length: 300 }, (_, i) => i + 1)

test('a reading gives each log entry not taken exactly once, in log order, and never one that was taken', () => {
  for (const seed of seeds) {
    const { log, given, takenWhenGiven, taken } = run(seed)
    const logs = given.flatMap((g) => ('log' in g ? [g.log] : []))
    expect(takenWhenGiven).toEqual([])
    expect(logs).toEqual([...logs].sort((a, b) => a - b))
    expect(new Set(logs).size).toBe(logs.length)
    expect([...logs, ...taken].sort((a, b) => a - b)).toEqual(log.map((_, i) => i))
  }
})

test('a reading gives each owed mark exactly once, and not before every entry ahead of its place', () => {
  for (const seed of seeds) {
    const { given, dueAt } = run(seed)
    const marks = given.flatMap((g) => ('mark' in g ? [g.mark] : []))
    expect([...marks].sort((a, b) => a - b)).toEqual([...dueAt.keys()].sort((a, b) => a - b))
    for (const [mark, at] of dueAt) {
      const position = given.findIndex((g) => 'mark' in g && g.mark === mark)
      const before = new Set(given.slice(0, position).flatMap((g) => ('log' in g ? [g.log] : [])))
      const after = given.slice(position).flatMap((g) => ('log' in g ? [g.log] : []))
      expect(after.filter((i) => i < at && !before.has(i))).toEqual([])
    }
  }
})

test('a drained reading has given every log entry it was not told to skip', () => {
  for (const seed of seeds) {
    let r: Reading<Item> = reading()
    const log: Item[] = Array.from({ length: 6 }, (_, i) => ({ log: i }))
    const skip = seed % 6
    r = take(r, skip)
    const logs: number[] = []
    for (;;) {
      const { item, reading: after } = advance(r, log)
      r = after
      if (item === undefined) break
      if ('log' in item) logs.push(item.log)
    }
    expect(logs).toEqual([0, 1, 2, 3, 4, 5].filter((i) => i !== skip))
  }
})
