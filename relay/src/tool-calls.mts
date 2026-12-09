import type { AskedCall, SeenToolCall } from './relay.mts'

const FINISHED = new Set(['completed', 'failed', 'cancelled'])

export type ToolCallMemory = {
  readonly remember: (call: SeenToolCall) => void
  readonly known: (id?: string) => AskedCall | undefined
}

export const toolCallMemory = (): ToolCallMemory => {
  const calls = new Map<string, AskedCall>()
  const known = (id?: string): AskedCall | undefined => (id === undefined ? undefined : calls.get(id))
  const remember = (call: SeenToolCall): void => {
    if (call.status && FINISHED.has(call.status)) {
      calls.delete(call.toolCallId)
      return
    }
    const prior = calls.get(call.toolCallId)
    calls.set(call.toolCallId, {
      toolCallId: call.toolCallId,
      title: call.title || prior?.title,
      kind: call.kind || prior?.kind,
      rawInput: call.rawInput ?? prior?.rawInput,
    })
  }
  return { remember, known }
}
