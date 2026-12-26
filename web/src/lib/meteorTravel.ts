import type { CaptureTask } from '../meteor/parse'
import { addDaysISO, instantToLocalDue } from './dates'
import { geoOf, locationLabel, parseCoordinates, placeEncrypted, shownLocation } from './locations'
import { captureDue } from './meteorCapture'
import { draftIntervals, existingIntervals, visibleForPlanning, type PlanInterval } from './meteorIntervals'
import type { Geo, Place, Task } from './types'

export interface TravelPoint { label: string; point?: Geo; query?: string }
export interface Trip {
  dest: TravelPoint
  origin?: TravelPoint
  previous?: PlanInterval
  slot: PlanInterval
  day: string
  askOrigin: boolean
  busy: PlanInterval[]
}

const MINUTE = 60_000
const ONLINE = /线上|远程|网课|视频会议|腾讯会议|电话会议|zoom\b|google meet|teams\b|https?:\/\//i
const TRIP = /赶到|路上|通勤|出发|行程|怎么走|打车|步行|乘车|路线|来得及|赶得上|交通|路程/

export function placePoint(place: Place): TravelPoint | undefined {
  if (place.deleted_at || placeEncrypted(place)) return
  const geo = geoOf(place)
  const label = place.name || place.address
  return geo && geo !== 'encrypted' ? { label, point: { lat: geo.lat, lon: geo.lon } } : { label, query: place.address || place.name }
}

export function namedPoint(label: string, places: readonly Place[]): TravelPoint | undefined {
  const name = label.trim()
  if (!name || name.length > 120 || /[\n\r\t。！？!?；;]|https?:\/\//i.test(name)) return
  const point = parseCoordinates(name)
  if (point) return { label: name, point }
  const matches = places.filter(p => !p.deleted_at && !placeEncrypted(p) && (p.name === name || p.address === name))
  return matches.length === 1 ? placePoint(matches[0]) : { label: name, query: name }
}

function slotPoint(slot: PlanInterval, drafts: readonly CaptureTask[], places: readonly Place[], byID: Map<string, Place>) {
  const draft = slot.index === undefined ? undefined : drafts[slot.index]
  if (draft?.locationState === 'off' || ONLINE.test(slot.title)) return
  const location = slot.task?.location ?? draft?.resolvedLocation
  if (location && typeof location !== 'string' && location.place_id) {
    const linked = byID.get(location.place_id)
    if (linked && (linked.deleted_at || placeEncrypted(linked))) return
  }
  const loc = shownLocation({ location }, byID)
  if (loc?.encrypted) return
  if (loc && loc.lat !== undefined && loc.lon !== undefined) {
    return { label: locationLabel(loc), point: { lat: loc.lat, lon: loc.lon } }
  }
  const name = loc?.address || loc?.name || draft?.locationQuery || ''
  if (ONLINE.test(name)) return
  return namedPoint(name, places)
}

// Only take an explicit, delimited venue. Never forward a whole sentence or a
// task title to the map service. A user can always correct the origin locally.
function explicitPlaces(text: string, places: readonly Place[]) {
  const start = /从([\p{L}\d·-]{1,30}?)(?:出发|到|去|前往)/u.exec(text)?.[1]
  const end = /(?:目的地[是为：:]?|从[\p{L}\d·-]{1,30}?(?:出发)?(?:到|去|前往))([\p{L}\d·-]{1,30})(?=$|[，。！？,?\s])/u.exec(text)?.[1]
  const get = (name?: string) => name && (places.some(p => p.name === name) || /(?:站|校|校区|机场|地铁口|大学|公园|大厦|楼|广场|馆|医院|酒店|路|街|号|中心|园区|公司|小区|店|区|市|镇|村|门)$/.test(name))
    ? namedPoint(name, places) : undefined
  return { start: get(start), end: get(end) }
}

export function planTrips(drafts: readonly CaptureTask[], existing: readonly Task[], places: readonly Place[], zone: string, text: string, range?: { from: string; to: string }): Trip[] {
  const proposed = draftIntervals(drafts, zone)
  const dates = drafts.map(d => captureDue(d.due, d.zone || zone)?.date).filter((s): s is string => !!s).sort()
  const from = range?.from ?? proposed.sort((a, b) => a.start - b.start)[0]?.due.slice(0, 10) ?? dates[0]
  if (!from) return []
  const last = addDaysISO(from, 6)
  const to = range ? (range.to > last ? last : range.to) : from
  const byID = new Map(places.map(p => [p.id, p]))
  const inRange = (day: string) => day >= from && day <= to
  const busy = [...existingIntervals(existing, from, to, zone), ...proposed.filter(s => inRange(s.due.slice(0, 10)))]
    .sort((a, b) => a.start - b.start)
  const direct = explicitPlaces(text, places)
  const trips: Trip[] = []
  let previous: PlanInterval | undefined, origin: TravelPoint | undefined
  const timed = busy.filter(s => s.index !== undefined || !drafts.length)
  for (const slot of busy) {
    const day = slot.due.slice(0, 10)
    if (previous?.due.slice(0, 10) !== day || slot.start - (previous.end ?? previous.start) > 180 * MINUTE) {
      previous = undefined
      origin = undefined
    }
    const chosen = slot === timed[0] && !ONLINE.test(slot.title) && (slot.index === undefined || drafts[slot.index].locationState !== 'off')
    const dest = (chosen && timed.length === 1 && direct.end) || slotPoint(slot, drafts, places, byID)
    if (!dest) {
      // No known origin after an intervening event. Using the earlier venue
      // and its end time would imply travel during that intervening event.
      origin = undefined
      previous = undefined
      continue
    }
    const start = (chosen && direct.start) || origin
    const nearDraft = !drafts.length || slot.index !== undefined || previous?.index !== undefined
    if (nearDraft) {
      trips.push({ dest, origin: start, previous, slot, day: instantToLocalDue(slot.start, 'Asia/Shanghai').date, busy, askOrigin: !!start || TRIP.test(text) })
    }
    previous = slot
    origin = dest
  }
  // An all-day destination has no departure or arrival minute. Weather only.
  const addDay = (slot: PlanInterval) => {
    if (!inRange(slot.due)) return
    const dest = slotPoint(slot, drafts, places, byID)
    if (dest) trips.push({ dest, slot, busy, day: slot.due, askOrigin: false })
  }
  drafts.forEach((d, index) => { if (d.due.length === 10) addDay({ title: d.title, index, start: 0, due: d.due }) })
  if (!drafts.length) for (const task of existing) {
    if (visibleForPlanning(task) && task.due && !task.due.time) addDay({ title: task.title, task, start: 0, due: task.due.date })
  }
  const departures = new Set(trips.map(trip => trip.previous))
  return trips.filter(trip => trip.origin || !departures.has(trip.slot))
}

/** Keep the raw margin separate from the precautionary five minutes. Only a
 * movable, non-series draft can be shifted within the same reviewed day. */
export function tripTiming(trip: Trip, minutes: number, zone: string, draft?: CaptureTask, extra = 0) {
  const { previous, slot, busy } = trip
  const buffer = 5 + extra
  const leaveBy = slot.start - (minutes + buffer) * MINUTE
  if (previous?.end === undefined) return { leaveBy }
  const arrival = previous.end + minutes * MINUTE
  const margin = Math.floor((slot.start - arrival) / MINUTE)
  const next = Math.ceil((arrival + buffer * MINUTE) / (5 * MINUTE)) * 5 * MINUTE
  const end = next + ((slot.end ?? slot.start) - slot.start)
  const local = instantToLocalDue(next, draft?.zone || zone)
  const newEnd = instantToLocalDue(end, draft?.zone || zone).date
  const allowed = margin < buffer && draft && !draft.fixedDate && !draft.recurrence && !draft.relative && !draft.shared &&
    local.date === draft.due.slice(0, 10) && newEnd === local.date && (!draft.deadline || newEnd <= draft.deadline) &&
    !busy.some(s => s !== slot && (s.end ?? s.start + MINUTE) > next && s.start < Math.max(end, next + MINUTE)) &&
    !busy.some(s => s.start > slot.start && s.start <= next)
  return { leaveBy, arrival, margin, suggested: allowed ? `${local.date}T${local.time}` : undefined }
}
