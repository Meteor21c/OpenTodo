import { useEffect, useState } from 'react'
import { ApiError, request } from '../../lib/api'
import { refreshAssistantStatus } from '../../lib/assistantStatus'
import { formatInstant } from '../../lib/dates'
import { useEncryption } from '../../lib/e2ee'
import { useOnline } from '../../lib/online'
import { shell } from '../../lib/shell'
import { Icon } from '../../ui'
import { navigate } from '../router'
import { copy, connectionPath, connectionRoute, returnMessages, type ConnectionState } from './connection'
import { desktopAttempt, desktopLogin, startURL } from './desktopAuthorization'
import ConnectionSpending from './ConnectionSpending'
import { refreshCaptureAccess } from './useCaptureAccess'
import './connection.css'

type Action = 'start' | 'check' | 'disconnect'
type Props = { compact?: boolean; manage?: () => void }

function returned() {
  const result = new URLSearchParams(location.search).get('meteor')
  return result && Object.hasOwn(returnMessages, result) ? result : ''
}

// Status is local and reads no tasks. Only a click can leave the calendar,
// check with the provider, change a connection, or revoke a grant.
export default function ConnectionCard({ compact, manage }: Props) {
  const online = useOnline()
  const enc = useEncryption()
  const desktop = globalThis.window?.meteorDesktop
  const active = desktopAttempt.use()
  const [state, setState] = useState<ConnectionState>()
  const [error, setError] = useState('')
  const [message, setMessage] = useState(() => compact ? '' : returned())
  const [busy, setBusy] = useState<Action>()
  const [confirming, setConfirming] = useState(false)
  const [retry, setRetry] = useState(0)
  const encrypted = enc.enabled || enc.recordMissing || !!enc.migration || state?.encrypted
  const hasBrowser = !!desktop?.browser && !!state?.desktopBrowser
  const ready = !!state?.enabled && online && !busy && !active
  const connected = state?.linked && !state.expired
  const revoking = state?.revocationPending
  useEffect(() => {
    if (compact || !returned()) return
    const u = new URL(location.href)
    u.searchParams.delete('meteor')
    history.replaceState(history.state, '', u.pathname + u.search + u.hash)
    refreshCaptureAccess()
    void refreshAssistantStatus()
  }, [compact])
  useEffect(() => {
    function refresh() {
      setBusy(undefined)
      setConfirming(false)
      setRetry(n => n + 1)
    }
    function show(e: PageTransitionEvent) { if (e.persisted) refresh() }
    function visible() { if (document.visibilityState === 'visible' && !busy) refresh() }
    if (desktop) window.addEventListener('focus', visible)
    window.addEventListener('pageshow', show)
    document.addEventListener('visibilitychange', visible)
    return () => {
      window.removeEventListener('focus', visible)
      window.removeEventListener('pageshow', show)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [busy, desktop])
  const authorizing = !!active && !!state
  useEffect(() => {
    if (!online || authorizing) return
    const controller = new AbortController()
    const signal = controller.signal
    void request<ConnectionState>('GET', connectionPath, undefined, false, { signal })
      .then(result => {
        if (!signal.aborted) {
          setState(result)
          setError(previous => previous === copy.loadError || (previous === copy.rejected && !result.expired) ? '' : previous)
        }
      })
      .catch(() => { if (!signal.aborted) setError(copy.loadError) })
    return () => controller.abort()
  }, [online, retry, authorizing])

  async function act(action: Action, inApp = false) {
    if (!ready || !state) return
    setBusy(action)
    setError('')
    setMessage('')
    setConfirming(false)
    let leaving = false
    try {
      if (action === 'start') {
        if (desktop) {
          if (!desktop.authorize) {
            setMessage('upgrade')
            return
          }
          const outcome = await desktopLogin(desktop, !!state.preview, hasBrowser && !inApp ? 'browser' : 'app')
          setMessage(Object.hasOwn(returnMessages, outcome) ? outcome : 'invalid')
          setRetry(n => n + 1)
          refreshCaptureAccess()
          void refreshAssistantStatus()
        } else {
          const target = await startURL(!!state.preview)
          const platform = shell()?.platform
          // The store apps recognize a server redirect as an in-app login.
          // A direct cross-origin link would leave their cookie store.
          window.location.assign(platform === 'ios' || platform === 'android'
            ? connectionPath + '/continue?state=' + new URL(target).searchParams.get('state')
            : target)
          leaving = true
        }
        return
      }
      const body = { connection: state.connection }
      const result = await request<ConnectionState>('POST', connectionPath + '/' + action, body)
      setState(result)
      refreshCaptureAccess()
      void refreshAssistantStatus()
      if (result.expired) setError(copy.rejected)
      else if (!result.revocationPending) {
        setMessage(result.linked ? 'checked' : 'removed')
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'provider_changed') {
        setMessage('changed')
        setRetry(n => n + 1)
        refreshCaptureAccess()
        void refreshAssistantStatus()
        return
      }
      setError(action === 'start' && hasBrowser && !inApp ? copy.browserError
        : action === 'start' ? copy.loginError : action === 'disconnect' ? copy.disconnectError : copy.checkError)
    } finally {
      if (!leaving) setBusy(undefined)
    }
  }

  const summary = active?.kind === 'opening' ? copy.preparing
    : active?.kind === 'app' ? copy.waitApp
    : active?.kind === 'browser' ? copy.waitBrowser
    : active?.kind === 'finishing' ? copy.finishing
    : !online ? copy.offline : !state ? error ? copy.unknown : copy.reading
    : !state.enabled ? copy.disabled : encrypted ? copy.encrypted
    : state.canRecheck && error !== copy.rejected ? copy.suspended : state.expired ? copy.expired : connected ? compact ? state.group + ' · ' + state.model : copy.connected
    : revoking ? copy.pending : hasBrowser ? copy.useBrowser : copy.start
  const showLogin = ready && !encrypted && !revoking
  const info = message === 'changed' ? copy.changed : message === 'checked' ? copy.checked : message === 'removed' ? copy.removed :
    message === 'connected' && !connected ? '' : returnMessages[message]
  const waiting = desktop && active?.kind === 'app'
  const fallback = desktop && !hasBrowser && (waiting || error === copy.loginError || ['invalid', 'unavailable', 'closed', 'upgrade'].includes(message))
  const alternative = hasBrowser && showLogin && !confirming && (!compact || !state?.linked)
  const recheck = !compact && state?.canRecheck && !revoking && !encrypted
  const checkFirst = recheck && error !== copy.rejected
  const checkButton = !active && state && (state.linked || revoking) && <button
    className={checkFirst ? 'mt-link-login' : undefined} disabled={!ready} onClick={() => void act('check')}>
    {busy === 'check' ? copy.checking : revoking ? copy.retryRevoke : state.spending ? copy.refreshSpending : copy.check}</button>
  const button = active?.kind === 'browser' ? (
    <button className="mt-link-manage" onClick={() => active.choose?.('cancel')}>{copy.cancel}</button>
  ) : active?.kind === 'opening' || active?.kind === 'finishing' ? (
    <button className="mt-link-login" disabled>{active.kind === 'opening' ? copy.openBrowser : copy.finishBrowser}</button>
  ) : waiting ? (
    <button className="mt-link-login" onClick={() => void desktop.publish({ kind: 'show-authorization' }).catch(() => setError(copy.loginError))}>{copy.showLogin}</button>
  ) : compact && (state?.linked || revoking) ? (
    <button className="mt-link-manage" onClick={manage ?? (() => navigate(connectionRoute))}>{copy.manage}<Icon name="chevron-right" size={15} /></button>
  ) : showLogin || busy === 'start' ? (
    <button className={checkFirst ? undefined : 'mt-link-login'} disabled={!!busy} onClick={() => void act('start')}>
      {busy === 'start' ? copy.opening : connected ? copy.switch : state?.expired ? copy.again : copy.login}
    </button>
  ) : null
  return <section id={compact ? undefined : 'meteor-login'} className="meteor-ui mt-link" data-meteor-connection={compact ? 'profile' : 'settings'} aria-label={copy.title}>
    <div className="mt-link-head">
      <div className="mt-link-symbol"><Icon name="sparkles" size={compact ? 21 : 24} /></div>
      <div className="mt-link-caption">
        <div><strong>{copy.title}</strong>
          {state?.preview && <span className="mt-link-demo">{copy.demo}</span>}
          {connected && !compact && !encrypted && online && <span className="mt-link-ok">{copy.linked}</span>}
        </div>
        <p>{summary}</p>
      </div>
      {compact && button}
    </div>
    {!compact && state?.enabled && <>
      {state.linked && <div className="mt-link-details">
        <div><span>{copy.group}</span><strong>{state.group}</strong></div>
        <div><span>{copy.model}</span><strong>{state.model}</strong></div>
        <div><span>{copy.expires}</span><strong>{state.expiresAt && formatInstant(Date.parse(state.expiresAt), 'date')}</strong></div>
      </div>}
      {connected && !encrypted && state.spending && <ConnectionSpending spending={state.spending} />}
      {state.preview ? <p className="mt-link-note">{copy.preview}</p> :
        !encrypted && <p className="mt-link-note">{copy.terms}</p>}
      {revoking && <p className="mt-link-note" role="status">{copy.revoking}</p>}
      {confirming ? <div className="mt-link-confirm">
        <p>{copy.consequence}</p>
        <div className="mt-link-actions">
          <button onClick={() => setConfirming(false)}>{copy.cancel}</button>
          <button className="mt-link-danger" onClick={() => void act('disconnect')}>{copy.confirm}</button>
        </div>
      </div> : <div className="mt-link-actions">
        {recheck && checkButton}
        {button}
        {!recheck && checkButton}
        {!active && state.linked && !revoking && <button className="mt-link-danger" disabled={!ready} onClick={() => setConfirming(true)}>
          {busy === 'disconnect' ? copy.disconnecting : copy.disconnect}</button>}
      </div>}
    </>}
    {active?.kind === 'browser' ? <div className="mt-link-options" role="status">
      <button disabled={!online} onClick={() => active.choose?.('browser')}>{copy.reopenBrowser}</button>
      <button disabled={!online} onClick={() => active.choose?.('app')}>{copy.switchToApp}</button>
    </div> : alternative && <div className="mt-link-options">
      <button onClick={() => void act('start', true)}>{copy.inApp}</button>
    </div>}
    {error && <p className="mt-link-notice" role="alert">{error}
      {!state && <button onClick={() => setRetry(n => n + 1)}>{copy.retry}</button>}</p>}
    {fallback && <p className="mt-link-notice" role="status">
      {message === 'upgrade' ? <>{copy.updateDesktop}
        <button onClick={() => void desktop.publish({ kind: 'preferences' }).catch(() => setError(copy.loginError))}>{copy.preferences}</button>
      </> : waiting ? copy.closeFirst : copy.browserHint}
      <a href="/settings/ai" target="_blank" rel="noopener noreferrer">{copy.browser}</a>
    </p>}
    {(!compact || desktop) && info && state && <p className="mt-link-notice" role="status">{info}
      {connected && (message === 'connected' || message === 'checked') && <button onClick={() => navigate({ view: 'today' })}>{copy.today}</button>}</p>}
  </section>
}
