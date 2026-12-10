import type { Records } from './agents/record'
import type { Starts } from './agents/starting'
import type { Adapter } from './harness/adapter'
import type { Installs } from './harness/install'
import type { Children } from './nested/core/children'
import type { Asking, Handed, Inbox } from './questions/steer'
import type { Steps } from './run/core/steps'

export type Turn = { prompt: string; done?: true; wake?: true }

export type World = Steps<Handed> &
  Children &
  Records &
  Starts &
  Installs &
  Asking & {
    adapters: ReadonlyMap<string, Adapter>
    defaultModel: string
    latest: ReadonlySet<string>
    timeoutMinutes: number
    turns: Map<string, Turn>
    seeds: Map<string, string>
    others: Set<string>
    inboxes: Map<string, Inbox>
  }
