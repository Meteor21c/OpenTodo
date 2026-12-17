// Meteor mounts its signed binary over a digest-pinned base image. Both
// overrides must keep the base service and its private listener intact.
import { readText, ROOT } from './common.mjs'
import { parseYaml, YAML_COMPOSE } from './yaml.mjs'

export const summary = 'pinned base, private listener, signed binary mount and separate personal / owner AI settings'

export function checkTemplates(facts, files) {
  const errors = []
  const require = (ok, msg) => { if (!ok) errors.push(msg) }
  const read = name => {
    try {
      // Compose 2.24 supports the optional registration sender as a long-form env_file.
      const service = parseYaml(files[name], { ...YAML_COMPOSE, mapsInSequences: true }).services?.opentodo
      if (service) return service
    } catch { /* report the template, never a line that might contain a secret */ }
    errors.push(name + '.yaml must define the opentodo service')
    return {}
  }
  const base = read('compose')
  const [image, digest] = String(base.image).split('@', 2)
  require(image === facts.image && /^sha256:[a-f0-9]{64}$/.test(digest), 'pin the official image by digest')
  require(base.ports?.length === 1 && base.ports[0] === '127.0.0.1:17321:' + facts.port, 'bind the reverse proxy port on loopback only')
  require(base.read_only === 'true' && base.cap_drop?.includes('ALL'), 'keep the base read-only and drop capabilities')
  require(base.volumes?.includes('./data:' + facts.dataDir), 'keep the persistent data mount')
  require(base.environment?.OPENTODO_BASE_URL === 'https://${TODO_DOMAIN:?set TODO_DOMAIN}', 'require a fixed HTTPS site')
  require(base.environment?.OPENTODO_ALLOW_SIGNUP === 'false', 'keep public signup disabled')
  require(files.nginx?.includes('access_log off;') && files.nginx.includes('proxy_pass http://127.0.0.1:17321;'), 'do not log callback query strings or expose the private port')
  for (const name of ['personal', 'custom']) {
    const svc = read(name)
    const env = svc.environment ?? {}
    const personal = name === 'personal'
    require(Object.keys(svc).every(k => ['volumes', 'environment', 'env_file'].includes(k)), name + ': override only mounts and environment')
    const sender = svc.env_file?.[0]
    require(Array.isArray(svc.env_file) && svc.env_file.length === 1 && sender?.path === './secrets/registration/sender.env' &&
      sender.required === 'false' && Object.keys(sender).length === 2, name + ': keep the registration sender file optional')
    require(svc.volumes?.includes('./secrets/registration/relay:/run/secrets/registration:ro'), name + ': mount the registration relay read-only')
    require(svc.volumes?.includes('./releases/${TODO_RELEASE:?set TODO_RELEASE}/opentodo:/opentodo:ro'), name + ': mount a read-only versioned release')
    require(env.OPENTODO_METEOR_OAUTH_ISSUER === (personal ? '${METEOR_OAUTH_ISSUER:?set METEOR_OAUTH_ISSUER}' : '${METEOR_OAUTH_ISSUER:-}'), name + ': check the issuer opt-in')
    require(!Object.hasOwn(env, 'OPENTODO_METEOR_API_KEY'), name + ': never inline an API key')
    if (personal) {
      require(Object.keys(env).length === 1 && svc.volumes?.length === 2, 'personal: do not require or mount an operator key')
    } else {
      require(env.OPENTODO_METEOR_API_KEY_FILE === '/run/secrets/meteor_api_key' && svc.volumes?.includes('./secrets/meteor_api_key:/run/secrets/meteor_api_key:ro'), 'custom: keep the operator key in a read-only file')
    }
  }
  return errors
}

export function check({ facts }, root = ROOT) {
  const read = file => readText('deploy/meteor/' + file, root)
  return checkTemplates(facts, { compose: read('compose.yaml'), custom: read('custom.yaml'), personal: read('personal.yaml'), nginx: read('nginx.conf.tmpl') })
}
