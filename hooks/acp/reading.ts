export type Owed<M> = { readonly mark: M; readonly at: number }

export type Reading<M> = {
  readonly cursor: number
  readonly taken: ReadonlySet<number>
  readonly owed: readonly Owed<M>[]
}

export function reading<M>(): Reading<M> {
  return { cursor: 0, taken: new Set(), owed: [] }
}

export function take<M>(r: Reading<M>, at: number): Reading<M> {
  return { ...r, taken: new Set(r.taken).add(at) }
}

export function oweNow<M>(r: Reading<M>, marks: readonly M[]): Reading<M> {
  return { ...r, owed: [...marks.map((mark) => ({ mark, at: r.cursor })), ...r.owed] }
}

export function oweAt<M>(r: Reading<M>, mark: M, at: number): Reading<M> {
  return { ...r, owed: [...r.owed, { mark, at }] }
}

export function advance<T, M extends T>(r: Reading<M>, log: readonly T[]): { item?: T; reading: Reading<M> } {
  let cursor = r.cursor
  while (cursor < log.length && r.taken.has(cursor)) cursor += 1
  const [due, ...rest] = r.owed
  if (due !== undefined && due.at <= cursor) return { item: due.mark, reading: { ...r, cursor, owed: rest } }
  if (cursor >= log.length) return { reading: { ...r, cursor } }
  return { item: log[cursor], reading: { ...r, cursor: cursor + 1 } }
}
