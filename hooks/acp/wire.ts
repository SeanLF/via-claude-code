export type Read = {
  agent_message_chunk: 'content' | 'messageId'
  agent_thought_chunk: 'content' | 'messageId'
  tool_call: 'toolCallId' | 'title' | 'kind' | 'status' | 'locations' | 'content' | 'rawOutput' | '_meta'
  tool_call_update: 'toolCallId' | 'title' | 'kind' | 'status' | 'locations' | 'content' | 'rawOutput' | '_meta'
  plan: 'entries'
  compaction_summary_chunk: 'compactionId' | 'content'
  compaction_update: 'compactionId' | 'summary' | 'status' | 'error'
  usage_update: 'used'
  subagent_update: 'sessionId' | 'title' | 'description' | 'state'
  session_message: 'messageId' | 'senderSessionId' | 'recipientSessionId' | 'senderMessageId' | 'recipientMessageId' | 'content'
  session_message_chunk: 'messageId' | 'content'
  config_option_update: 'configOptions'
  notice: 'severity' | 'title' | 'description'
}

export type V1Only = 'tool_call' | 'plan'

export type V2Read = {
  agent_message: 'messageId' | 'content'
  agent_thought: 'messageId' | 'content'
  state_update: 'state' | 'stopReason' | 'usage' | 'error'
  tool_call_content_chunk: 'toolCallId' | 'content'
  terminal_update: 'terminalId' | 'output' | 'exitStatus'
  terminal_output_chunk: 'terminalId' | 'data'
  plan_update: 'plan'
}

type Updates<R> = { [K in keyof R]: { readonly sessionUpdate: K } & { readonly [F in R[K] & string]?: unknown } }[keyof R]

export type SessionUpdate = Updates<Read> | Updates<V2Read>

export type ContentRead = { content: 'content'; diff: 'path' | 'oldText' | 'newText' }
export type V2ContentRead = {
  content: 'content'
  diff: 'changes' | 'patch' | '_meta'
  terminal: 'terminalId'
}
export type V2DiffChangeRead = 'operation' | 'path'
export type V2DiffPatchRead = 'format' | 'text'
export type V2TerminalOutputRead = 'data'
export type V2TerminalExitRead = 'exitCode'
export type V2PlanItemsRead = 'type' | 'entries'
