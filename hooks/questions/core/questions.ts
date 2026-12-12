import type { Question } from '../../harness/core/norm'
import { isRecord } from '../../shared/json'

export const LET_CLAUDE = 'Let Claude answer'
export const DECLINE = 'Decline'
const MAX_QUESTIONS = 4
const MAX_OPTIONS = 4
const HEADER = 12

type Choice = { value: unknown; label: string }
export type Asked = {
  name: string
  kind: 'choice' | 'multi' | 'text' | 'number'
  title: string
  header: string
  choices: Choice[]
  required: boolean
  integer?: true
  min?: number
  max?: number
  sink?: string
}
export type Plan = { asked: Asked[]; offer: boolean }
export type Shown = { question: string; header: string; multiSelect: boolean; options: { label: string; description: string }[] }

function choicesOf(field: Record<string, unknown>): Choice[] | undefined {
  if (Array.isArray(field.enum)) {
    const names = Array.isArray(field.enumNames) ? field.enumNames : []
    return field.enum.map((value, i) => ({ value, label: typeof names[i] === 'string' ? names[i] : String(value) }))
  }
  const listed = Array.isArray(field.oneOf) ? field.oneOf : Array.isArray(field.anyOf) ? field.anyOf : undefined
  if (listed?.every((o) => isRecord(o) && 'const' in o))
    return listed.map((o) => ({ value: o.const, label: typeof o.title === 'string' && o.title ? o.title : String(o.const) }))
  if (field.type === 'boolean')
    return [
      { value: true, label: 'Yes' },
      { value: false, label: 'No' },
    ]
  return undefined
}

const kindOf = (field: Record<string, unknown>): Pick<Asked, 'kind' | 'choices'> | undefined => {
  if (field.type === 'array') {
    const choices = isRecord(field.items) ? choicesOf(field.items) : undefined
    return choices ? { kind: 'multi', choices } : undefined
  }
  const choices = choicesOf(field)
  if (choices) return { kind: 'choice', choices }
  if (field.type === 'string') return { kind: 'text', choices: [] }
  if (field.type === 'number' || field.type === 'integer') return { kind: 'number', choices: [] }
  return undefined
}

const rangeOf = (a: Pick<Asked, 'integer' | 'min' | 'max'>) =>
  `${a.integer ? 'a whole number' : 'a number'}${a.min !== undefined ? ` from ${a.min}` : ''}${a.max !== undefined ? ` to ${a.max}` : ''}`

export function optionsOf(asked: Asked, offer: boolean): string[] {
  const labels = [...asked.choices.map((c) => c.label), ...(offer ? [LET_CLAUDE] : [])]
  return labels.length < 2 ? [...labels, DECLINE] : labels
}

type Field = Omit<Asked, 'title' | 'header'> & { field: Record<string, unknown> }

const rangeFrom = (field: Record<string, unknown>) => ({
  ...(field.type === 'integer' ? { integer: true as const } : {}),
  ...(typeof field.minimum === 'number' ? { min: field.minimum } : {}),
  ...(typeof field.maximum === 'number' ? { max: field.maximum } : {}),
})

function fieldsOf(schema: Record<string, unknown>): Field[] | undefined {
  const properties = isRecord(schema.properties) ? schema.properties : {}
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((n) => typeof n === 'string') : [])
  const fields: Field[] = []
  for (const [name, field] of Object.entries(properties)) {
    if (!isRecord(field)) return undefined
    const kind = kindOf(field)
    if (kind === undefined) return undefined
    fields.push({ name, field, required: required.has(name), ...kind, ...rangeFrom(field) })
  }
  return fields
}

function linkSinks(fields: Field[]): Set<string> {
  const choices = fields.filter((f) => f.kind === 'choice' || f.kind === 'multi')
  const sinks = new Set<string>()
  for (const field of fields) {
    if (field.kind !== 'text') continue
    const owner = choices.find((c) => field.name.startsWith(`${c.name}_`) && c.sink === undefined)
    if (owner === undefined) continue
    owner.sink = field.name
    sinks.add(field.name)
  }
  return sinks
}

const stringOf = (value: unknown) => (typeof value === 'string' ? value : '')

const ranged = (f: Pick<Asked, 'kind' | 'integer' | 'min' | 'max'>, text: string) =>
  f.kind === 'number' && (f.min !== undefined || f.max !== undefined) ? `${text} (${rangeOf(f)})` : text

function textOf(it: Pick<Asked, 'name' | 'kind' | 'integer' | 'min' | 'max'>, field: Record<string, unknown>, at: number, message: string) {
  const title = stringOf(field.title)
  const description = stringOf(field.description)
  const named = title || description || (at === 0 && message ? message : it.name)
  const text = ranged(it, [named, title && description && description !== title ? description : ''].filter(Boolean).join('\n'))
  return at === 0 && message && message !== named ? `${message}\n\n${text}` : text
}

const headerOf = (harness: string, index: number, count: number) => {
  const header = count === 1 ? harness : `${harness} ${index + 1}/${count}`
  return header.length > HEADER ? header.slice(0, HEADER) : header
}

function titled(asked: Field[], harness: string, message: string): Asked[] {
  const titles = new Set<string>()
  return asked.map(({ field, ...rest }, index) => {
    let text = textOf(rest, field, index, message)
    while (titles.has(text)) text = `${text} (${index + 1})`
    titles.add(text)
    return { ...rest, title: text, header: headerOf(harness, index, asked.length) }
  })
}

function shownFits(asked: Asked, offer: boolean): boolean {
  const labels = optionsOf(asked, offer)
  if (labels.length < 2 || labels.length > MAX_OPTIONS || new Set(labels).size !== labels.length || labels.some((l) => !l.trim()))
    return false
  return !asked.choices.some((c) => c.label === LET_CLAUDE || c.label === DECLINE)
}

export function planOf(question: Question, harness: string, offer: boolean): Plan | undefined {
  if (question.mode !== 'form') return undefined
  const fields = fieldsOf(question.requestedSchema)
  if (fields === undefined) return undefined
  const sinks = linkSinks(fields)
  const asked = fields.filter((f) => !sinks.has(f.name))
  if (asked.length === 0 || asked.length > MAX_QUESTIONS) return undefined
  const plan = titled(asked, harness, question.message)
  return plan.every((a) => shownFits(a, offer)) ? { asked: plan, offer } : undefined
}

const LET_CLAUDE_SAYS = 'Hand this question to the main agent, which answers it for you'
const DECLINE_SAYS = 'Answer none of these questions'

export function shownOf(plan: Plan, note = ''): Shown[] {
  return plan.asked.map((a, i) => ({
    question: i === 0 && note ? `${note}\n\n${a.title}` : a.title,
    header: a.header,
    multiSelect: a.kind === 'multi',
    options: optionsOf(a, plan.offer).map((label) => ({
      label,
      description: label === LET_CLAUDE ? LET_CLAUDE_SAYS : label === DECLINE ? DECLINE_SAYS : '',
    })),
  }))
}

type Value = { value?: unknown; text?: string } | { error: string }
const lower = (l: string) => l.toLowerCase()
const namedOf = (a: Asked) => `one of ${a.choices.map((c) => `"${c.label}"`).join(', ')}`
const sinkOr = (a: Asked, rest: string, error: string): Value => (rest === '' ? {} : a.sink !== undefined ? { text: rest } : { error })

function numberValue(asked: Asked, text: string): Value {
  const number = Number(text)
  if (
    text === '' ||
    !Number.isFinite(number) ||
    (asked.integer && !Number.isInteger(number)) ||
    (asked.min !== undefined && number < asked.min) ||
    (asked.max !== undefined && number > asked.max)
  )
    return { error: `"${asked.title}" needs ${rangeOf(asked)}, not "${text}".` }
  return { value: number }
}

function multiValue(asked: Asked, text: string): Value {
  const parts = text
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
  const picked = asked.choices.filter((c) => parts.some((p) => lower(p) === lower(c.label)))
  const rest = parts.filter((p) => !asked.choices.some((c) => lower(p) === lower(c.label))).join(', ')
  const left = sinkOr(asked, rest, `"${asked.title}" takes ${namedOf(asked)}, comma-separated.`)
  if ('error' in left) return left
  return { ...(picked.length > 0 ? { value: picked.map((c) => c.value) } : {}), ...left }
}

function choiceValue(asked: Asked, text: string): Value {
  const exact = asked.choices.find((c) => lower(c.label) === lower(text))
  if (exact) return { value: exact.value }
  const leading = [...asked.choices]
    .sort((x, y) => y.label.length - x.label.length)
    .find((c) => lower(text).startsWith(lower(c.label)) && !/\w/.test(text[c.label.length] ?? ''))
  if (leading) {
    const rest = text.slice(leading.label.length).replace(/^[\s,.:;—-]+/, '')
    return { value: leading.value, ...(asked.sink !== undefined && rest ? { text: rest } : {}) }
  }
  return sinkOr(asked, text, `"${asked.title}" takes ${namedOf(asked)}.`)
}

function fieldValue(asked: Asked, said: string): Value {
  const text = said.trim()
  if (asked.kind === 'text') return { value: text }
  if (asked.kind === 'number') return numberValue(asked, text)
  return asked.kind === 'multi' ? multiValue(asked, text) : choiceValue(asked, text)
}

export type Read = { content: Record<string, unknown>; handed: Asked[]; declined?: true; errors: string[] }

function put(content: Record<string, unknown>, asked: Asked, value: { value?: unknown; text?: string }) {
  if (value.value !== undefined) content[asked.name] = value.value
  if (value.text !== undefined && asked.sink !== undefined) content[asked.sink] = value.text
}

function take(read: Read, asked: Asked, text: string) {
  const value = fieldValue(asked, text)
  if ('error' in value) read.errors.push(value.error)
  else put(read.content, asked, value)
}

function readOne(read: Read, asked: Asked, text: string) {
  if (text === LET_CLAUDE || (asked.kind === 'multi' && text.split(',').some((p) => p.trim() === LET_CLAUDE))) read.handed.push(asked)
  else if (text === DECLINE) read.declined = true
  else if (text.trim() === '') {
    if (asked.required) read.errors.push(`"${asked.title}" needs an answer.`)
  } else take(read, asked, text)
}

const saidText = (said: unknown) => (typeof said === 'string' ? said : Array.isArray(said) ? said.join(', ') : '')

export function readAnswers(plan: Plan, answers: Readonly<Record<string, unknown>>, shown: Shown[]): Read {
  const read: Read = { content: {}, handed: [], errors: [] }
  for (const [index, asked] of plan.asked.entries()) readOne(read, asked, saidText(answers[shown[index]?.question ?? asked.title]))
  return read
}

export function readReply(handed: Asked[], message: string): Read {
  const read: Read = { content: {}, handed: [], errors: [] }
  if (message.trim().toLowerCase() === DECLINE.toLowerCase()) return { ...read, declined: true }
  const said = new Map<number, string>()
  if (handed.length === 1) said.set(0, message)
  else {
    let at: number | undefined
    for (const line of message.split(/\r?\n/)) {
      const numbered = /^\s*(\d+)[.):]\s*(.*)$/.exec(line)
      if (numbered) {
        at = Number(numbered[1]) - 1
        said.set(at, numbered[2] ?? '')
      } else if (at !== undefined && line.trim()) said.set(at, `${said.get(at)}\n${line}`)
    }
  }
  handed.forEach((asked, index) => {
    const text = said.get(index)?.trim() ?? ''
    if (text === '') {
      if (asked.required || handed.length > 1) read.errors.push(`No answer to question ${index + 1}, "${asked.title}".`)
      return
    }
    take(read, asked, text)
  })
  return read
}

function howOf(asked: Asked): string {
  if (asked.kind === 'text') return 'Your own text.'
  if (asked.kind === 'number') return `${rangeOf(asked).replace(/^a/, 'A')}.`
  return `${asked.kind === 'multi' ? 'One or more of, comma-separated' : 'One of'}: ${asked.choices.map((c) => `"${c.label}"`).join(', ')}${asked.sink !== undefined ? ', or your own text' : ''}.`
}

function handedLines(asked: Asked, index: number, one: boolean): string[] {
  const how = howOf(asked)
  return [one ? asked.title : `${index + 1}. ${asked.title.replace(/\n/g, '\n   ')}`, one ? how : `   ${how}`, '']
}

export function handoffText(handoff: { harness: string; to: string; why: string; handed: Asked[]; tag: string }): string {
  const one = handoff.handed.length === 1
  const lines = [
    `The ${handoff.harness} agent "${handoff.to}" needs an answer to its harness's question${one ? '' : 's'}: ${handoff.why}.`,
    '',
    ...handoff.handed.flatMap((a, i) => handedLines(a, i, one)),
    one
      ? `Answer with SendMessage to "${handoff.to}", starting with "${handoff.tag}: ", then your answer alone.`
      : `Answer with SendMessage to "${handoff.to}", starting with "${handoff.tag}: ", then one line per question: "1. <answer>".`,
    `"${handoff.tag}: ${DECLINE}" declines. The harness waits for your answer.`,
  ]
  return lines.join('\n')
}

const LONG_TITLE = 40
const WRAP = 72
const MESSAGE_LINES = 3

function wrapped(text: string, indent: string): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > WRAP - indent.length) {
      lines.push(line)
      line = word
    } else line = line ? `${line} ${word}` : word
  }
  if (line) lines.push(line)
  return lines
}

export function wholeQuestions(originalQuestion: Question): Question {
  if (originalQuestion.mode !== 'form') return originalQuestion
  const { message, requestedSchema: schema } = originalQuestion
  const properties = isRecord(schema.properties) ? schema.properties : {}
  const long = Object.entries(properties).flatMap(([name, field]) =>
    isRecord(field) && typeof field.title === 'string' && field.title.length > LONG_TITLE ? [[name, field.title] as const] : [],
  )
  if (long.length === 0) return originalQuestion
  const moved: (typeof long)[number][] = []
  let lines = 0
  for (const question of long) {
    const more = wrapped(question[1], '   ').length
    if (moved.length > 0 && lines + more > MESSAGE_LINES) break
    moved.push(question)
    lines += more
  }
  const one = moved.length === 1
  const label = new Map(moved.map(([name], i) => [name, one ? 'Answer' : `Answer ${i + 1}`]))
  const asked = moved.map(([, title], i) => (one ? wrapped(title, '').join('\n') : `${i + 1}. ${wrapped(title, '   ').join('\n   ')}`))
  return {
    ...originalQuestion,
    message: `${asked.join('\n')}\n\n${message}`,
    requestedSchema: {
      ...schema,
      properties: Object.fromEntries(
        Object.entries(properties).map(([name, field]) => [
          name,
          label.has(name) ? { ...(field as object), title: label.get(name) } : field,
        ]),
      ),
    },
  }
}
