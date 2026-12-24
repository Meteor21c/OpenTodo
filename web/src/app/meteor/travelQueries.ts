import { useEffect, useState } from 'react'
import { ApiError, request, type MapResult } from '../../lib/api'
import { encryptionSnapshot } from '../../lib/e2ee'
import type { TravelPoint } from '../../lib/meteorTravel'

export interface Forecast { source: 'amap'; area: string; date: string; day: string; night: string; dayTemp: number; nightTemp: number; reportedAt: string }
export interface Route { source: 'amap'; mode: 'walking' | 'driving'; minutes: number; checkedAt: string }
interface Resolution { source: 'amap'; results: MapResult[] }
function validResponse(kind: 'resolve' | 'route' | 'weather', value: Forecast | Route | Resolution, args: { mode?: string; date?: string }) {
  if (value?.source !== 'amap') return false
  if (kind === 'weather') return 'date' in value && value.date === args.date && Number.isFinite(Date.parse(value.reportedAt)) &&
    [value.dayTemp, value.nightTemp].every(Number.isFinite) && [value.area, value.day, value.night].every(s => typeof s === 'string' && s.trim())
  if (kind === 'route') return 'mode' in value && value.mode === args.mode && Number.isInteger(value.minutes) && value.minutes > 0 &&
    Number.isFinite(Date.parse(value.checkedAt))
  return 'results' in value && Array.isArray(value.results) && value.results.length <= 5 && value.results.every(p =>
    typeof p?.name === 'string' && typeof p.address === 'string' && Number.isFinite(p.lat) && Math.abs(p.lat) <= 90 && Number.isFinite(p.lon) && Math.abs(p.lon) <= 180)
}

interface Result<T> { key: string; value?: T; error?: string }

// All query state is scoped to a mounted review. During a parameter change the
// old result is immediately ineligible, even before React runs effect cleanup.
export function useTravelData<T extends Forecast | Route | Resolution>(kind: 'resolve' | 'route' | 'weather', input: unknown, departure?: number) {
  const [result, setResult] = useState<Result<T>>()
  const [retry, setRetry] = useState(0)
  const [paused, setPaused] = useState('')
  const payload = input ? JSON.stringify(input) : ''
  const key = payload ? `${kind}-${payload}-${departure ?? ''}-${retry}` : ''
  const stopped = !!key && paused === key
  useEffect(() => {
    if (!key || stopped) return
    const ctrl = new AbortController()
    const load = async () => {
      const state = encryptionSnapshot()
      if (state.enabled || state.migration || state.recordMissing) return
      try {
        const args = JSON.parse(payload)
        const value = await request<T>('POST', `/api/meteor/planning/${kind}`, args, true, { signal: ctrl.signal, timeoutMs: 8000 })
        if (ctrl.signal.aborted) return
        if (!validResponse(kind, value, args)) throw new Error()
        setResult({ key, value })
      } catch (error) {
        if (ctrl.signal.aborted) return
        setResult({ key, error: error instanceof ApiError ? error.code : 'failed' })
      }
    }
    void load()
    return () => ctrl.abort()
  }, [key, kind, payload, stopped])
  return {
    ...(result?.key === key && !stopped ? result : {}),
    pending: !!key && !stopped && result?.key !== key,
    stopped, cancel: () => setPaused(key), retry: () => setRetry(n => n + 1),
  }
}

export function useTravelPoint(place?: TravelPoint) {
  const found = useTravelData<Resolution>('resolve', place?.query && { query: place.query })
  const matches = found.value?.results ?? []
  const single = matches.length === 1 ? matches[0] : undefined
  const resolved = single ? { label: single.name || single.address, point: { lat: single.lat, lon: single.lon } } : place
  return { ...found, resolved, matches }
}
