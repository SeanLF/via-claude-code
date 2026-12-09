import * as acp from '@agentclientprotocol/sdk/unstable'
import type { Driver } from './relay.mts'
import { translator } from './v1.mts'

const CAPABILITIES: acp.ClientCapabilities = {
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
  session: { compaction: {}, notices: {} },
  subagents: {},
  elicitation: { form: {}, url: {} },
  _meta: { terminal_output_delta: true },
}
const JSON_RPC_INTERNAL_ERROR = -32603

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: over the limit when it was set; #97
export const connectV1: Driver = async (shell) => {
  const { out, fail, end, reason, cwd, prompt, forget } = shell
  let busy = false
  let sentPrompt = false
  let spokeIdle = false
  const toV2 = translator()
  const failedPrompt = (sessionId: string, error: unknown): never => {
    const message = reason(error)
    const { code } = (error ?? {}) as { code?: unknown }
    for (const notification of toV2.promptFailed(sessionId, { code: typeof code === 'number' ? code : JSON_RPC_INTERNAL_ERROR, message }))
      out(notification)
    return end(message)
  }
  const printEnded = (sessionId: string, response: acp.PromptResponse) => {
    for (const notification of toV2.promptEnded(sessionId, response.stopReason, response.usage)) out(notification)
  }

  const last = await acp
    .client({ name: 'via' })
    .onRequest(acp.methods.client.session.requestPermission, (ctx) => shell.ask(ctx.params.toolCall, ctx.params.options))
    .onRequest(
      acp.methods.client.elicitation.create,
      (ctx) => shell.elicit(ctx.params, ctx.signal) as Promise<acp.CreateElicitationResponse> | acp.CreateElicitationResponse,
    )
    .onNotification(acp.methods.client.session.update, (ctx) => {
      const heard = ctx.params.update
      if (heard.sessionUpdate === 'tool_call' || heard.sessionUpdate === 'tool_call_update') shell.rememberToolCall(heard)
      if (!busy && heard.sessionUpdate === 'agent_message_chunk') spokeIdle = true
      for (const notification of toV2.update(ctx.params))
        out(sentPrompt ? { ...notification, update: shell.savedUpdate(notification.update) } : notification)
    })
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: over the limit when it was set; #97
    // biome-ignore lint/complexity/noExcessiveLinesPerFunction: over the limit when it was set; #97
    .connectWith(acp.ndJsonStream(shell.output, shell.input), async (ctx) => {
      const init = await ctx.request(acp.methods.agent.initialize, {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientCapabilities: CAPABILITIES,
      })
      if (forget) {
        const offered = init.agentCapabilities?.sessionCapabilities
        const how = offered?.archive ? 'archived' : offered?.delete ? 'deleted' : undefined
        if (how === undefined) return fail('the agent offers no way to delete or archive a session')
        const gone = await ctx
          .request(how === 'archived' ? acp.methods.agent.session.archive : acp.methods.agent.session.delete, { sessionId: forget })
          .then(
            () => false,
            (error: unknown) => {
              if ((error as { code?: unknown })?.code === -32002) return true
              return fail(`could not ${how === 'archived' ? 'archive' : 'delete'} the session: ${reason(error)}`)
            },
          )
        out({ relay: 'forgotten', sessionId: forget, how: gone ? 'gone' : how })
        return shell.stop(0)
      }
      const resume = process.env.RELAY_SESSION
      const opened = resume
        ? await ctx.request(acp.methods.agent.session.load, { sessionId: resume, cwd, mcpServers: [] }).catch((error: unknown) => {
            const message = reason(error)
            const data = JSON.stringify((error as { data?: unknown })?.data ?? '')
            const lost = (error as { code?: unknown })?.code === -32002 || /not found/i.test(`${message} ${data}`)
            if (!lost) return fail(`could not resume the session: ${message}`)
            out({ relay: 'session_lost', message })
            return process.exit(1)
          })
        : await ctx.request(acp.methods.agent.session.new, { cwd, mcpServers: [] })
      const sessionId = resume ?? (opened as acp.NewSessionResponse).sessionId
      toV2.sessionOpened(sessionId, opened)
      shell.onCancel(async () => {
        await ctx.notify(acp.methods.agent.session.cancel, { sessionId })
        await new Promise((resolve) => setTimeout(resolve, 500))
      })
      const reopens =
        init.agentCapabilities?.sessionCapabilities?.close != null && init.agentCapabilities?.sessionCapabilities?.resume != null
      let close = async () => {}
      if (init.agentCapabilities?.sessionCapabilities?.close)
        close = async () => {
          await ctx.request(acp.methods.agent.session.close, { sessionId }).catch(() => {})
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
      const reserved = (o: acp.SessionConfigOption) => !TUNING.includes(String(o.category)) || o.id === 'mode' || o.id === 'model'
      let options: Record<string, unknown> = {}
      try {
        options = JSON.parse(process.env.RELAY_OPTIONS || '{}') as Record<string, unknown>
      } catch {
        fail('RELAY_OPTIONS is not a JSON object')
      }
      // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: over the limit when it was set; #97
      const configure = async (session: { configOptions?: acp.SessionConfigOption[] | null }, first: boolean) => {
        if (modeId)
          await ctx
            .request(acp.methods.agent.session.setMode, { sessionId, modeId })
            .catch((error: unknown) => fail(`the agent refused mode ${modeId}: ${reason(error)}`))
        let configOptions = session.configOptions ?? []
        const model = process.env.RELAY_MODEL
        if (model) {
          const set = await ctx
            .request(acp.methods.agent.session.setConfigOption, { sessionId, configId: 'model', value: model })
            .catch((error: unknown) => fail(`the agent refused model ${model}: ${reason(error)}`))
          configOptions = set.configOptions ?? configOptions
        }
        const running = configOptions.find((o) => o.id === 'model')
        const forModel =
          running && 'currentValue' in running && typeof running.currentValue === 'string' ? ` for ${running.currentValue}` : ''
        // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: over the limit when it was set; #97
        const setOption = async (configId: string, value: unknown) => {
          if (typeof value !== 'string') fail(`${configId} must be a string`)
          const option = configOptions.find((o) => o.id === configId)
          if (option === undefined) fail(`the agent offers no ${configId} option${forModel}`)
          if (option?.type === 'select') {
            const values = option.options.flatMap((o) => ('options' in o ? o.options : [o])).map((o) => o.value)
            if (!values.includes(value as string))
              fail(`the agent offers ${configId} ${values.join(', ')}${forModel}, not ${String(value)}`)
          }
          const set = await ctx
            .request(acp.methods.agent.session.setConfigOption, { sessionId, configId, value: value as string })
            .catch((error: unknown) => fail(`the agent refused ${configId} ${String(value)}: ${reason(error)}`))
          configOptions = set.configOptions ?? configOptions
        }
        const settable = () => configOptions.filter((o) => !reserved(o)).map((o) => o.id)
        for (const [configId, value] of Object.entries(options)) {
          const option = configOptions.find((o) => o.id === configId)
          if (option && reserved(option))
            fail(
              `${configId} is not an option a config line sets: only ones that tune the model, ${settable().length > 0 ? `such as ${settable().join(', ')}` : 'and the agent offers none'}. config: ${configId}= drops it.`,
            )
          if (option === undefined) {
            const title = `the agent offers no ${configId} option${forModel}, so this run goes without it; it offers ${settable().join(', ') || 'none'}. config: ${configId}= drops it.`
            if (first) out({ sessionId, update: { sessionUpdate: 'notice', severity: 'warning', title } })
            continue
          }
          await setOption(configId, value)
        }
        for (const [configId, value] of Object.entries(extra)) await setOption(configId, value)
        if (modeId && Object.keys(options).length > 0)
          await ctx
            .request(acp.methods.agent.session.setMode, { sessionId, modeId })
            .catch((error: unknown) => fail(`the agent refused mode ${modeId}: ${reason(error)}`))
        return configOptions
      }
      const configOptions = await configure(opened as { configOptions?: acp.SessionConfigOption[] | null }, true)
      out({ relay: 'session', sessionId, cwd })
      const title = process.env.RELAY_TITLE?.trim()
      if (!resume && title && (init.agentCapabilities?.sessionCapabilities as { title?: unknown } | undefined)?.title)
        await ctx.request(acp.methods.agent.session.setTitle, { sessionId, title }).catch(() => {})
      const current = configOptions.find((o) => o.id === 'model')
      if (current && 'currentValue' in current && typeof current.currentValue === 'string')
        out({ relay: 'model', name: current.currentValue })

      const queue = [prompt]
      let interrupt: string | undefined
      let last: acp.PromptResponse | undefined
      const steering = new Set<Promise<void>>()
      const images = init.agentCapabilities?.promptCapabilities?.image === true
      const prompted = (text: string): acp.PromptRequest => ({
        sessionId,
        prompt: [{ type: 'text', text }, ...(images ? shell.attached(text) : [])],
      })
      const refused = (text: string, error: unknown) => {
        process.stderr.write(`acp relay: steer refused, queued: ${reason(error)}\n`)
        queue.push(text)
      }
      let extensionSteers: Promise<void> = Promise.resolve()
      const steerByExtension = (text: string) =>
        // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: over the limit when it was set; #97
        (extensionSteers = extensionSteers.then(async () => {
          if (!busy || interrupt !== undefined) return void queue.push(text)
          const r = await ctx
            .request<{ outcome?: string }>('_session/steering', prompted(text))
            .catch((error: unknown) => refused(text, error))
          if (r === undefined) return
          if (r.outcome === 'injected') return void out({ relay: 'steered' })
          if (r.outcome === 'startedNewTurn') await ctx.notify(acp.methods.agent.session.cancel, { sessionId }).catch(() => {})
          queue.push(text)
        }))
      const steerByPrompt = async (text: string) => {
        const r = await ctx.request(acp.methods.agent.session.prompt, prompted(text)).catch((error: unknown) => refused(text, error))
        if (r === undefined || r.stopReason === 'cancelled') return
        out({ relay: 'steered' })
        if (spokeIdle) {
          last = r
          printEnded(sessionId, r)
        }
      }
      const steer = (text: string) => {
        const done: Promise<void> = (process.env.RELAY_STEER === 'steering' ? steerByExtension(text) : steerByPrompt(text)).finally(() =>
          steering.delete(done),
        )
        steering.add(done)
      }
      shell.listen({
        steer: (text) => {
          if (busy && interrupt === undefined && process.env.RELAY_STEER) steer(text)
          else queue.push(text)
        },
        interrupt: (text) => {
          interrupt = interrupt === undefined ? text : `${interrupt}\n\n${text}`
          void ctx.notify(acp.methods.agent.session.cancel, { sessionId })
        },
      })

      while (queue.length > 0 || steering.size > 0) {
        if (queue.length === 0) {
          await Promise.all(steering)
          continue
        }
        const text = queue.shift() as string
        out({ relay: 'steered' })
        for (const notification of toV2.promptStarted(sessionId)) out(notification)
        busy = true
        sentPrompt = true
        spokeIdle = false
        const r = await ctx
          .request(acp.methods.agent.session.prompt, prompted(text))
          .catch((error: unknown) => failedPrompt(sessionId, error))
        busy = false
        last = r
        printEnded(sessionId, r)
        if (interrupt !== undefined) {
          out({ relay: 'interrupted' })
          if (reopens) {
            await ctx
              .request(acp.methods.agent.session.close, { sessionId })
              .catch((error: unknown) => fail(`could not stop the interrupted step: ${reason(error)}`))
            const reopened = await ctx
              .request(acp.methods.agent.session.resume, { sessionId, cwd, mcpServers: [] })
              .catch((error: unknown) => fail(`could not reopen the session after an interrupt: ${reason(error)}`))
            toV2.sessionOpened(sessionId, reopened)
            await configure(reopened as { configOptions?: acp.SessionConfigOption[] | null }, false)
          }
          queue.unshift(interrupt)
          interrupt = undefined
        }
      }
      await Promise.race([close(), new Promise((resolve) => setTimeout(resolve, 2000))])
      close = async () => {}
      return last
    })
  return { stopReason: last?.stopReason ?? null }
}
