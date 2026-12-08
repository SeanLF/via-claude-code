import type {
  ToolCallContent as AcpV2Content,
  SessionUpdate as AcpV2Update,
  Usage as AcpV2Usage,
  DiffChange,
  DiffPatch,
  PlanItems,
  TerminalExitStatus,
  TerminalOutput,
} from '@agentclientprotocol/sdk/experimental/v2/unstable'
import type { SessionUpdate as AcpUpdate, ToolCallContent, Usage } from '@agentclientprotocol/sdk/unstable'
import type { JsonAgentSessionEvent } from '@earendil-works/pi-coding-agent'
import type {
  ContentRead,
  Read,
  V1Only,
  V2ContentRead,
  V2DiffChangeRead,
  V2DiffPatchRead,
  V2PlanItemsRead,
  V2Read,
  V2TerminalExitRead,
  V2TerminalOutputRead,
} from '../hooks/acp/wire'
import type { UsageRead } from '../hooks/acp/wire-relay'
import type { PiEvent } from '../hooks/wire'

type None<T> = [T] extends [never] ? true : T
type Real<T> = 0 extends 1 & T ? 'unresolved' : true

type Acp<K> = Extract<AcpUpdate, { sessionUpdate: K }>
export const acpUpdates: None<Exclude<keyof Read, AcpUpdate['sessionUpdate']>> = true
export const acpFields: None<{ [K in keyof Read]: Exclude<Read[K], keyof Acp<K>> }[keyof Read]> = true
export const acpContent: None<Exclude<keyof ContentRead, ToolCallContent['type']>> = true
export const acpContentFields: None<
  { [K in keyof ContentRead]: Exclude<ContentRead[K], keyof Extract<ToolCallContent, { type: K }>> }[keyof ContentRead]
> = true
export const acpUsage: None<Exclude<UsageRead, keyof Usage>> = true

type Keys<T> = T extends unknown ? keyof T : never
type AcpV2<K> = Extract<AcpV2Update, { sessionUpdate: K }>
type SharedRead = Omit<Read, V1Only>
type V2Kinds = SharedRead & V2Read
export const acpV2Updates: None<Exclude<keyof V2Kinds, AcpV2Update['sessionUpdate']>> = true
type V2Plain = Omit<V2Kinds, 'state_update'>
export const acpV2Fields: None<{ [K in keyof V2Plain]: Exclude<V2Plain[K], Keys<AcpV2<K>>> }[keyof V2Plain]> = true
type AcpV2State = AcpV2<'state_update'>
type AcpV2Idle = Extract<AcpV2State, { state: 'idle'; stopReason: 'end_turn' }>
type AcpV2Failed = Extract<AcpV2State, { state: 'idle'; stopReason: 'error' }>
export const acpV2State: None<Exclude<V2Read['state_update'], Keys<AcpV2Idle> | Keys<AcpV2Failed>>> = true
export const acpV2StateIdle: None<Exclude<'state' | 'stopReason' | 'usage', Keys<AcpV2Idle>>> = true
export const acpV2StateFailed: None<Exclude<'error', Keys<AcpV2Failed>>> = true
export const acpV2Content: None<Exclude<keyof V2ContentRead, AcpV2Content['type']>> = true
export const acpV2ContentFields: None<
  { [K in keyof V2ContentRead]: Exclude<V2ContentRead[K], Keys<Extract<AcpV2Content, { type: K }>>> }[keyof V2ContentRead]
> = true
type KnownChange = Extract<DiffChange, { operation: 'add' | 'delete' | 'modify' | 'move' | 'copy' }>
export const acpV2Change: None<Exclude<V2DiffChangeRead, Keys<KnownChange>>> = true
export const acpV2Patch: None<Exclude<V2DiffPatchRead, keyof DiffPatch>> = true
export const acpV2Output: None<Exclude<V2TerminalOutputRead, keyof TerminalOutput>> = true
export const acpV2Exit: None<Exclude<V2TerminalExitRead, keyof TerminalExitStatus>> = true
export const acpV2Plan: None<Exclude<V2PlanItemsRead, keyof PlanItems | 'type'>> = true
export const acpV2Usage: None<Exclude<UsageRead, keyof AcpV2Usage>> = true

type Pi<K> = Extract<JsonAgentSessionEvent, { type: K }>
type Ours<K> = Extract<PiEvent, { type: K }>
type Reply = Extract<Pi<'message_end'>['message'], { role: 'assistant' }>
type OurMessage = NonNullable<Ours<'message_end'>['message']>
type Delta = NonNullable<Pi<'message_update'>['assistantMessageEvent']>
export const resolved: Real<
  | AcpUpdate
  | ToolCallContent
  | Usage
  | AcpV2Update
  | AcpV2Content
  | AcpV2Usage
  | JsonAgentSessionEvent
  | Reply
  | Reply['usage']
  | Delta
  | NonNullable<Pi<'compaction_end'>['result']>
> = true
export const piEvents: None<Exclude<PiEvent['type'], JsonAgentSessionEvent['type']>> = true
export const piFields: None<{ [K in PiEvent['type']]: Exclude<keyof Ours<K>, keyof Pi<K>> }[PiEvent['type']]> = true
export const piShapes: None<{ [K in PiEvent['type']]: Pi<K> extends Ours<K> ? never : K }[PiEvent['type']]> = true
export const piMessage: None<Exclude<keyof OurMessage, keyof Reply>> = true
export const piUsage: None<Exclude<keyof NonNullable<OurMessage['usage']>, keyof Reply['usage']>> = true
export const piDeltaKinds: None<Exclude<'text_delta' | 'thinking_delta', Delta['type']>> = true
export const piDeltas: None<
  { [K in 'text_delta' | 'thinking_delta']: Exclude<'delta', keyof Extract<Delta, { type: K }>> }['text_delta' | 'thinking_delta']
> = true
export const piCompaction: None<
  Exclude<keyof NonNullable<Ours<'compaction_end'>['result']>, keyof NonNullable<Pi<'compaction_end'>['result']>>
> = true
