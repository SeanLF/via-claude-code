import * as acp from '@agentclientprotocol/sdk/experimental/v2/unstable'
import { cancelling, type Link } from './client-v2-state.mts'
import { codeOf, pause, rpcCode } from './session.mts'

const REQUEST_CANCELLED = -32800

const failedPrompt = (link: Link, error: unknown): never => {
  const message = link.shell.reason(error)
  link.shell.out({
    sessionId: link.id,
    update: { sessionUpdate: 'state_update', state: 'idle', stopReason: 'error', error: { code: rpcCode(error), message } },
  })
  return link.shell.end(message)
}

export const send = (link: Link, text: string): void => {
  const { ctx, shell, st, id } = link
  shell.out({ relay: 'steered' })
  st.sentPrompt = true
  st.latest = undefined
  const sent = { cancelled: false }
  st.inFlight.add(sent)
  ctx
    .request(acp.methods.agent.session.prompt, {
      sessionId: id,
      prompt: [{ type: 'text', text }, ...(st.images ? shell.attached(text) : [])],
    })
    .then(
      ({ messageId }) => {
        st.inFlight.delete(sent)
        if (!st.insertedBeforeLatest.has(messageId)) st.latest = undefined
        st.check()
      },
      (error: unknown) => {
        st.inFlight.delete(sent)
        if (!sent.cancelled || codeOf(error) !== REQUEST_CANCELLED) return failedPrompt(link, error)
        st.check()
      },
    )
}

const cancelsOf = (link: Link, idle: acp.IdleStateUpdate): Promise<unknown>[] => {
  const { ctx, st, id } = link
  return (idle.background ?? []).flatMap((work) => {
    if (acp.BackgroundWork.isTerminal(work) && st.cancellable.terminal.has(work.terminalId))
      return [ctx.request(acp.methods.agent.terminal.cancel, { sessionId: id, terminalId: work.terminalId })]
    if (acp.BackgroundWork.isToolCall(work) && st.cancellable.toolCall.has(work.toolCallId))
      return [ctx.request(acp.methods.agent.toolCall.cancel, { sessionId: id, toolCallId: work.toolCallId })]
    return []
  })
}

const interruptThenSend = (link: Link, idle: acp.IdleStateUpdate): void => {
  const { st } = link
  if (st.settling) return
  st.settling = true
  const cancels = cancelsOf(link, idle)
  void Promise.race([Promise.allSettled(cancels), pause(2000)]).then(() => {
    st.settling = false
    const text = st.interrupt
    st.interrupt = undefined
    if (text === undefined) return
    link.shell.out({ relay: 'interrupted' })
    send(link, text)
  })
}

export const checkSettled = (link: Link): void => {
  const { st } = link
  if (st.latest === undefined || st.inFlight.size > 0 || st.openQuestions > 0) return
  if (st.interrupt !== undefined) {
    interruptThenSend(link, st.latest)
    return
  }
  const next = st.queue.shift()
  if (next !== undefined) {
    send(link, next)
    return
  }
  const last = st.latest
  st.check = () => {}
  st.finishing = true
  st.finish(last)
}

export const listenForInbox = (link: Link): void => {
  const { ctx, st, id } = link
  link.shell.listen({
    steer: (text) => {
      if (st.finishing) return
      if (st.interrupt === undefined) send(link, text)
      else st.queue.push(text)
    },
    interrupt: (text) => {
      if (st.finishing) return
      st.interrupt = st.interrupt === undefined ? text : `${st.interrupt}\n\n${text}`
      cancelling(st)
      void ctx.notify(acp.methods.agent.session.cancel, { sessionId: id })
    },
  })
}
