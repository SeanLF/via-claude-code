// biome-ignore-all lint/style/noExcessiveLinesPerFile: over the limit when it was set; #97
import { readFileSync } from 'node:fs'
import * as acp from '@agentclientprotocol/sdk/experimental/v2/unstable'
import type { AskedCall, Driver } from './relay.mts'

const JSON_RPC_INTERNAL_ERROR = -32603
const REQUEST_CANCELLED = -32800
const V1_MISMATCH = 'this harness answered ACP v1, but via expected v2'

const pluginVersion = () => {
  try {
    const { version } = JSON.parse(readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url), 'utf8')) as { version?: unknown }
    return typeof version === 'string' ? version : 'unknown'
  } catch {
    return 'unknown'
  }
}

const codeOf = (error: unknown) => (error as { code?: unknown } | null | undefined)?.code

const asked = (request: acp.RequestPermissionRequest): AskedCall => {
  const subject = request.subject
  if (subject && acp.RequestPermissionSubject.isToolCall(subject))
    return { ...subject.toolCall, title: subject.toolCall.title ?? null, fallbackTitle: request.title }
  if (subject && acp.RequestPermissionSubject.isCommand(subject))
    return { title: request.title, kind: 'execute', rawInput: { command: subject.command } }
  return { title: request.title }
}

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: over the limit when it was set; #97
export const connectV2: Driver = async (shell) => {
  const { out, fail, end, reason, cwd, prompt, forget } = shell
  let sessionId: string | undefined
  let sentPrompt = false
  let working = false
  let latest: acp.IdleStateUpdate | undefined
  const inserted = new Set<string>()
  let insertedBeforeLatest = new Set<string>()
  let check = () => {}
  const cancellable = { terminal: new Set<string>(), toolCall: new Set<string>() }
  const inFlight = new Set<{ cancelled: boolean }>()
  const cancelling = () => {
    for (const sent of inFlight) sent.cancelled = true
  }

  const raw = acp.ndJsonStream(shell.output, shell.input)
  let spokeV1: boolean | undefined
  const stream: acp.Stream = {
    writable: raw.writable,
    readable: raw.readable.pipeThrough(
      new TransformStream<acp.AnyMessage, acp.AnyMessage>({
        transform(message, controller) {
          if (spokeV1 === undefined && 'result' in message) {
            const { result } = message as { result?: { protocolVersion?: unknown; info?: unknown } | null }
            const version = result?.protocolVersion
            spokeV1 = (typeof version === 'number' && version < acp.PROTOCOL_VERSION) || result?.info === undefined
          }
          controller.enqueue(message)
        },
      }),
    ),
  }

  const ended = await acp
    .client({ name: 'via' })
    .onRequest(acp.methods.client.session.requestPermission, (ctx) => shell.ask(asked(ctx.params), ctx.params.options))
    .onRequest(
      acp.methods.client.elicitation.create,
      (ctx) => shell.elicit(ctx.params, ctx.signal) as Promise<acp.CreateElicitationResponse> | acp.CreateElicitationResponse,
    )
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: over the limit when it was set; #97
    .onNotification(acp.methods.client.session.update, (ctx) => {
      const notification = ctx.params
      out(sentPrompt ? { ...notification, update: shell.savedUpdate(notification.update) } : notification)
      const update = notification.update
      if (notification.sessionId !== sessionId) return
      if ((acp.SessionUpdate.isUserMessage(update) || acp.SessionUpdate.isUserMessageChunk(update)) && !inserted.has(update.messageId)) {
        inserted.add(update.messageId)
        latest = undefined
      }
      if (acp.SessionUpdate.isTerminalUpdate(update) && update.capabilities !== undefined) {
        if (update.capabilities?.cancel) cancellable.terminal.add(update.terminalId)
        else cancellable.terminal.delete(update.terminalId)
      }
      if (acp.SessionUpdate.isToolCallUpdate(update)) {
        shell.rememberToolCall(update)
        if (update.capabilities?.cancel) cancellable.toolCall.add(update.toolCallId)
        else if (update.capabilities !== undefined) cancellable.toolCall.delete(update.toolCallId)
      }
      if (!acp.SessionUpdate.isStateUpdate(update)) return
      if (acp.StateUpdate.isRunning(update) || acp.StateUpdate.isRequiresAction(update)) {
        working = true
        latest = undefined
      } else if (acp.StateUpdate.isIdle(update) && working) {
        working = false
        latest = update
        insertedBeforeLatest = new Set(inserted)
        check()
      }
    })
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: over the limit when it was set; #97
    // biome-ignore lint/complexity/noExcessiveLinesPerFunction: over the limit when it was set; #97
    .connectWith(stream, async (ctx) => {
      const init = await ctx
        .request(acp.methods.agent.initialize, {
          protocolVersion: acp.PROTOCOL_VERSION,
          info: { name: 'via', version: pluginVersion() },
          capabilities: { elicitation: { form: {}, url: {} } },
        })
        .catch((error: unknown) => {
          if (spokeV1) return fail(V1_MISMATCH)
          throw error
        })
      const offered = init.capabilities?.session
      if (forget) {
        const how = offered?.archive ? 'archived' : offered?.delete ? 'deleted' : undefined
        if (how === undefined) return fail('the agent offers no way to delete or archive a session')
        const gone = await ctx
          .request(how === 'archived' ? acp.methods.agent.session.archive : acp.methods.agent.session.delete, { sessionId: forget })
          .then(
            () => false,
            (error: unknown) => {
              if (codeOf(error) === -32002) return true
              return fail(`could not ${how === 'archived' ? 'archive' : 'delete'} the session: ${reason(error)}`)
            },
          )
        out({ relay: 'forgotten', sessionId: forget, how: gone ? 'gone' : how })
        return shell.stop(0)
      }
      const resume = process.env.RELAY_SESSION
      sessionId = resume
      const opened = resume
        ? await ctx.request(acp.methods.agent.session.resume, { sessionId: resume, cwd, mcpServers: [] }).catch((error: unknown) => {
            const message = reason(error)
            const data = JSON.stringify((error as { data?: unknown })?.data ?? '')
            const lost = codeOf(error) === -32002 || /not found/i.test(`${message} ${data}`)
            if (!lost) return fail(`could not resume the session: ${message}`)
            out({ relay: 'session_lost', message })
            return process.exit(1)
          })
        : await ctx.request(acp.methods.agent.session.new, { cwd, mcpServers: [] })
      const id = resume ?? (opened as acp.NewSessionResponse).sessionId
      sessionId = id
      shell.onCancel(async () => {
        cancelling()
        await ctx.notify(acp.methods.agent.session.cancel, { sessionId: id })
        await new Promise((resolve) => setTimeout(resolve, 500))
      })
      let close = async () => {}
      if (offered)
        close = async () => {
          await ctx.request(acp.methods.agent.session.close, { sessionId: id }).catch(() => {})
        }
      shell.onClose(() => close())

      const modeId = process.env.RELAY_AGENT_MODE
      let extra: Record<string, unknown> = {}
      try {
        extra = JSON.parse(process.env.RELAY_CONFIG || '{}') as Record<string, unknown>
      } catch {
        fail('RELAY_CONFIG is not a JSON object')
      }
      const TUNING = ['model_config', 'speed']
      const reserved = (o: acp.SessionConfigOption) =>
        !TUNING.includes(String(o.category)) || o.configId === 'mode' || o.configId === 'model'
      let options: Record<string, unknown> = {}
      try {
        options = JSON.parse(process.env.RELAY_OPTIONS || '{}') as Record<string, unknown>
      } catch {
        fail('RELAY_OPTIONS is not a JSON object')
      }
      let configOptions = (opened as { configOptions?: acp.SessionConfigOption[] }).configOptions ?? []
      const setMode = async (mode: string) => {
        const option = configOptions.find((o) => o.category === 'mode')
        if (option === undefined) return fail(`the agent refused mode ${mode}: it offers no mode option`)
        const set = await ctx
          .request(acp.methods.agent.session.setConfigOption, { sessionId: id, configId: option.configId, type: 'id', value: mode })
          .catch((error: unknown) => fail(`the agent refused mode ${mode}: ${reason(error)}`))
        configOptions = set.configOptions ?? configOptions
      }
      if (modeId) await setMode(modeId)
      const model = process.env.RELAY_MODEL
      if (model) {
        const set = await ctx
          .request(acp.methods.agent.session.setConfigOption, { sessionId: id, configId: 'model', type: 'id', value: model })
          .catch((error: unknown) => fail(`the agent refused model ${model}: ${reason(error)}`))
        configOptions = set.configOptions ?? configOptions
      }
      const running = configOptions.find((o) => o.configId === 'model')
      const forModel =
        running && 'currentValue' in running && typeof running.currentValue === 'string' ? ` for ${running.currentValue}` : ''
      // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: over the limit when it was set; #97
      const setOption = async (configId: string, value: unknown) => {
        if (typeof value !== 'string') fail(`${configId} must be a string`)
        const option = configOptions.find((o) => o.configId === configId)
        if (option === undefined) return fail(`the agent offers no ${configId} option${forModel}`)
        if (acp.SessionConfigOption.isSelect(option)) {
          const values = option.options.flatMap((o) => ('options' in o ? o.options : [o])).map((o) => o.value)
          if (!values.includes(value as string)) fail(`the agent offers ${configId} ${values.join(', ')}${forModel}, not ${String(value)}`)
        }
        const boolean = acp.SessionConfigOption.isBoolean(option)
        if (boolean && value !== 'true' && value !== 'false')
          fail(`the agent offers ${configId} true, false${forModel}, not ${String(value)}`)
        const set = await ctx
          .request(
            acp.methods.agent.session.setConfigOption,
            boolean
              ? { sessionId: id, configId, type: 'boolean', value: value === 'true' }
              : { sessionId: id, configId, type: 'id', value: value as string },
          )
          .catch((error: unknown) => fail(`the agent refused ${configId} ${String(value)}: ${reason(error)}`))
        configOptions = set.configOptions ?? configOptions
      }
      const settable = () => configOptions.filter((o) => !reserved(o)).map((o) => o.configId)
      for (const [configId, value] of Object.entries(options)) {
        const option = configOptions.find((o) => o.configId === configId)
        if (option && reserved(option))
          fail(
            `${configId} is not an option a config line sets: only ones that tune the model, ${settable().length > 0 ? `such as ${settable().join(', ')}` : 'and the agent offers none'}. config: ${configId}= drops it.`,
          )
        if (option === undefined) {
          const title = `the agent offers no ${configId} option${forModel}, so this run goes without it; it offers ${settable().join(', ') || 'none'}. config: ${configId}= drops it.`
          out({ sessionId: id, update: { sessionUpdate: 'notice', severity: 'warning', title } })
          continue
        }
        await setOption(configId, value)
      }
      for (const [configId, value] of Object.entries(extra)) await setOption(configId, value)
      if (modeId && Object.keys(options).length > 0) await setMode(modeId)

      out({ relay: 'session', sessionId: id, cwd })
      const title = process.env.RELAY_TITLE?.trim()
      if (!resume && title && offered?.title)
        await ctx.request(acp.methods.agent.session.setTitle, { sessionId: id, title }).catch(() => {})
      const current = configOptions.find((o) => o.configId === 'model')
      if (current && 'currentValue' in current && typeof current.currentValue === 'string')
        out({ relay: 'model', name: current.currentValue })

      const images = offered?.prompt?.image != null
      const queue: string[] = []
      let interrupt: string | undefined
      let finishing = false
      let settling = false
      let finish: (idle: acp.IdleStateUpdate) => void = () => {}
      const finished = new Promise<acp.IdleStateUpdate>((resolve) => {
        finish = resolve
      })
      const failedPrompt = (error: unknown): never => {
        const message = reason(error)
        const code = codeOf(error)
        out({
          sessionId: id,
          update: {
            sessionUpdate: 'state_update',
            state: 'idle',
            stopReason: 'error',
            error: { code: typeof code === 'number' ? code : JSON_RPC_INTERNAL_ERROR, message },
          },
        })
        return end(message)
      }
      const send = (text: string) => {
        out({ relay: 'steered' })
        sentPrompt = true
        latest = undefined
        const sent = { cancelled: false }
        inFlight.add(sent)
        ctx
          .request(acp.methods.agent.session.prompt, {
            sessionId: id,
            prompt: [{ type: 'text', text }, ...(images ? shell.attached(text) : [])],
          })
          .then(
            ({ messageId }) => {
              inFlight.delete(sent)
              if (!insertedBeforeLatest.has(messageId)) latest = undefined
              check()
            },
            (error: unknown) => {
              inFlight.delete(sent)
              if (!sent.cancelled || codeOf(error) !== REQUEST_CANCELLED) return failedPrompt(error)
              check()
            },
          )
      }
      check = () => {
        if (latest === undefined || inFlight.size > 0) return
        if (interrupt !== undefined) {
          if (settling) return
          settling = true
          const cancels = (latest.background ?? []).flatMap((work) => {
            if (acp.BackgroundWork.isTerminal(work) && cancellable.terminal.has(work.terminalId))
              return [ctx.request(acp.methods.agent.terminal.cancel, { sessionId: id, terminalId: work.terminalId })]
            if (acp.BackgroundWork.isToolCall(work) && cancellable.toolCall.has(work.toolCallId))
              return [ctx.request(acp.methods.agent.toolCall.cancel, { sessionId: id, toolCallId: work.toolCallId })]
            return []
          })
          void Promise.race([Promise.allSettled(cancels), new Promise((resolve) => setTimeout(resolve, 2000))]).then(() => {
            settling = false
            const text = interrupt
            interrupt = undefined
            if (text === undefined) return
            out({ relay: 'interrupted' })
            send(text)
          })
          return
        }
        const next = queue.shift()
        if (next !== undefined) return send(next)
        const last = latest
        check = () => {}
        finishing = true
        finish(last)
      }
      send(prompt)
      shell.listen({
        steer: (text) => {
          if (finishing) return
          if (interrupt === undefined) send(text)
          else queue.push(text)
        },
        interrupt: (text) => {
          if (finishing) return
          interrupt = interrupt === undefined ? text : `${interrupt}\n\n${text}`
          cancelling()
          void ctx.notify(acp.methods.agent.session.cancel, { sessionId: id })
        },
      })
      const last = await finished
      await Promise.race([close(), new Promise((resolve) => setTimeout(resolve, 2000))])
      close = async () => {}
      return last
    })
  const stopReason = ended?.stopReason ?? null
  return { stopReason: typeof stopReason === 'string' ? stopReason : null, failed: stopReason === 'error' }
}
