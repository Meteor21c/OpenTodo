import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { metadata, source } from './release.mjs'
const data = JSON.parse(readFileSync(source))
test('stable metadata matches the requested build', () => {
  assert.deepEqual(metadata(data.build), data)
  assert.throws(() => metadata(data.build + '0'))
})
test('never accept a preview, markup, invalid date or arbitrary extra data', () => {
  for (const patch of [{ channel: 'preview' }, { notes: ['<button>'] }, { version: '1.0.0-rc.1' },
    { notes: [] }, { date: '2026-02-31' }, { privateConfig: 'example' }]) {
    assert.throws(() => metadata(data.build, { ...data, ...patch }))
  }
})
