import { test } from 'node:test'
import assert from 'node:assert/strict'
import { verifyInstalled } from '../verify-installed.mjs'

test('installation adds the NSIS marker and preserves every other byte', () => {
  const raw = Buffer.from('MZ...__TAURI_BUNDLE_TYPE_VAR_UNK...data')
  const installed = Buffer.from('MZ...__TAURI_BUNDLE_TYPE_VAR_NSS...data')
  assert.match(verifyInstalled(raw, installed), /^[0-9a-f]{64}$/)
  assert.throws(() => verifyInstalled(raw, raw))
  assert.throws(() => verifyInstalled(installed, installed))
  for (const index of [0, 10, installed.length - 1]) {
    const damaged = Buffer.from(installed)
    damaged[index] ^= 1
    assert.throws(() => verifyInstalled(raw, damaged))
  }
})
