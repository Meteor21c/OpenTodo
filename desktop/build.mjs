// A build produces local, unsigned-for-distribution binaries. Signing the
// updater payload and publishing it are separate operator actions.
import { readFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { metadata, source } from '../deploy/meteor/release.mjs'

const root=fileURLToPath(new URL('.',import.meta.url))
process.chdir(root)
const release=metadata(JSON.parse(readFileSync(source)).build)
const config=JSON.parse(readFileSync('src-tauri/tauri.conf.json'))
assert.equal(config.version,release.version,'Set the desktop version to the stable product version')
const cargo=readFileSync('src-tauri/Cargo.toml','utf8')
assert.equal(cargo.match(/^version = "(.+)"$/m)?.[1],release.version,'Update the Cargo crate version and lockfile')
assert.equal(config.plugins.updater.requireSignedVersion,true)
assert.deepEqual(config.plugins.updater.endpoints,['https://meteor21c.fun/manifests/todo-desktop.json'])
const mac=process.platform==='darwin'
if(!mac && (process.platform!=='win32'|| process.arch!=='x64'))throw Error('Run on macOS or x64 Windows')
const output='src-tauri/target/'+(mac?'universal-apple-darwin/':'')+'release/bundle'
if(existsSync(output))throw Error('Move the previous bundle to a private archive first: '+output)
const args=['node_modules/@tauri-apps/cli/tauri.js','build','--ci','--bundles',mac?'app':'nsis']
if(mac)args.push('--target','universal-apple-darwin')
args.push('--','--locked')
const res=spawnSync(process.execPath,args,{stdio:'inherit',env:{...process.env,...(mac?{MACOSX_DEPLOYMENT_TARGET:'13.0'}:{})}})
if(res.error)throw res.error
process.exitCode=res.status??1
