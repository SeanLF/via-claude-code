import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { lockedVersion } from '../../hooks/harness/core/lock.ts'

test('via reads the version the committed codex-acp lockfile installs, as npm ci installs it', () => {
  const lock = readFileSync(new URL('../codex-acp/package-lock.json', import.meta.url), 'utf8')
  const installs = (JSON.parse(lock) as { packages: Record<string, { version?: string }> }).packages[
    'node_modules/@agentclientprotocol/codex-acp'
  ]?.version
  assert.ok(installs, 'the lockfile installs no codex-acp')
  assert.equal(lockedVersion(lock, '@agentclientprotocol/codex-acp'), installs)
})
