// Verify the operator's signed manifest, including assets stored only as gzip.
// Supply the same key path as the local build. No private key leaves this process.
import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { metadata } from './release.mjs'

const dir = 'internal/web/dist'
const manifest = JSON.parse(readFileSync(join(dir, 'app-manifest.json')))
const payload = Buffer.from(manifest.payload, 'base64url')
const doc = JSON.parse(payload)
if (doc.meteor || process.env.VITE_METEOR_STABLE === '1') {
  assert.deepEqual(doc.meteor, metadata('v' + doc.version))
  assert.ok(!doc.build, 'previews are not stable')
  const pwa = JSON.parse(readFileSync(join(dir, 'manifest.webmanifest')))
  assert.equal(pwa.name, '流星日程')
  assert.equal(pwa.display, 'standalone')
  assert.equal(pwa.start_url, '/')
  for (const icon of pwa.icons) assert.ok(doc.files[icon.src.slice(1)], icon.src)
}
const key = createPublicKey(readFileSync(process.env.WEB_SIGNING_KEY))
const message = Buffer.concat([Buffer.from('opentodo-web-manifest/v1\n'), payload])
assert(manifest.signatures.some(({sig}) => verify('sha256', message, {
  key, dsaEncoding: 'ieee-p1363',
}, Buffer.from(sig, 'base64url'))), 'untrusted signature')
for (const [name, file] of Object.entries(doc.files)) {
  const path = join(dir, name)
  const data = existsSync(path) ? readFileSync(path) : gunzipSync(readFileSync(path + '.gz'))
  assert.equal(createHash('sha256').update(data).digest('hex'), file.sha256, name)
}
console.log(doc.version, 'operator signature and hashes verified:', Object.keys(doc.files).length)
if (process.argv[2]) {
  const url = new URL('/app-manifest.json', process.argv[2])
  assert.equal(url.protocol, 'https:')
  const res = await fetch(url, {redirect:'error'})
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), manifest)
  console.log('live manifest matches local build')
}
