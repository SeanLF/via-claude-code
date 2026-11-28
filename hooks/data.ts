import type { EngineInterface } from 'claude-code'

export function dataDir($: Pick<EngineInterface, 'process'>): Promise<string | undefined> {
  return $.process.hookEnv().then(
    (env) => env.CLAUDE_PLUGIN_DATA || undefined,
    () => undefined,
  )
}
