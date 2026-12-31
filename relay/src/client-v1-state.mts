import type * as acp from '@agentclientprotocol/sdk/unstable'
import type { Translator } from './core/v1.mts'
import type { Tuning } from './options.mts'
import { type Banners, dropBanner, rpcCode } from './session.mts'
import type { Shell } from './shell.mts'

type Turn = { busy: boolean; sentPrompt: boolean; spokeIdle: boolean }
export type Base = { readonly shell: Shell; readonly toV2: Translator; readonly turn: Turn; readonly banners: Banners }
export type Run = Base & { readonly ctx: acp.ClientContext }
export type Link = { readonly ctx: acp.ClientContext; readonly shell: Shell; readonly sessionId: string }
export type Opened = { configOptions?: acp.SessionConfigOption[] | null; modes?: acp.SessionModeState | null }
export type Tuned = { configOptions: acp.SessionConfigOption[] }
export type Chat = {
  readonly run: Run
  readonly link: Link
  readonly tuning: Tuning
  readonly images: boolean
  readonly reopens: boolean
  readonly mcpServers: acp.McpServer[]
  readonly queue: string[]
  readonly steering: Set<Promise<void>>
  interrupt: string | undefined
  last: acp.PromptResponse | undefined
  extensionSteers: Promise<void>
}

export const failedPrompt = (run: Base, sessionId: string, error: unknown): never => {
  const message = run.shell.reason(error)
  for (const notification of run.toV2.promptFailed(sessionId, { code: rpcCode(error), message })) run.shell.out(notification)
  return run.shell.end(message)
}

const FORMER_USAGE = 'via/formerUsage'

export const keepingFormerUsage = (raw: acp.Stream): acp.Stream => ({
  writable: raw.writable,
  readable: raw.readable.pipeThrough(
    new TransformStream<acp.AnyMessage, acp.AnyMessage>({
      transform(message, controller) {
        const result = 'result' in message ? (message.result as { usage?: unknown; _meta?: object | null } | null | undefined) : undefined
        const kept =
          result?.usage == null ? message : { ...message, result: { ...result, _meta: { ...result._meta, [FORMER_USAGE]: result.usage } } }
        controller.enqueue(kept as acp.AnyMessage)
      },
    }),
  ),
})

const formerUsageOf = (response: acp.PromptResponse): unknown => response._meta?.[FORMER_USAGE]

export const printEnded = (run: Base, sessionId: string, response: acp.PromptResponse): void => {
  for (const notification of run.toV2.promptEnded(sessionId, response.stopReason, formerUsageOf(response))) run.shell.out(notification)
}

export const onUpdate = (run: Base, params: acp.SessionNotification): void => {
  const { shell, turn } = run
  const heard = params.update
  if (dropBanner(run.banners, params)) return
  if (heard.sessionUpdate === 'tool_call' || heard.sessionUpdate === 'tool_call_update') shell.rememberToolCall(params.sessionId, heard)
  if (!turn.busy && heard.sessionUpdate === 'agent_message_chunk') turn.spokeIdle = true
  for (const notification of run.toV2.update(params))
    shell.out(turn.sentPrompt ? { ...notification, update: shell.savedUpdate(notification.update) } : notification)
}
