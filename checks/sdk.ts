import type {
  ToolCallContent as AcpContent,
  SessionUpdate as AcpUpdate,
  Usage as AcpUsage,
  DiffChange,
  DiffPatch,
  PlanItems,
  TerminalExitStatus,
  TerminalOutput,
} from '@agentclientprotocol/sdk/experimental/v2/unstable'
import type { JsonAgentSessionEvent } from '@earendil-works/pi-coding-agent'
import type { PiEvent } from '../hooks/harness/core/pi-wire'
import type {
  ContentRead,
  DiffChangeRead,
  DiffPatchRead,
  PlanItemsRead,
  Read,
  TerminalExitRead,
  TerminalOutputRead,
  UsageRead,
} from '../hooks/harness/core/wire'

type None<T> = [T] extends [never] ? true : T
type Real<T> = 0 extends 1 & T ? 'unresolved' : true

type Keys<T> = T extends unknown ? keyof T : never
type Acp<K> = Extract<AcpUpdate, { sessionUpdate: K }>
export const acpUpdates: None<Exclude<keyof Read, AcpUpdate['sessionUpdate']>> = true
type Plain = Omit<Read, 'state_update'>
export const acpFields: None<{ [K in keyof Plain]: Exclude<Plain[K], Keys<Acp<K>>> }[keyof Plain]> = true
type AcpState = Acp<'state_update'>
type AcpIdle = Extract<AcpState, { state: 'idle'; stopReason: 'end_turn' }>
type AcpFailed = Extract<AcpState, { state: 'idle'; stopReason: 'error' }>
export const acpState: None<Exclude<Read['state_update'], Keys<AcpIdle> | Keys<AcpFailed>>> = true
export const acpStateIdle: None<Exclude<'state' | 'stopReason' | 'usage', Keys<AcpIdle>>> = true
export const acpStateFailed: None<Exclude<'error', Keys<AcpFailed>>> = true
export const acpContent: None<Exclude<keyof ContentRead, AcpContent['type']>> = true
export const acpContentFields: None<
  { [K in keyof ContentRead]: Exclude<ContentRead[K], Keys<Extract<AcpContent, { type: K }>>> }[keyof ContentRead]
> = true
type KnownChange = Extract<DiffChange, { operation: 'add' | 'delete' | 'modify' | 'move' | 'copy' }>
export const acpChange: None<Exclude<DiffChangeRead, Keys<KnownChange>>> = true
export const acpPatch: None<Exclude<DiffPatchRead, keyof DiffPatch>> = true
export const acpOutput: None<Exclude<TerminalOutputRead, keyof TerminalOutput>> = true
export const acpExit: None<Exclude<TerminalExitRead, keyof TerminalExitStatus>> = true
export const acpPlan: None<Exclude<PlanItemsRead, keyof PlanItems | 'type'>> = true
export const acpUsage: None<Exclude<UsageRead, keyof AcpUsage>> = true

type Pi<K> = Extract<JsonAgentSessionEvent, { type: K }>
type Ours<K> = Extract<PiEvent, { type: K }>
type Reply = Extract<Pi<'message_end'>['message'], { role: 'assistant' }>
type OurMessage = NonNullable<Ours<'message_end'>['message']>
type Delta = NonNullable<Pi<'message_update'>['assistantMessageEvent']>
export const resolved: Real<
  AcpUpdate | AcpContent | AcpUsage | JsonAgentSessionEvent | Reply | Reply['usage'] | Delta | NonNullable<Pi<'compaction_end'>['result']>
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
