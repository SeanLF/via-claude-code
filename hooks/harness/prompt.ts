import type { HelpAdapter, PromptAdapter } from './adapter'

const VALUE = {
  model: /^[A-Za-z0-9_.:/*~@+][A-Za-z0-9_.:/*~@+-]*$/,
  tools: /^[A-Za-z0-9_*+,:.-]+$/,
  thinking: /^\S+$/,
  config: /^[A-Za-z0-9_.-]+=\S*$/,
}
type PromptKey = keyof typeof VALUE
const NEUTRAL_LINE = /^(model|tools|thinking|config):[ \t]*(.*?)[ \t]*$/
const ALIAS_LINE = /^([A-Za-z]+)-([A-Za-z]+):[ \t]*(.*?)[ \t]*$/
const HELP_LINE = /^([A-Za-z]+)-help[ \t]*$/i

export type PromptSpec = {
  prompt: string
  model?: string
  tools?: string
  thinking?: string
  config?: Record<string, string>
  help?: boolean
  error?: string
}

export const isModel = (value: string) => VALUE.model.test(value)

const LISTED = 30

function helpName(line: string, adapter: PromptAdapter): boolean {
  const name = HELP_LINE.exec(line)?.[1]?.toLowerCase()
  return name === 'via' || name === adapter.name.toLowerCase()
}

function isHeader(line: string, adapter: PromptAdapter): boolean {
  if (helpName(line, adapter)) return true
  if (NEUTRAL_LINE.test(line)) return true
  return ALIAS_LINE.exec(line)?.[1] === adapter.name
}

const unknownKey = (adapter: PromptAdapter) =>
  `unknown key; known keys are model, tools, thinking and config (or ${adapter.name}-model, ${adapter.name}-tools, ${adapter.name}-thinking and ${adapter.name}-config).`

type Held = { readonly key: string; readonly value: string; readonly label: string }

function configWhy(held: Held, adapter: PromptAdapter): string | undefined {
  return adapter.options ? undefined : `${held.label} is not supported: ${adapter.name} takes no config options.`
}

function thinkingWhy(held: Held, adapter: PromptAdapter): string | undefined {
  if (adapter.thinking.length === 0) return `${held.label} is not supported: ${adapter.name} takes no thinking level.`
  if (adapter.thinking !== 'offered' && !adapter.thinking.includes(held.value))
    return `${held.label} must be one of ${adapter.thinking.join(', ')}; got ${JSON.stringify(held.value)}.`
  return undefined
}

function toolsWhy(held: Held, adapter: PromptAdapter): string | undefined {
  if (adapter.readOnly === 'none') return `${adapter.name} cannot enforce read-only tools, so a tools line is refused.`
  if (adapter.tools && !adapter.tools.includes(held.value))
    return `${held.label} must be one of ${adapter.tools.join(', ')}; got ${JSON.stringify(held.value)}.`
  return undefined
}

const WHY: Partial<Record<PromptKey, (held: Held, adapter: PromptAdapter) => string | undefined>> = {
  config: configWhy,
  thinking: thinkingWhy,
  tools: toolsWhy,
}

function heldOf(line: string, adapter: PromptAdapter): Held {
  const neutral = NEUTRAL_LINE.exec(line)
  const alias = ALIAS_LINE.exec(line)
  const key = (neutral?.[1] ?? alias?.[2] ?? '').toLowerCase()
  return { key, value: neutral?.[2] ?? alias?.[3] ?? '', label: neutral ? key : `${adapter.name}-${key}` }
}

function whyRefused(held: Held, adapter: PromptAdapter): string | undefined {
  if (!Object.hasOwn(VALUE, held.key)) return unknownKey(adapter)
  if (!VALUE[held.key as PromptKey].test(held.value))
    return held.key === 'config'
      ? 'expected <option>=<value>, such as fast-mode=on, or <option>= to drop it.'
      : 'expected one whitespace-free value.'
  return WHY[held.key as PromptKey]?.(held, adapter)
}

type Asked = Omit<PromptSpec, 'prompt' | 'error' | 'help'>

function keep(asked: Asked, held: Held): void {
  if (held.key === 'config') {
    const at = held.value.indexOf('=')
    asked.config = { ...asked.config, [held.value.slice(0, at)]: held.value.slice(at + 1) }
  } else if (held.key === 'thinking') asked.thinking ??= held.value
  else if (held.key === 'tools') asked.tools ??= held.value
  else asked.model ??= held.value
}

function headerEnd(lines: readonly string[], adapter: PromptAdapter): number {
  let end = 0
  while (end < lines.length && isHeader(lines[end] ?? '', adapter)) end += 1
  return end
}

export function promptOf(text: string, adapter: PromptAdapter): PromptSpec {
  const lines = text.trimStart().split('\n')
  const end = headerEnd(lines, adapter)
  if (end === 0) return { prompt: text }

  const asked: Asked = {}
  let help = false
  for (const line of lines.slice(0, end)) {
    if (helpName(line, adapter)) {
      help = true
      continue
    }
    const held = heldOf(line, adapter)
    const why = whyRefused(held, adapter)
    if (why) return { prompt: text, error: `Invalid ${adapter.name} prompt line ${JSON.stringify(line)}: ${why}` }
    keep(asked, held)
  }
  const prompt = lines.slice(end).join('\n').trim()
  return help ? { prompt, help } : { prompt, ...asked }
}

function modelLines(adapter: HelpAdapter, models: readonly string[]): string[] {
  const name = adapter.name
  const shown = models.slice(0, LISTED)
  const more = models.length > shown.length ? ` and ${models.length - shown.length} more` : ''
  const offered = shown.length > 0 ? ` ${name} offers ${shown.join(', ')}${more}.` : ''
  return [
    `${name} prompt lines: put them at the top of the prompt, one per line, before the task. Each holds for this agent's later messages until a new line replaces it.`,
    `model: <pattern>    passed to ${adapter.bin} as its model.${offered}${adapter.models ? ` ${adapter.models}` : ''}`,
  ]
}

function toolsLine(adapter: HelpAdapter): string {
  const name = adapter.name
  if (adapter.readOnly === 'none') return `tools:              refused: ${name} cannot enforce read-only tools.`
  if (adapter.tools) return `tools: read|write   read: ${name} runs read-only and cannot edit files. write, or no tools line: it can.`
  return `tools: <list>       passed to ${name} as its tool list: a list of only read, grep, find, ls is read-only; any other, such as -bash,read, can edit and loads the project's .pi extensions.`
}

function thinkingLine(adapter: HelpAdapter): string {
  const name = adapter.name
  if (adapter.thinking === 'offered')
    return `thinking: <level>   passed to ${name} as its thinking level; a level the model does not offer is refused, naming those it does.`
  if (adapter.thinking.length > 0) return `thinking: <level>   passed to ${name} as its thinking level: ${adapter.thinking.join(', ')}.`
  return `thinking:           refused: ${name} takes no thinking level.`
}

function configLines(adapter: HelpAdapter): string[] {
  return adapter.options
    ? [
        `config: <id>=<v>    one of ${adapter.name}'s own options that tune its model, such as fast-mode=on; one per line. Any other, such as a mode, is refused; one the model does not offer is skipped with a warning naming those it does; <id>= drops a held one; a read-only run takes none.`,
      ]
    : []
}

function steerLines(adapter: HelpAdapter): string[] {
  const name = adapter.name
  return [
    adapter.defaultModel
      ? `Model precedence: a model line, then the plugin's defaultModel setting, then ${name}'s own default.`
      : `Model precedence: a model line, then ${name}'s own default.`,
    adapter.steer
      ? 'A message to a running agent reaches it at its next step; a message to an idle agent is a follow-up.'
      : 'Messages to an agent are follow-ups: this harness takes no mid-run steering.',
    ...(adapter.steer ? ['A message starting interrupt: stops the current step and runs at once.'] : []),
  ]
}

export function helpOf(adapter: HelpAdapter, models: readonly string[]): string {
  const lines = [
    ...modelLines(adapter, models),
    toolsLine(adapter),
    thinkingLine(adapter),
    ...configLines(adapter),
    ...steerLines(adapter),
    `A genuine answer ends with — answered by ${adapter.name}, <model>. Example:`,
  ]
  if (models[0]) lines.push(`model: ${models[0]}`)
  if (adapter.thinking === 'offered' || adapter.thinking.includes('high')) lines.push('thinking: high')
  lines.push('Review the error handling in src/api.')
  return lines.join('\n')
}

export function descriptionOf(adapter: HelpAdapter, models: readonly string[]): string {
  const top = models[0] ? [`\`model: ${models[0]}\``] : []
  if (adapter.readOnly !== 'none') top.push('`tools: read`')
  if (adapter.thinking.length > 0) top.push('`thinking: high`')
  const steer = adapter.steer ? ' SendMessage steers it mid-run; one starting `interrupt:` stops its current step first.' : ''
  return `${adapter.about} Top lines: ${top.join(' ')}. A prompt of just \`via-help\` lists every option.${steer}`
}

export function nearestModels(asked: string, models: readonly string[], count = 3): string[] {
  const parts = (id: string) =>
    new Set(
      id
        .toLowerCase()
        .split(/[/\-_.:~@+\s]+/)
        .filter(Boolean),
    )
  const provider = (id: string) => (id.includes('/') ? id.slice(0, id.indexOf('/')).toLowerCase() : '')
  const want = parts(asked)
  return models
    .filter((id) => id !== asked)
    .map((id) => {
      const have = parts(id)
      const shared = [...have].filter((p) => want.has(p))
      const named = shared.filter((p) => p !== provider(id)).length
      let prefix = 0
      while (prefix < id.length && id[prefix]?.toLowerCase() === asked[prefix]?.toLowerCase()) prefix += 1
      return { id, named, prefix, score: shared.length / new Set([...want, ...have]).size }
    })
    .filter((m) => m.named > 0)
    .sort((a, b) => b.score - a.score || b.prefix - a.prefix)
    .slice(0, count)
    .map((m) => m.id)
}
