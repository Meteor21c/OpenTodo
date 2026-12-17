// Tauri's bundler embeds a package-specific marker, then restores the raw
// Cargo binary. Compare every byte with the expected NSIS payload in memory.
// Only the first placeholder changes, exactly as in tauri-bundler/bundle.rs.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

export function verifyInstalled(raw, installed) {
  const offset = raw.indexOf('__TAURI_BUNDLE_TYPE_VAR_UNK')
  assert.ok(offset >= 0, 'Tauri package marker missing in build')
  const packaged = Buffer.from(raw)
  packaged.write('__TAURI_BUNDLE_TYPE_VAR_NSS', offset, 'ascii')
  assert.ok(packaged.equals(installed), 'Installed binary differs from the expected NSIS payload')
  return createHash('sha256').update(installed).digest('hex')
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [raw, installed] = process.argv.slice(2)
  console.log('Installed NSIS binary verified', verifyInstalled(readFileSync(raw), readFileSync(installed)))
}
