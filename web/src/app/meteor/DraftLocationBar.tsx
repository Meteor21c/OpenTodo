// Explicit confirmation, context-ranked homonym candidate picker, custom place
// search, and interactive map point picker for locations detected on Meteor
// capture review cards (meteor-locations-scoped-ai-calendar-agent).
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import type { MapResult } from '../../lib/api'
import { composing } from '../../lib/composeKey'
import { formatCoordinates, makeLocation, useLivePlaces, useMapsOn } from '../../lib/locations'
import {
  rankLocationCandidates,
  reverseMeteorPlace,
  searchMeteorPlaces,
  type InferredLocationContext,
  type MeteorMapResult,
  type RankedLocationCandidate,
} from '../../lib/meteorLocations'
import { useMeteorPrefs, writeMeteorPrefs } from '../../lib/meteorPrefs'
import type { Geo, TaskLocation } from '../../lib/types'
import type { CaptureTask } from '../../meteor/parse'
import { Button, Dialog, DialogFooter, Icon, Input } from '../../ui'
import { showBulkToast } from '../bulk/toastStore'
import { hasWebGL, LocationMap } from '../locations/LocationMap'
import { locationDraftCopy } from './r25Copy'

function formatReason(cand: RankedLocationCandidate, total: number): string {
  if (cand.reasonTag === 'saved') return locationDraftCopy.reasonSavedPlace
  if (cand.reasonTag === 'approximate' || cand.approximate) return locationDraftCopy.reasonApproximate
  if (cand.reasonTag === 'hint' && cand.reasonParam) return locationDraftCopy.reasonHint(cand.reasonParam)
  if (cand.reasonTag === 'recent' && cand.reasonParam) return locationDraftCopy.reasonRecentTrip(cand.reasonParam)
  if (cand.reasonTag === 'frequent' && cand.reasonParam) return locationDraftCopy.reasonFrequentArea(cand.reasonParam)
  if (total > 1) return locationDraftCopy.reasonAmbiguous
  return ''
}

function LocationMapPickerDialog({
  initial,
  fallbackName,
  onPickLocation,
  onClose,
}: {
  initial?: Geo
  fallbackName?: string
  onPickLocation: (loc: TaskLocation) => void
  onClose: () => void
}) {
  const [picked, setPicked] = useState<Geo | null>(initial ?? null)
  const [resolved, setResolved] = useState<MapResult | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleMapClick(geo: Geo) {
    setPicked(geo)
    setLoading(true)
    try {
      const r = await reverseMeteorPlace(geo.lat, geo.lon)
      setResolved(r)
    } catch {
      setResolved(null)
    } finally {
      setLoading(false)
    }
  }

  function handleConfirm() {
    if (!picked) return
    const loc = makeLocation({
      name: resolved?.name || fallbackName || formatCoordinates(picked.lat, picked.lon),
      address: resolved?.address || '',
      lat: picked.lat,
      lon: picked.lon,
    })
    if (loc) onPickLocation(loc)
    onClose()
  }

  return (
    <Dialog title={locationDraftCopy.mapDialogTitle} size="md" testId="meteor-location-map-dialog" onClose={onClose}>
      <div className="space-y-3">
        <p className="text-meta text-muted">{locationDraftCopy.mapDialogHint}</p>
        <LocationMap
          label={locationDraftCopy.mapDialogTitle}
          points={picked ? [{ lat: picked.lat, lon: picked.lon, label: resolved?.name || fallbackName }] : []}
          onPick={(geo) => void handleMapClick(geo)}
          className="h-64 w-full overflow-hidden rounded-control border border-default"
        />
        {picked && (
          <p className="rounded-control border border-soft bg-subtle px-3 py-2 text-meta text-default" role="status">
            {locationDraftCopy.mapSelectedPrefix}
            {loading
              ? formatCoordinates(picked.lat, picked.lon)
              : resolved?.name || resolved?.address || formatCoordinates(picked.lat, picked.lon)}
            {resolved?.address && resolved.name !== resolved.address ? ` · ${resolved.address}` : ''}
          </p>
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>{locationDraftCopy.cancelBtn}</Button>
          <Button variant="primary" disabled={!picked} onClick={handleConfirm}>
            {locationDraftCopy.mapConfirmBtn}
          </Button>
        </DialogFooter>
      </div>
    </Dialog>
  )
}

export default function DraftLocationBar({
  task,
  locationContext,
  busy,
  onChange,
}: {
  task: CaptureTask
  locationContext: InferredLocationContext
  busy: boolean
  onChange: (patch: Partial<CaptureTask>) => void
}) {
  const places = useLivePlaces()
  const mapsOn = useMapsOn() && !locationContext.disableRemote
  const prefs = useMeteorPrefs()
  const query = (task.locationQuery ?? '').trim()
  const state = task.locationState

  const [remote, setRemote] = useState<MeteorMapResult[]>([])
  const [source, setSource] = useState<'amap' | 'builtin' | null>(null)
  const [searching, setSearching] = useState(false)
  const [openPicker, setOpenPicker] = useState(false)
  const [searchInput, setSearchInput] = useState(query)
  const [showMapModal, setShowMapModal] = useState(false)

  const activeQuery = (openPicker && searchInput.trim() ? searchInput : query).trim()
  const biasCity = task.locationHint || locationContext.recentCity || locationContext.frequentCity
  const biasCoords = locationContext.recentCoords ?? locationContext.frequentCoords

  useEffect(() => {
    setSearchInput(query)
  }, [query])

  useEffect(() => {
    if (!mapsOn || !prefs.autoLocation) { setRemote([]); setSearching(false); return }
    if (!activeQuery || (state !== 'pending' && !openPicker)) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    const ctrl = new AbortController()
    setSearching(true)
    void searchMeteorPlaces(activeQuery, {
      city: biasCity,
      lat: biasCoords?.lat,
      lon: biasCoords?.lon,
      limit: 6,
      signal: ctrl.signal,
    })
      .then((res) => {
        if (ctrl.signal.aborted) return
        setRemote(res.results ?? [])
        setSource(res.source ?? 'builtin')
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setRemote([])
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setSearching(false)
      })
    return () => ctrl.abort()
  }, [mapsOn, prefs.autoLocation, activeQuery, state, openPicker, biasCity, biasCoords?.lat, biasCoords?.lon])

  const ranked = useMemo(
    () => rankLocationCandidates(activeQuery, task.locationHint, locationContext, places, remote),
    [activeQuery, task.locationHint, locationContext, places, remote],
  )
  const topCandidate = ranked[0]

  function confirmLocation(loc: TaskLocation) {
    onChange({
      resolvedLocation: loc,
      locationState: 'confirmed',
      locationQuery: loc.name || query || activeQuery,
    })
    setOpenPicker(false)
  }

  function confirmTopOrText() {
    if (topCandidate) {
      confirmLocation(topCandidate.location)
      return
    }
    const fallback = makeLocation({ name: activeQuery || query })
    if (fallback) confirmLocation(fallback)
  }

  function turnOffHere() {
    onChange({ locationState: 'off', resolvedLocation: null })
    setOpenPicker(false)
  }

  async function turnOffGlobally() {
    turnOffHere()
    await writeMeteorPrefs({ ...prefs, autoLocation: false })
    showBulkToast(locationDraftCopy.autoOffToast, null)
  }

  function handleCustomSearch(e: FormEvent) {
    e.preventDefault()
    if (!searchInput.trim()) return
    onChange({
      locationQuery: searchInput.trim(),
      locationState: state === 'confirmed' ? 'confirmed' : 'pending',
    })
  }

  // Case 1: Confirmed location pill
  if (state === 'confirmed' && task.resolvedLocation) {
    const loc = task.resolvedLocation
    const locHasCoords = typeof loc.lat === 'number' && typeof loc.lon === 'number'
    return (
      <div className="mt-loc-bar is-confirmed" data-testid="meteor-draft-location-confirmed">
        <div className="mt-loc-head">
          <Icon name="map-pin" size={14} />
          <strong>{locationDraftCopy.confirmedPrefix}{loc.name || loc.address}</strong>
          {!locHasCoords && (
            <span className="mt-loc-nocoords" data-testid="meteor-draft-location-nocoords">
              {locationDraftCopy.confirmedTextOnlyTag}
            </span>
          )}
          {loc.address && loc.name && loc.address !== loc.name && <span className="mt-loc-addr">{loc.address}</span>}
        </div>
        <div className="mt-chip-row">
          <button type="button" className="mt-chip" disabled={busy} onClick={() => { setSearchInput(loc.name || query); setOpenPicker((v) => !v) }}>
            {locationDraftCopy.changeBtn}
          </button>
          <button type="button" className="mt-chip" disabled={busy} onClick={turnOffHere}>{locationDraftCopy.removeBtn}</button>
        </div>
        {openPicker && (
          <CandidateDrawer query={activeQuery} searchInput={searchInput} setSearchInput={setSearchInput} onSearch={handleCustomSearch}
            searching={searching} ranked={ranked} source={source} canMap={mapsOn && hasWebGL()}
            onSelect={(c) => confirmLocation(c.location)} onOpenMap={() => setShowMapModal(true)}
            onTextOnly={(name) => { const only = makeLocation({ name }); if (only) confirmLocation(only) }}
            onAutoOff={() => void turnOffGlobally()} />
        )}
        {showMapModal && (
          <LocationMapPickerDialog initial={loc.lat !== undefined && loc.lon !== undefined ? { lat: loc.lat, lon: loc.lon } : biasCoords}
            fallbackName={loc.name || activeQuery} onPickLocation={confirmLocation} onClose={() => setShowMapModal(false)} />
        )}
      </div>
    )
  }

  // Case 2: No detected location or turned off -> compact "+ 添加地点" trigger
  if (state !== 'pending' || !query) {
    if (!openPicker) {
      return (
        <div className="mt-loc-trigger">
          <button type="button" className="mt-chip" disabled={busy} data-testid="meteor-draft-location-add"
            onClick={() => { setSearchInput(''); setOpenPicker(true) }}>
            <Icon name="map-pin" size={13} />{locationDraftCopy.addManualBtn}
          </button>
        </div>
      )
    }
    return (
      <div className="mt-loc-bar" data-testid="meteor-draft-location-picker">
        <CandidateDrawer query={activeQuery} searchInput={searchInput} setSearchInput={setSearchInput} onSearch={handleCustomSearch}
          searching={searching} ranked={ranked} source={source} canMap={mapsOn && hasWebGL()}
          onSelect={(c) => confirmLocation(c.location)} onOpenMap={() => setShowMapModal(true)}
          onTextOnly={(name) => { const only = makeLocation({ name }); if (only) confirmLocation(only) }}
          onCancel={() => setOpenPicker(false)} />
        {showMapModal && (
          <LocationMapPickerDialog initial={biasCoords} fallbackName={activeQuery} onPickLocation={confirmLocation} onClose={() => setShowMapModal(false)} />
        )}
      </div>
    )
  }

  // Case 3: Pending explicit confirmation ("识别到地点，是否添加或修改？")
  const topReason = topCandidate ? formatReason(topCandidate, ranked.length) : ''
  const awaitingCoords = searching && !topCandidate
  const hasMatchedCoords = typeof topCandidate?.location.lat === 'number' && typeof topCandidate?.location.lon === 'number'
  return (
    <div className="mt-loc-bar is-pending" data-testid="meteor-draft-location-pending">
      <div className="mt-loc-prompt">
        <Icon name="map-pin" size={14} /><strong>{locationDraftCopy.detectedPrompt}</strong>
        {topReason && <span className="mt-loc-reason">{topReason}</span>}
      </div>
      <div className="mt-loc-preview">
        {awaitingCoords ? <span className="text-meta text-muted">{locationDraftCopy.matchingCoords}</span> :
          topCandidate ? <><strong>{topCandidate.name}</strong>{topCandidate.address && <span>{topCandidate.address}</span>}</> :
          <>
            <strong>{query}</strong>
            <span className="mt-loc-textonly-hint" data-testid="meteor-draft-location-textonly-hint">
              {mapsOn ? locationDraftCopy.textOnlyPendingHint : locationDraftCopy.textOnlyLocalHint}
            </span>
          </>}
      </div>
      <div className="mt-chip-row">
        <button
          type="button"
          className="mt-chip is-primary"
          disabled={busy || awaitingCoords}
          data-testid="meteor-location-confirm-btn"
          onClick={confirmTopOrText}
        >
          <Icon name="check" size={13} />
          {awaitingCoords
            ? locationDraftCopy.matchingCoords
            : hasMatchedCoords
              ? locationDraftCopy.confirmBtn
              : locationDraftCopy.confirmTextOnlyBtn}
        </button>
        <button type="button" className="mt-chip" disabled={busy} aria-expanded={openPicker} data-testid="meteor-location-alternatives-btn" onClick={() => setOpenPicker((v) => !v)}>
          {locationDraftCopy.alternativesBtn}{ranked.length > 1 ? ` (${ranked.length})` : ''}
        </button>
        <button type="button" className="mt-chip" disabled={busy} data-testid="meteor-location-disable-btn" onClick={turnOffHere}>
          {locationDraftCopy.disableBtn}
        </button>
      </div>
      {openPicker && (
        <CandidateDrawer query={activeQuery} searchInput={searchInput} setSearchInput={setSearchInput} onSearch={handleCustomSearch}
          searching={searching} ranked={ranked} source={source} canMap={mapsOn && hasWebGL()}
          onSelect={(c) => confirmLocation(c.location)} onOpenMap={() => setShowMapModal(true)}
          onTextOnly={(name) => { const only = makeLocation({ name }); if (only) confirmLocation(only) }}
          onAutoOff={() => void turnOffGlobally()} />
      )}
      {showMapModal && (
        <LocationMapPickerDialog initial={topCandidate?.location.lat !== undefined && topCandidate.location.lon !== undefined ? { lat: topCandidate.location.lat, lon: topCandidate.location.lon } : biasCoords}
          fallbackName={activeQuery} onPickLocation={confirmLocation} onClose={() => setShowMapModal(false)} />
      )}
    </div>
  )
}

function CandidateDrawer({
  query,
  searchInput,
  setSearchInput,
  onSearch,
  searching,
  ranked,
  source,
  canMap,
  onSelect,
  onOpenMap,
  onTextOnly,
  onAutoOff,
  onCancel,
}: {
  query: string
  searchInput: string
  setSearchInput: (v: string) => void
  onSearch: (e: FormEvent) => void
  searching: boolean
  ranked: RankedLocationCandidate[]
  source: 'amap' | 'builtin' | null
  canMap: boolean
  onSelect: (c: RankedLocationCandidate) => void
  onOpenMap: () => void
  onTextOnly: (name: string) => void
  onAutoOff?: () => void
  onCancel?: () => void
}) {
  const effectiveName = (searchInput.trim() || query).trim()
  return (
    <div className="mt-loc-drawer" data-testid="meteor-location-drawer">
      <form className="flex items-center gap-1.5" onSubmit={onSearch}>
        <Input
          value={searchInput}
          maxLength={120}
          placeholder={locationDraftCopy.searchPlaceholder}
          className="min-w-0 flex-1"
          onChange={(e) => setSearchInput(e.target.value)}
          onKeyDown={(e) => {
            if (composing(e)) return
            if (e.key === 'Escape' && onCancel) {
              e.preventDefault()
              onCancel()
            }
          }}
        />
        <Button type="submit" size="sm" variant="secondary" disabled={!searchInput.trim()}>
          {locationDraftCopy.searchBtn}
        </Button>
      </form>

      {searching ? (
        <p className="text-meta text-muted">{locationDraftCopy.searching}</p>
      ) : ranked.length > 0 ? (
        <div className="mt-loc-cand-list">
          {ranked.slice(0, 6).map((cand) => {
            const reason = formatReason(cand, ranked.length)
            return (
              <button
                key={cand.key}
                type="button"
                className="mt-loc-cand"
                onClick={() => onSelect(cand)}
              >
                <span className="mt-loc-cand-top">
                  <strong>{cand.name}</strong>
                  {reason && <em>{reason}</em>}
                </span>
                {cand.address && <span className="mt-loc-cand-addr">{cand.address}</span>}
              </button>
            )
          })}
        </div>
      ) : (
        <p className="text-meta text-muted">{locationDraftCopy.noCandidates}</p>
      )}

      <div className="mt-chip-row">
        {canMap && (
          <button type="button" className="mt-chip" onClick={onOpenMap}>
            <Icon name="map" size={13} />
            {locationDraftCopy.pickOnMapBtn}
          </button>
        )}
        {effectiveName && (
          <button type="button" className="mt-chip" onClick={() => onTextOnly(effectiveName)}>
            <Icon name="tag" size={13} />
            <span>{locationDraftCopy.textOnlyBtn(effectiveName)}</span>
          </button>
        )}
        {onAutoOff && (
          <button type="button" className="mt-chip" onClick={onAutoOff}>
            {locationDraftCopy.autoOffPermanentBtn}
          </button>
        )}
        {onCancel && (
          <button type="button" className="mt-chip" onClick={onCancel}>
            {locationDraftCopy.cancelBtn}
          </button>
        )}
        {source && (
          <span className="ms-auto text-meta text-faint">
            {source === 'amap' ? locationDraftCopy.sourceAmap : locationDraftCopy.sourceBuiltin}
          </span>
        )}
      </div>
    </div>
  )
}
