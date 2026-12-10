import type { ProcessSpawnRequest } from 'claude-code'
import type { Mode } from './core/norm'

export type Policy = 'allow' | 'deny' | 'ask'

const relayArgv = (root: string, agent: readonly string[]) => ['node', `${root}/relay/relay.mjs`, '--', ...agent]

function relayEnv(config: {
  acp?: 2
  inbox?: string
  files?: string
  steer: 'steering' | 'prompt'
  session?: string
  model?: string
  agentMode?: string
  policy: Policy
  config?: Record<string, string>
  options?: Readonly<Record<string, string>>
  levels?: Readonly<Record<string, string>>
}) {
  return {
    RELAY_POLICY: config.policy,
    ...(config.acp === 2 ? { RELAY_ACP: '2' } : {}),
    ...(config.inbox ? { RELAY_INBOX: config.inbox, RELAY_STEER: config.steer } : {}),
    ...(config.files ? { RELAY_FILES: config.files } : {}),
    ...(config.session ? { RELAY_SESSION: config.session } : {}),
    ...(config.model ? { RELAY_MODEL: config.model } : {}),
    ...(config.agentMode ? { RELAY_AGENT_MODE: config.agentMode } : {}),
    ...(config.config && Object.keys(config.config).length > 0 ? { RELAY_CONFIG: JSON.stringify(config.config) } : {}),
    ...(config.options && Object.keys(config.options).length > 0 ? { RELAY_OPTIONS: JSON.stringify(config.options) } : {}),
    ...(config.levels && Object.keys(config.levels).length > 0 ? { RELAY_LEVELS: JSON.stringify(config.levels) } : {}),
  }
}

export type AcpMode = {
  readonly agentMode?: string
  readonly policy: Policy
  readonly command?: readonly string[]
  readonly config?: Readonly<Record<string, string>>
}

export type AcpModes = { readonly readOnly: AcpMode; readonly plan?: AcpMode } & { readonly [M in Exclude<Mode, 'plan'>]: AcpMode }

export type AcpSpec = {
  readonly name: string
  readonly command: readonly string[]
  readonly env?: Readonly<Record<string, string>>
  readonly steer: 'steering' | 'prompt'
  readonly acp?: 2
  readonly modes: AcpModes
  readonly thinking?: string
}

export type AcpRun = {
  readonly root: string
  readonly prompt: string
  readonly readOnly: boolean
  readonly mode: Mode
  readonly inbox?: string
  readonly files?: string
  readonly session?: string
  readonly model?: string
  readonly thinking?: string
  readonly command?: readonly string[]
  readonly env?: Readonly<Record<string, string>>
  readonly config?: Readonly<Record<string, string>>
  readonly options?: Readonly<Record<string, string>>
}

export function acpMode(spec: AcpSpec, readOnly: boolean, mode: Mode): AcpMode {
  if (readOnly) return spec.modes.readOnly
  if (mode === 'plan') return spec.modes.plan ?? spec.modes.readOnly
  return (spec.modes as Partial<Record<string, AcpMode>>)[mode] ?? spec.modes.default
}

export function acpForget(
  spec: AcpSpec,
  config: { root: string; session: string; command?: readonly string[] },
): { argv: readonly string[]; env: Record<string, string> } {
  return { argv: relayArgv(config.root, config.command ?? spec.command), env: { RELAY_DELETE: config.session, ...(spec.env ?? {}) } }
}

export function acpStart(spec: AcpSpec, run: AcpRun): ProcessSpawnRequest {
  const { agentMode, policy, command, config: modeConfig } = acpMode(spec, run.readOnly, run.mode)
  const config = { ...(modeConfig ?? {}), ...(run.config ?? {}) }
  const levels = run.thinking && spec.thinking ? { [spec.thinking]: run.thinking } : undefined
  return {
    argv: relayArgv(run.root, run.command ?? command ?? spec.command),
    env: {
      ...relayEnv({
        acp: spec.acp,
        inbox: run.inbox,
        files: run.files,
        steer: spec.steer,
        session: run.session,
        model: run.model,
        agentMode,
        policy,
        config,
        options: run.options,
        levels,
      }),
      ...(spec.env ?? {}),
      ...(run.env ?? {}),
    },
    input: run.prompt,
  }
}
