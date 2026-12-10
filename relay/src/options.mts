import type { Shell } from './relay.mts'

type Fail = Shell['fail']
type Choice = { readonly value: string }
type Group = { readonly options: readonly Choice[] }
export type Wanted = { readonly configId: string; readonly value: unknown; readonly forModel: string }
export type Surface = {
  readonly fail: Fail
  readonly forModel: string
  readonly find: (configId: string) => { readonly reserved: boolean; readonly values?: readonly string[] } | undefined
  readonly settable: () => string[]
  readonly warn: (title: string) => void
  readonly set: (configId: string, value: unknown) => Promise<void>
}

const TUNING = ['model_config', 'speed']

export const isReserved = (id: string, category: unknown): boolean => !TUNING.includes(String(category)) || id === 'mode' || id === 'model'

export const envObject = (name: 'RELAY_CONFIG' | 'RELAY_OPTIONS' | 'RELAY_LEVELS', fail: Fail): Record<string, unknown> => {
  try {
    return JSON.parse(process.env[name] || '{}') as Record<string, unknown>
  } catch {
    return fail(`${name} is not a JSON object`)
  }
}

export const currentModel = (option: object | undefined): string | undefined =>
  option && 'currentValue' in option && typeof option.currentValue === 'string' ? option.currentValue : undefined

export const modelSuffix = (option: object | undefined): string => {
  const name = currentModel(option)
  return name === undefined ? '' : ` for ${name}`
}

export const noOption = (configId: string, forModel: string): string => `the agent offers no ${configId} option${forModel}`

export const refusedOption = (wanted: Wanted, because: string): string =>
  `the agent refused ${wanted.configId} ${String(wanted.value)}: ${because}`

export const selectValues = (choices: readonly (Choice | Group)[]): string[] =>
  choices.flatMap((o) => ('options' in o ? o.options : [o])).map((o) => o.value)

export const checkSelect = (fail: Fail, wanted: Wanted, choices: readonly (Choice | Group)[]): void => {
  const values = selectValues(choices)
  if (!values.includes(wanted.value as string))
    fail(`the agent offers ${wanted.configId} ${values.join(', ')}${wanted.forModel}, not ${String(wanted.value)}`)
}

const reservedMessage = (configId: string, settable: string[]): string =>
  `${configId} is not an option a config line sets: only ones that tune the model, ${settable.length > 0 ? `such as ${settable.join(', ')}` : 'and the agent offers none'}. config: ${configId}= drops it.`

const tuneOne = async (surface: Surface, configId: string, value: unknown): Promise<void> => {
  const option = surface.find(configId)
  if (option?.reserved) surface.fail(reservedMessage(configId, surface.settable()))
  if (option === undefined) {
    const title = `${noOption(configId, surface.forModel)}, so this run goes without it; it offers ${surface.settable().join(', ') || 'none'}. config: ${configId}= drops it.`
    surface.warn(title)
    return
  }
  await surface.set(configId, value)
}

const levelOf = (values: readonly string[] | undefined, value: unknown): string | undefined => {
  if (values === undefined || typeof value !== 'string') return undefined
  if (values.includes(value)) return value
  return value === 'max' ? values.filter((v) => v !== 'default').at(-1) : undefined
}

const tuneLevel = async (surface: Surface, configId: string, value: unknown): Promise<void> => {
  const option = surface.find(configId)
  const level = levelOf(option?.values, value)
  if (level !== undefined) return surface.set(configId, level)
  const offered = option?.values
    ? `offers ${configId} ${option.values.join(', ')}${surface.forModel}, not ${String(value)}`
    : noOption(configId, surface.forModel).replace('the agent ', '')
  surface.warn(`the agent ${offered}, so this run takes its own default.`)
}

export type Levels = Record<string, unknown>

export const tune = async (
  surface: Surface,
  options: Record<string, unknown>,
  extra: Record<string, unknown>,
  levels: Levels = {},
): Promise<void> => {
  for (const [configId, value] of Object.entries(options)) await tuneOne(surface, configId, value)
  for (const [configId, value] of Object.entries(extra)) await surface.set(configId, value)
  for (const [configId, value] of Object.entries(levels)) await tuneLevel(surface, configId, value)
}
