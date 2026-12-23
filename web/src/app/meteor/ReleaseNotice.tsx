import { useEffect, useRef, useState } from 'react'
import { shell } from '../../lib/shell'
import { ToastRegion } from '../../ui'
import { onSyncStatus, syncSnapshot } from '../../lib/sync'
import { hasDirtyMeteorWork } from './dirtyGuard'
import { available, checkRelease, current, deferred, deferRelease, installed, markSeen, releaseText as text, updateProgress, type Release, type Result } from './release'
import './release.css'

function ReloadAction() {
  const [warn, setWarn] = useState(false)
  const [reloading, setReloading] = useState(false)
  const apply = async () => {
    if (reloading) return
    const draft = document.querySelector<HTMLInputElement | HTMLTextAreaElement>('input[data-meteor-input],textarea[data-meteor-input]')
    const ready = window.meteorDesktop ? await window.meteorDesktop.publish({ kind: 'can-reload' }).catch(() => false) : true
    if (!ready || (!warn && (syncSnapshot().pending || draft?.value.trim() || hasDirtyMeteorWork()))) { setWarn(true); return }
    setReloading(true)
    requestAnimationFrame(() => window.location.reload())
  }
  return <>{warn && <p role="alert">{text.unsaved}</p>}
    {reloading && <div className="mt-release-progress" role="progressbar" aria-label={text.updatingHint}><i /></div>}
    <button type="button" disabled={reloading} onClick={() => void apply()}>
      {reloading ? text.updating : warn && !window.meteorDesktop ? text.anyway : text.now}
    </button></>
}

function Notes({ release }: { release: Release }) {
  return <ul className="mt-release-notes">{release.notes.map((line, index) => <li key={index}>{line}</li>)}</ul>
}

function desktopSettings() {
  void window.meteorDesktop?.publish({ kind: 'preferences' }).catch(() => undefined)
}

export function ReleaseCard() {
  const next = available.use()
  const progress = updateProgress.use()
  const [status, setStatus] = useState<Exclude<Result, Release> | 'checking' | null>(null)
  const [open, setOpen] = useState(false)
  const shown = next ?? current
  const checking = status === 'checking' || !!progress
  const determinate = !!progress && progress.phase === 'downloading' && progress.total > 0
  const percent = determinate ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0
  const statusLabel = next
    ? text.found(next.version) + ' · ' + text.hint
    : progress
      ? (determinate ? text.downloading(progress.done, progress.total) : progress.phase === 'verifying' ? text.verifying : text.checking)
      : status && text[status]
  async function check() {
    setStatus('checking')
    const found = await checkRelease()
    if (typeof found === 'object') {
      available.set(found)
      updateProgress.set(null)
      setOpen(true)
      setStatus(null)
    } else {
      if (found === 'refused' || found === 'current') available.set(null)
      setStatus(found)
    }
  }
  return <div className="mt-release-card" data-release={current.version}>
    <div className="mt-release-line">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {text.brand} {current.version}<span aria-hidden="true">{open ? '−' : '＋'}</span>
      </button>
      {next ? <ReloadAction /> :
        <button type="button" disabled={checking} onClick={() => void check()}>{text.check}</button>}
    </div>
    {window.meteorDesktop?.protocol === 1 && <div className="mt-release-line">
      <span>{text.desktop} {shell()?.app}</span>
      <button type="button" onClick={desktopSettings}>{text.settings}</button>
    </div>}
    {!next && checking && (determinate
      ? <div className="mt-release-progress" role="progressbar" aria-label={statusLabel || text.checking} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: percent + '%' }} /></div>
      : <div className="mt-release-progress" role="progressbar" aria-label={statusLabel || text.checking}><i /></div>)}
    {(statusLabel || next) && <p role="status">{statusLabel}</p>}
    {open && <div className="mt-release-body">
      <strong>{text.updates} · {shown.date}</strong><Notes release={shown} />
      <a href={'https://github.com/Meteor21c/OpenTodo/tree/meteor-' + shown.version} target="_blank" rel="noopener noreferrer">{text.source} ↗</a>
    </div>}
  </div>
}

// No notification permission or subscription. A check runs only on a visible
// page. The original worker already handles focus, startup and reconnect.
export default function ReleaseNotice({ ready }: { ready: boolean }) {
  const next = available.use()
  const [postponed, setPostponed] = useState('')
  const [updated, setUpdated] = useState(false)
  const [open, setOpen] = useState(false)
  const [desktop, setDesktop] = useState('')
  useEffect(() => {
    if (window.meteorDesktop?.protocol !== 1) return
    const upgrade = (e: Event) => {
      const version = (e as CustomEvent).detail
      if (typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version) && !deferred('desktop-' + version)) setDesktop(version)
    }
    window.addEventListener('meteor:upgrade', upgrade)
    void window.meteorDesktop.publish({ kind: 'update-status' }).then(detail => {
      if (detail) upgrade(new CustomEvent('meteor:upgrade', { detail }))
    }).catch(() => undefined)
    return () => window.removeEventListener('meteor:upgrade', upgrade)
  }, [])
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      if (markSeen()) setUpdated(true)
    }
    let alive = true
    let busy = false
    const read = async (force: boolean) => {
      if (busy || !alive) return
      busy = true
      try {
        const result = await (force ? checkRelease() : installed())
        if (!alive) return
        if (typeof result === 'object') available.set(result)
        else if (result === 'refused' || result === 'current') available.set(null)
      } finally { busy = false }
    }
    const check = () => {
      if (document.visibilityState !== 'visible' || navigator.onLine === false) return
      const worker = navigator.serviceWorker?.controller
      if (worker) worker.postMessage({ type: 'opentodo-app', check: true })
      void read(!worker)
      setPostponed(id => id && !deferred(id) ? '' : id)
    }
    const message = (event: MessageEvent) => {
      if (event.data?.type !== 'opentodo-app') return
      if (event.data.state === 'progress') {
        updateProgress.set(event.data.progress ?? null)
      } else if (event.data.state === 'ready' || event.data.state === 'installed' || event.data.state === 'refused') {
        updateProgress.set(null)
        if (event.data.state === 'ready') void read(false)
      }
    }
    void read(!navigator.serviceWorker?.controller && ready)
    // A deployment reconnects the existing live event stream. Ask immediately
    // on that signal, with a slower fallback for devices without live sync.
    let live = syncSnapshot().live
    let connected = live
    const unsubscribe = onSyncStatus(() => {
      const currentLive = syncSnapshot().live
      if (currentLive && !live && connected && document.visibilityState === 'visible') void read(true)
      connected ||= currentLive
      live = currentLive
    })
    const timer = window.setInterval(check, 5 * 60_000)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('online', check)
    navigator.serviceWorker?.addEventListener('message', message)
    return () => {
      alive = false
      unsubscribe()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('online', check)
      navigator.serviceWorker?.removeEventListener('message', message)
    }
  }, [ready])
  useEffect(() => {
    if (!updated || open) return
    const timer = window.setTimeout(() => setUpdated(false), 8500)
    return () => window.clearTimeout(timer)
  }, [updated, open])
  // A native update opens a trusted, bundled confirmation. The page cannot
  // select a binary or begin installation. Only one update toast is visible.
  if (desktop) {
    const postpone = () => { deferRelease('desktop-' + desktop); setDesktop(''); setUpdated(false) }
    return <ToastRegion side="top"><div data-update-banner="" className="mt-release-notice pointer-events-auto">
      <div className="mt-release-line"><strong role="status">{text.nativeFound(desktop)}</strong></div>
      <div className="mt-release-actions">
        <button type="button" onClick={postpone}>{text.later}</button>
        <button type="button" onClick={() => { setDesktop(''); desktopSettings() }}>{text.review}</button>
      </div>
    </div></ToastRegion>
  }
  if (next ? postponed === next.build || deferred(next.build) : !updated) return null
  function dismiss() {
    if (next) {
      setPostponed(next.build)
      deferRelease(next.build)
    }
    setUpdated(false)
    setOpen(false)
  }
  return <ToastRegion side="top">
    <div data-update-banner="" className="mt-release-notice pointer-events-auto">
      <div className="mt-release-line">
        <strong role="status">{next ? text.found(next.version) : text.installed(current.version)}</strong>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? text.collapse : text.updates}</button>
      </div>
      {open && <Notes release={next ?? current} />}
      {next && <p>{text.hint}</p>}
      <div className="mt-release-actions">
        <button type="button" onClick={dismiss}>{next ? text.later : text.okay}</button>
        {next && <ReloadAction />}
      </div>
    </div>
  </ToastRegion>
}
