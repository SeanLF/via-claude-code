import type { TurnStepChunk } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import { respond } from '../hooks/run/handback'

const chunk = (index: number, text: string): TurnStepChunk => ({ kind: 'text', index, text })

test("a caller's throw while chunks are still to come reaches the caller as its own error", async () => {
  const stream = respond({ turnId: 't1', index: 0 }, [chunk(0, 'a'), chunk(0, 'b')], 'done')
  await stream.next()
  const stop = new Error('caller stopped')
  await expect(stream.throw(stop)).rejects.toBe(stop)
})
