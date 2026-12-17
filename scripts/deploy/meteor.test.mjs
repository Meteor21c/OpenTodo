import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadFacts, readText } from './common.mjs'
import { checkTemplates } from './meteor.mjs'

const files = Object.fromEntries(['compose', 'personal', 'custom'].map(n => [n, readText('deploy/meteor/' + n + '.yaml')]))
files.nginx = readText('deploy/meteor/nginx.conf.tmpl')
const check = patch => checkTemplates(loadFacts(), { ...files, ...patch })

test('Meteor protects local callbacks and separates personal and operator credentials', () => {
  assert.deepEqual(check({}), [])
  assert.match(check({ compose: files.compose.replace('127.0.0.1', '0.0.0.0') }).join(), /loopback/)
  assert.match(check({ nginx: files.nginx.replace('access_log off;', '') }).join(), /callback/)
  assert.match(check({ personal: files.custom }).join(), /do not require/)
  assert.match(check({ custom: files.custom.replace('OPENTODO_METEOR_API_KEY_FILE', 'OPENTODO_METEOR_API_KEY') }).join(), /never inline/)
  assert.match(check({ personal: files.personal.replace('opentodo:ro', 'opentodo:rw') }).join(), /read-only versioned/)
})
