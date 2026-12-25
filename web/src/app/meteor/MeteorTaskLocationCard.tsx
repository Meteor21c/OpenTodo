// Meteor Task Location card: saved places, context-ranked Amap/built-in POI
// search, interactive map point picker, text-only venue save, and external map
// link — with zero unsolicited desktop browser geolocation errors
// (meteor-task-detail-and-subpages).
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import type { MapResult } from '../../lib/api'
import { composing } from '../../lib/composeKey'
import { formatCoordinates, locationOf, makeLocation, useLivePlaces, useMapsOn } from '../../lib/locations'
import { useLiveTasks } from '../../lib/liveTasks'
import {
  inferLocationContext,
  meteorMapsExternalHref,
  meteorMapsSearchHref,
  rankLocationCandidates,
  reverseMeteorPlace,
  searchMeteorPlaces,
  type MeteorMapResult,
  type RankedLocationCandidate,
} from '../../lib/meteorLocations'
import { useNoteRows } from '../../lib/noteRows'
import type { Geo, Task, TaskLocation } from '../../lib/types'
import { locationUndoable } from '../../lib/undoActions'
import { Button, DESKTOP_HEADER_QUERY, Dialog, DialogFooter, Icon, Input, useMediaQuery } from '../../ui'
import { act } from '../actionError'
import { hasWebGL, LocationMap } from '../locations/LocationMap'
import { taskDetailCopy } from './meteorTaskDetailCopy'
import { locationDraftCopy } from './r25Copy'

function formatCandidateReason(cand: RankedLocationCandidate, total: number): string {
  if (cand.reasonTag === 'saved') return locationDraftCopy.reasonSavedPlace
  if (cand.reasonTag === 'approximate' || cand.approximate) return locationDraftCopy.reasonApproximate
  if (cand.reasonTag === 'hint' && cand.reasonParam) return locationDraftCopy.reasonHint(cand.reasonParam)
  if (cand.reasonTag === 'recent' && cand.reasonParam) return locationDraftCopy.reasonRecentTrip(cand.reasonParam)
  if (cand.reasonTag === 'frequent' && cand.reasonParam) return locationDraftCopy.reasonFrequentArea(cand.reasonParam)
  if (total > 1) return locationDraftCopy.reasonAmbiguous
  return ''
}

function DetailMapPickerDialog({
  initial,
  fallbackName,
  onPick,
  onClose,
}: {
  initial?: Geo
  fallbackName?: string
  onPick: (loc: TaskLocation) => void
  onClose: () => void
}) {
  const [picked, setPicked] = useState<Geo | null>(initial ?? null)
  const [resolved, setResolved] = useState<MapResult | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleMapClick(geo: Geo) {
    setPicked(geo)
    setLoading(true)
    try {
      setResolved(await reverseMeteorPlace(geo.lat, geo.lon))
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
    if (loc) onPick(loc)
    onClose()
  }

  return (
    <Dialog title={locationDraftCopy.mapDialogTitle} size="md" testId="meteor-detail-map-dialog" onClose={onClose}>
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
          <Button variant="primary" disabled={!picked} onClick={handleConfirm}>{locationDraftCopy.mapConfirmBtn}</Button>
        </DialogFooter>
      </div>
    </Dialog>
  )
}

function DetailLocationPicker({
  searchInput,
  setSearchInput,
  setActiveQuery,
  submitSearch,
  savedPlaces,
  searching,
  ranked,
  source,
  canMap,
  onSelectLocation,
  onOpenMap,
  onClose,
}: {
  searchInput: string
  setSearchInput: (v: string) => void
  setActiveQuery: (v: string) => void
  submitSearch: (e: FormEvent) => void
  savedPlaces: readonly string[]
  searching: boolean
  ranked: RankedLocationCandidate[]
  source: 'amap' | 'builtin' | null
  canMap: boolean
  onSelectLocation: (loc: TaskLocation) => void
  onOpenMap: () => void
  onClose: () => void
}) {
  return (
    <div className="mt-loc-drawer" data-testid="meteor-detail-location-picker">
      <form className="flex items-center gap-1.5" onSubmit={submitSearch}>
        <Input
          value={searchInput}
          maxLength={120}
          placeholder={locationDraftCopy.searchPlaceholder}
          className="min-w-0 flex-1"
          onChange={(e) => {
            setSearchInput(e.target.value)
            if (e.target.value.trim().length >= 2) setActiveQuery(e.target.value.trim())
          }}
          onKeyDown={(e) => {
            if (composing(e)) return
            if (e.key === 'Escape') {
              e.preventDefault()
              onClose()
            }
          }}
        />
        <Button type="submit" size="sm" variant="secondary" disabled={!searchInput.trim()}>
          {locationDraftCopy.searchBtn}
        </Button>
      </form>

      {!searchInput.trim() && savedPlaces.length > 0 && (
        <div className="mt-chip-row">
          <span className="text-meta text-muted">{taskDetailCopy.savedPlacesQuickLabel}</span>
          {savedPlaces.slice(0, 5).map((name) => (
            <button key={name} type="button" className="mt-chip" onClick={() => { setSearchInput(name); setActiveQuery(name) }}>
              {name}
            </button>
          ))}
        </div>
      )}

      {searching ? (
        <p className="text-meta text-muted">{locationDraftCopy.searching}</p>
      ) : ranked.length > 0 ? (
        <div className="mt-loc-cand-list">
          {ranked.slice(0, 6).map((cand) => {
            const reason = formatCandidateReason(cand, ranked.length)
            return (
              <button key={cand.key} type="button" className="mt-loc-cand" onClick={() => onSelectLocation(cand.location)}>
                <span className="mt-loc-cand-top">
                  <strong>{cand.name}</strong>
                  {reason && <em>{reason}</em>}
                </span>
                {cand.address && <span className="mt-loc-cand-addr">{cand.address}</span>}
              </button>
            )
          })}
        </div>
      ) : searchInput.trim() ? (
        <p className="text-meta text-muted">{locationDraftCopy.noCandidates}</p>
      ) : null}

      <div className="mt-chip-row">
        {canMap && (
          <button type="button" className="mt-chip" onClick={onOpenMap}>
            <Icon name="map" size={13} />
            {locationDraftCopy.pickOnMapBtn}
          </button>
        )}
        {searchInput.trim() && (
          <button type="button" className="mt-chip" data-testid="meteor-detail-location-textonly"
            onClick={() => { const only = makeLocation({ name: searchInput.trim() }); if (only) onSelectLocation(only) }}>
            <Icon name="tag" size={13} />
            <span>{locationDraftCopy.textOnlyBtn(searchInput.trim())}</span>
          </button>
        )}
        <button type="button" className="mt-chip" onClick={onClose}>{locationDraftCopy.cancelBtn}</button>
        {source && (
          <span className="ms-auto text-meta text-faint">
            {source === 'amap' ? locationDraftCopy.sourceAmap : locationDraftCopy.sourceBuiltin}
          </span>
        )}
      </div>
    </div>
  )
}

export default function MeteorTaskLocationCard({
  task,
  dueDate,
  value,
  onChange,
  readOnly,
}: {
  task: Task
  dueDate?: string
  value?: TaskLocation | null
  onChange?: (loc: TaskLocation | null) => void
  readOnly: boolean
}) {
  const places = useLivePlaces()
  const allTasks = useLiveTasks()
  const noteRows = useNoteRows()
  const mapsOn = useMapsOn()
  const phone = !useMediaQuery(DESKTOP_HEADER_QUERY)

  const rawLoc = locationOf(task)
  const currentLoc = value !== undefined ? value : (rawLoc && rawLoc !== 'encrypted' ? rawLoc : null)
  const hasCoords = typeof currentLoc?.lat === 'number' && typeof currentLoc?.lon === 'number'
  const canMap = mapsOn && hasWebGL()

  const [openPicker, setOpenPicker] = useState(false)
  const [searchInput, setSearchInput] = useState('')
  const [activeQuery, setActiveQuery] = useState('')
  const [remote, setRemote] = useState<MeteorMapResult[]>([])
  const [source, setSource] = useState<'amap' | 'builtin' | null>(null)
  const [searching, setSearching] = useState(false)
  const [showMapModal, setShowMapModal] = useState(false)

  const contextDay = dueDate !== undefined ? dueDate : task.due?.date
  const locationContext = useMemo(
    () => inferLocationContext(allTasks ?? [], places, noteRows, contextDay),
    [allTasks, places, noteRows, contextDay],
  )
  const biasCity = locationContext.recentCity || locationContext.frequentCity
  const biasCoords = locationContext.recentCoords ?? locationContext.frequentCoords

  useEffect(() => {
    const q = activeQuery.trim()
    if (!openPicker || !q) {
      setRemote([])
      return
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    const ctrl = new AbortController()
    setSearching(true)
    void searchMeteorPlaces(q, {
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
  }, [activeQuery, openPicker, biasCity, biasCoords?.lat, biasCoords?.lon])

  const ranked = useMemo(
    () => rankLocationCandidates(activeQuery || searchInput, undefined, locationContext, places, remote),
    [activeQuery, searchInput, locationContext, places, remote],
  )

  function applyLocation(loc: TaskLocation | null) {
    if (readOnly) return
    if (onChange) {
      onChange(loc)
    } else {
      act(locationUndoable(task.id, loc))
    }
    setOpenPicker(false)
  }

  function submitSearch(e: FormEvent) {
    e.preventDefault()
    if (!searchInput.trim()) return
    setActiveQuery(searchInput.trim())
  }

  if (!currentLoc && readOnly) return null

  return (
    <section className="mt-td-card" data-testid="meteor-task-location-card" aria-label={taskDetailCopy.locationCardTitle}>
      <div className="mt-td-card-head">
        <span className="mt-td-card-title">
          <Icon name="map-pin" size={15} />
          <strong>{taskDetailCopy.locationCardTitle}</strong>
        </span>
        {!currentLoc && !openPicker && !readOnly && (
          <button
            type="button"
            className="mt-td-pill-btn"
            data-testid="meteor-detail-location-add"
            onClick={() => {
              setSearchInput('')
              setActiveQuery('')
              setOpenPicker(true)
            }}
          >
            <Icon name="plus" size={13} />
            {locationDraftCopy.addManualBtn}
          </button>
        )}
      </div>

      {currentLoc && (
        <div className="mt-td-loc-summary" data-testid="meteor-detail-location-set">
          <div className="mt-td-loc-text">
            <strong>{currentLoc.name || currentLoc.address}</strong>
            {currentLoc.address && currentLoc.name && currentLoc.address !== currentLoc.name && (
              <span>{currentLoc.address}</span>
            )}
            {!hasCoords && (
              <span className="mt-td-loc-nocoords" data-testid="meteor-detail-location-nocoords">
                {taskDetailCopy.textOnlyNoCoordsHint}
              </span>
            )}
          </div>
          {canMap && hasCoords && (
            <LocationMap
              label={currentLoc.name || taskDetailCopy.locationCardTitle}
              points={[{ lat: currentLoc.lat!, lon: currentLoc.lon!, label: currentLoc.name }]}
              className="mt-2 h-32 w-full overflow-hidden rounded-control border border-soft"
            />
          )}
          <div className="mt-chip-row">
            {!hasCoords && !readOnly && (
              <button
                type="button"
                className="mt-chip is-primary"
                data-testid="meteor-detail-location-locate"
                onClick={() => {
                  const q = currentLoc.name || currentLoc.address || ''
                  setSearchInput(q)
                  setActiveQuery(q)
                  setOpenPicker((v) => !v)
                }}
              >
                <Icon name="map-pin" size={12} />
                {taskDetailCopy.completeCoordsBtn}
              </button>
            )}
            {(() => {
              const externalHref = hasCoords
                ? meteorMapsExternalHref(currentLoc.lat!, currentLoc.lon!, phone, currentLoc.name)
                : meteorMapsSearchHref(
                    currentLoc.name && currentLoc.address && !currentLoc.name.includes(currentLoc.address)
                      ? `${currentLoc.name} ${currentLoc.address}`
                      : (currentLoc.name || currentLoc.address || ''),
                  )
              return externalHref ? (
                <a
                  href={externalHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-chip"
                  data-testid="meteor-detail-location-external"
                >
                  <Icon name="external-link" size={12} />
                  {taskDetailCopy.openExternalMapBtn}
                </a>
              ) : null
            })()}
            {!readOnly && (
              <>
                {hasCoords && (
                  <button
                    type="button"
                    className="mt-chip"
                    onClick={() => {
                      const q = currentLoc.name || currentLoc.address || ''
                      setSearchInput(q)
                      setActiveQuery(q)
                      setOpenPicker((v) => !v)
                    }}
                  >
                    {locationDraftCopy.changeBtn}
                  </button>
                )}
                <button type="button" className="mt-chip" onClick={() => applyLocation(null)}>
                  {locationDraftCopy.removeBtn}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {openPicker && !readOnly && (
        <DetailLocationPicker
          searchInput={searchInput}
          setSearchInput={setSearchInput}
          setActiveQuery={setActiveQuery}
          submitSearch={submitSearch}
          savedPlaces={locationContext.savedPlaces}
          searching={searching}
          ranked={ranked}
          source={source}
          canMap={canMap}
          onSelectLocation={applyLocation}
          onOpenMap={() => setShowMapModal(true)}
          onClose={() => setOpenPicker(false)}
        />
      )}

      {showMapModal && (
        <DetailMapPickerDialog
          initial={hasCoords ? { lat: currentLoc!.lat!, lon: currentLoc!.lon! } : biasCoords}
          fallbackName={searchInput.trim() || currentLoc?.name}
          onPick={applyLocation}
          onClose={() => setShowMapModal(false)}
        />
      )}
    </section>
  )
}
