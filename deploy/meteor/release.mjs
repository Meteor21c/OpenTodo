// One reviewed, non-secret file feeds both the signed payload and public channels.
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'

export const source = new URL('../../web/src/app/meteor/release.json', import.meta.url)
export function metadata(build, input = JSON.parse(readFileSync(source, 'utf8'))) {
  assert.deepEqual(Object.keys(input).sort(), ['build','channel','date','notes','product','version'])
  assert.equal(input.product, 'meteor-todo')
  assert.equal(input.channel, 'stable')
  assert.match(input.build, /^v\d+\.\d+\.\d+-meteor\.[1-9]\d*$/)
  assert.equal(input.build, build, 'stable build must match release.json')
  assert.match(input.version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
  assert.match(input.date, /^\d{4}-\d\d-\d\d$/)
  assert.equal(new Date(input.date).toISOString().slice(0,10), input.date)
  assert.ok(Array.isArray(input.notes) && input.notes.length > 0 && input.notes.length <= 6)
  for (const note of input.notes) {
    assert.ok(typeof note === 'string' && note === note.trim() && note && note.length <= 128)
    assert.doesNotMatch(note, /[\x00-\x1f<>]/u)
  }
  return input
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = metadata(process.argv[2])
  console.log('Meteor stable', data.version, data.build, data.date)
}
