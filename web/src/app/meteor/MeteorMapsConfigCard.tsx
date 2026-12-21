// Personal Meteor location settings card: toggle automatic location detection
// in smart capture and optionally configure an encrypted personal Amap (高德)
// Web Service API Key as a domestic POI search supplement.
import { useEffect, useState, type FormEvent } from 'react'
import { messageOf } from '../../lib/errorText'
import {
  deleteMeteorMapsKey,
  getMeteorMapsKey,
  putMeteorMapsKey,
  type MeteorMapsKeyStatus,
} from '../../lib/meteorLocations'
import { useMeteorPrefs, writeMeteorPrefs } from '../../lib/meteorPrefs'
import { Button, ErrorText, Field, Icon, Input, Switch } from '../../ui'
import { act } from '../actionError'
import { showBulkToast } from '../bulk/toastStore'
import { mapsCopy } from './r25Copy'

export default function MeteorMapsConfigCard({ compact = false }: { compact?: boolean }) {
  const prefs = useMeteorPrefs()
  const [status, setStatus] = useState<MeteorMapsKeyStatus | null>(null)
  const [keyInput, setKeyInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState(!compact)

  useEffect(() => {
    let alive = true
    void getMeteorMapsKey()
      .then((res) => { if (alive) setStatus(res) })
      .catch(() => undefined)
    return () => { alive = false }
  }, [])

  async function handleSaveKey(e: FormEvent) {
    e.preventDefault()
    if (!keyInput.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const next = await putMeteorMapsKey(keyInput.trim())
      setStatus(next)
      setKeyInput('')
      showBulkToast(mapsCopy.savedToast, null)
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleClearKey() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const next = await deleteMeteorMapsKey()
      setStatus(next)
      setKeyInput('')
      showBulkToast(mapsCopy.clearedToast, null)
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  if (compact && !expanded) {
    return (
      <div className="mb-3 flex items-center justify-between gap-2 rounded-control border border-soft bg-subtle px-3 py-2" data-testid="meteor-maps-config-compact">
        <span className="flex min-w-0 items-center gap-1.5 truncate text-meta text-muted">
          <Icon name="map-pin" size={14} />
          <span className="truncate">
            {status?.configured ? mapsCopy.amapConfigured(status.masked) : mapsCopy.amapUsingBuiltin}
          </span>
        </span>
        <Button size="sm" variant="ghost" icon="sliders-horizontal" onClick={() => setExpanded(true)}>
          {mapsCopy.configToggleBtn}
        </Button>
      </div>
    )
  }

  return (
    <div
      className="mb-4 space-y-3 rounded-card border border-default bg-surface p-3.5"
      data-testid="meteor-maps-config-card"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-body font-medium text-strong">
          <Icon name="map-pin" size={16} />
          <span>{mapsCopy.configTitle}</span>
        </div>
        {compact && (
          <Button size="sm" variant="ghost" onClick={() => setExpanded(false)}>
            {mapsCopy.collapseBtn}
          </Button>
        )}
      </div>

      <Switch
        label={mapsCopy.autoLocationLabel}
        description={mapsCopy.autoLocationDesc}
        checked={prefs.autoLocation}
        onChange={(autoLocation) => act(writeMeteorPrefs({ ...prefs, autoLocation }))}
      />

      <form className="space-y-2 border-t border-soft pt-3" onSubmit={(e) => void handleSaveKey(e)}>
        <Field label={mapsCopy.amapKeyLabel} description={mapsCopy.amapKeyDesc}>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="password"
              autoComplete="off"
              value={keyInput}
              maxLength={128}
              placeholder={mapsCopy.amapKeyPlaceholder}
              className="min-w-48 flex-1"
              onChange={(e) => { setKeyInput(e.target.value); setError('') }}
            />
            <Button type="submit" size="sm" variant="primary" busy={busy} disabled={!keyInput.trim()}>
              {mapsCopy.saveKey}
            </Button>
            {status?.configured && (
              <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void handleClearKey()}>
                {mapsCopy.clearKey}
              </Button>
            )}
          </div>
        </Field>
        <p className="text-meta text-muted" role="status">
          {status?.configured ? mapsCopy.amapConfigured(status.masked) : mapsCopy.amapUsingBuiltin}
        </p>
        {error && <ErrorText>{error}</ErrorText>}
      </form>
    </div>
  )
}
