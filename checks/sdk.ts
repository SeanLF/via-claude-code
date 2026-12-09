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

export const resolved: Real<AcpUpdate | AcpContent | AcpUsage> = true
