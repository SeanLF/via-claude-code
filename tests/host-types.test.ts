import type { Timer as HostTimer, TurnStepChunk, TurnStepResult, TurnUsage } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { StepChunk, StepResult, StepUsage, Timer } from '../hooks/acp/step'

type Fits<From, To> = [From] extends [To] ? true : never

const fits: readonly true[] = [
  true satisfies Fits<StepChunk, TurnStepChunk>,
  true satisfies Fits<TurnStepChunk, StepChunk>,
  true satisfies Fits<StepResult, TurnStepResult>,
  true satisfies Fits<TurnStepResult, StepResult>,
  true satisfies Fits<StepUsage, TurnUsage>,
  true satisfies Fits<TurnUsage, StepUsage>,
  true satisfies Fits<HostTimer, Timer>,
]

test("the core's step types and Claude Code's fit each other, so the core needs no claude-code import", () => {
  expect(fits).toHaveLength(7)
})
