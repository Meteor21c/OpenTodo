// Meteor location services, optional per-user Amap (高德) Web Service API Key client,
// GCJ-02 <-> WGS-84 coordinate conversion, Chinese venue extraction, and context-aware
// homonym disambiguation from recent schedules/notes and saved places.
import { request, type MapResult } from './api'
import { PREFIX } from './crypto'
import { addDaysISO, logicalToday } from './dates'
import { currentLanguage } from './i18n'
import { geoOf, locationFromPlace, locationOf, makeLocation, placeEncrypted, round6 } from './locations'
import type { Geo, Place, Task, TaskLocation } from './types'

export function isMeteorBuild(): boolean {
  return (
    import.meta.env.VITE_METEOR_STABLE === '1' ||
    import.meta.env.VITE_METEOR_DESKTOP === '1' ||
    import.meta.env.VITE_METEOR_PHONE === '1'
  )
}

/** Central China fallback viewport (Chengdu / geographic center) instead of Atlantic [0, 20]. */
export const CHINA_DEFAULT_CENTER: [number, number] = [104.066, 30.658]
export const CHINA_DEFAULT_ZOOM = 4.2

const GCJ_PI = 3.1415926535897932384626
const GCJ_A = 6378245.0
const GCJ_EE = 0.00669342162296594323

function outOfChinaMainland(lat: number, lon: number): boolean {
  return lon < 72.004 || lon > 137.8347 || lat < 0.8293 || lat > 55.8271
}

function gcjDelta(lat: number, lon: number): { dLat: number; dLon: number } {
  const x = lon - 105.0
  const y = lat - 35.0
  let retLat = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
  retLat += ((20.0 * Math.sin(6.0 * x * GCJ_PI) + 20.0 * Math.sin(2.0 * x * GCJ_PI)) * 2.0) / 3.0
  retLat += ((20.0 * Math.sin(y * GCJ_PI) + 40.0 * Math.sin((y / 3.0) * GCJ_PI)) * 2.0) / 3.0
  retLat += ((160.0 * Math.sin((y / 12.0) * GCJ_PI) + 320 * Math.sin((y * GCJ_PI) / 30.0)) * 2.0) / 3.0

  let retLon = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
  retLon += ((20.0 * Math.sin(6.0 * x * GCJ_PI) + 20.0 * Math.sin(2.0 * x * GCJ_PI)) * 2.0) / 3.0
  retLon += ((20.0 * Math.sin(x * GCJ_PI) + 40.0 * Math.sin((x / 3.0) * GCJ_PI)) * 2.0) / 3.0
  retLon += ((150.0 * Math.sin((x / 12.0) * GCJ_PI) + 300.0 * Math.sin((x / 30.0) * GCJ_PI)) * 2.0) / 3.0

  const radLat = (lat / 180.0) * GCJ_PI
  let magic = Math.sin(radLat)
  magic = 1 - GCJ_EE * magic * magic
  const sqrtMagic = Math.sqrt(magic)
  return {
    dLat: (retLat * 180.0) / (((GCJ_A * (1 - GCJ_EE)) / (magic * sqrtMagic)) * GCJ_PI),
    dLon: (retLon * 180.0) / ((GCJ_A / sqrtMagic) * Math.cos(radLat) * GCJ_PI),
  }
}

export function wgs84ToGCJ02(lat: number, lon: number): Geo {
  if (outOfChinaMainland(lat, lon)) return { lat: round6(lat), lon: round6(lon) }
  const { dLat, dLon } = gcjDelta(lat, lon)
  return { lat: round6(lat + dLat), lon: round6(lon + dLon) }
}

export function meteorMapsExternalHref(lat: number, lon: number, phone: boolean, name?: string): string {
  const a = round6(lat)
  const o = round6(lon)
  if (phone) return `geo:${a},${o}?q=${a},${o}`
  const g = wgs84ToGCJ02(a, o)
  const label = encodeURIComponent(name?.trim() || `${a},${o}`)
  return `https://uri.amap.com/marker?position=${g.lon},${g.lat}&name=${label}&coordinate=gaode&callnative=0`
}

export function meteorMapsSearchHref(query: string): string {
  const q = query.trim()
  if (!q) return ''
  return `https://uri.amap.com/search?keyword=${encodeURIComponent(q)}&callnative=0`
}

// ---- Optional per-user Amap Web Service Key & proxied search ----

export interface MeteorMapsKeyStatus {
  configured: boolean
  masked: string
}

export async function getMeteorMapsKey(): Promise<MeteorMapsKeyStatus> {
  return request<MeteorMapsKeyStatus>('GET', '/api/meteor/maps-key')
}

export async function putMeteorMapsKey(key: string): Promise<MeteorMapsKeyStatus> {
  return request<MeteorMapsKeyStatus>('PUT', '/api/meteor/maps-key', { key: key.trim() })
}

export async function deleteMeteorMapsKey(): Promise<MeteorMapsKeyStatus> {
  return request<MeteorMapsKeyStatus>('DELETE', '/api/meteor/maps-key')
}

export interface MeteorMapResult extends MapResult {
  approximate?: boolean
}

export interface MeteorPlaceSearchResponse {
  results: MeteorMapResult[]
  source: 'amap' | 'builtin'
  warning?: string
}

export async function searchMeteorPlaces(
  q: string,
  opts: { city?: string; lat?: number; lon?: number; limit?: number; lang?: string; signal?: AbortSignal } = {},
): Promise<MeteorPlaceSearchResponse> {
  const params = new URLSearchParams()
  params.set('q', q.trim())
  params.set('lang', opts.lang ?? currentLanguage())
  params.set('limit', String(opts.limit ?? 6))
  if (opts.city?.trim()) params.set('city', opts.city.trim())
  if (typeof opts.lat === 'number' && Number.isFinite(opts.lat)) params.set('lat', String(round6(opts.lat)))
  if (typeof opts.lon === 'number' && Number.isFinite(opts.lon)) params.set('lon', String(round6(opts.lon)))
  return request<MeteorPlaceSearchResponse>('GET', `/api/meteor/places/search?${params.toString()}`, undefined, true, {
    signal: opts.signal,
  })
}

export async function reverseMeteorPlace(lat: number, lon: number, lang = currentLanguage()): Promise<MapResult | null> {
  const params = new URLSearchParams({ lat: String(round6(lat)), lon: String(round6(lon)), lang })
  const res = await request<{ result: MapResult | null }>('GET', `/api/meteor/places/reverse?${params.toString()}`)
  return res?.result ?? null
}

// ---- Chinese region gazetteer & history context disambiguation ----

interface RegionEntry {
  key: string
  city: string
  lat: number
  lon: number
  isDistrict?: boolean
}

const CHINA_REGIONS: readonly RegionEntry[] = [
  { key: '郫都区', city: '成都', lat: 30.808, lon: 103.887, isDistrict: true },
  { key: '郫都', city: '成都', lat: 30.808, lon: 103.887, isDistrict: true },
  { key: '犀浦', city: '成都', lat: 30.76, lon: 103.972, isDistrict: true },
  { key: '武侯区', city: '成都', lat: 30.642, lon: 104.043, isDistrict: true },
  { key: '锦江区', city: '成都', lat: 30.656, lon: 104.083, isDistrict: true },
  { key: '成华区', city: '成都', lat: 30.66, lon: 104.101, isDistrict: true },
  { key: '双流区', city: '成都', lat: 30.574, lon: 103.923, isDistrict: true },
  { key: '洪山区', city: '武汉', lat: 30.5, lon: 114.343, isDistrict: true },
  { key: '武昌区', city: '武汉', lat: 30.553, lon: 114.316, isDistrict: true },
  { key: '江汉区', city: '武汉', lat: 30.601, lon: 114.271, isDistrict: true },
  { key: '海淀区', city: '北京', lat: 39.959, lon: 116.298, isDistrict: true },
  { key: '朝阳区', city: '北京', lat: 39.921, lon: 116.443, isDistrict: true },
  { key: '浦东新区', city: '上海', lat: 31.221, lon: 121.544, isDistrict: true },
  { key: '徐汇区', city: '上海', lat: 31.188, lon: 121.436, isDistrict: true },
  { key: '南山区', city: '深圳', lat: 22.533, lon: 113.93, isDistrict: true },
  { key: '福田区', city: '深圳', lat: 22.522, lon: 114.055, isDistrict: true },
  { key: '天河区', city: '广州', lat: 23.125, lon: 113.361, isDistrict: true },
  { key: '西湖区', city: '杭州', lat: 30.259, lon: 120.13, isDistrict: true },
  { key: '余杭区', city: '杭州', lat: 30.419, lon: 120.299, isDistrict: true },
  { key: '鼓楼区', city: '南京', lat: 32.066, lon: 118.77, isDistrict: true },
  { key: '沙坪坝', city: '重庆', lat: 29.541, lon: 106.457, isDistrict: true },
  { key: '雁塔区', city: '西安', lat: 34.222, lon: 108.948, isDistrict: true },
  { key: '岳麓区', city: '长沙', lat: 28.228, lon: 112.931, isDistrict: true },
  { key: '成都', city: '成都', lat: 30.658, lon: 104.066 },
  { key: '武汉', city: '武汉', lat: 30.593, lon: 114.305 },
  { key: '北京', city: '北京', lat: 39.904, lon: 116.407 },
  { key: '上海', city: '上海', lat: 31.23, lon: 121.474 },
  { key: '广州', city: '广州', lat: 23.129, lon: 113.264 },
  { key: '深圳', city: '深圳', lat: 22.543, lon: 114.058 },
  { key: '杭州', city: '杭州', lat: 30.274, lon: 120.155 },
  { key: '南京', city: '南京', lat: 32.06, lon: 118.797 },
  { key: '重庆', city: '重庆', lat: 29.563, lon: 106.552 },
  { key: '西安', city: '西安', lat: 34.342, lon: 108.94 },
  { key: '长沙', city: '长沙', lat: 28.228, lon: 112.939 },
  { key: '苏州', city: '苏州', lat: 31.299, lon: 120.585 },
  { key: '天津', city: '天津', lat: 39.084, lon: 117.2 },
  { key: '厦门', city: '厦门', lat: 24.479, lon: 118.089 },
  { key: '青岛', city: '青岛', lat: 36.067, lon: 120.383 },
  { key: '郑州', city: '郑州', lat: 34.747, lon: 113.625 },
  { key: '合肥', city: '合肥', lat: 31.821, lon: 117.227 },
  { key: '福州', city: '福州', lat: 26.075, lon: 119.296 },
  { key: '昆明', city: '昆明', lat: 24.88, lon: 102.833 },
  { key: '大连', city: '大连', lat: 38.914, lon: 121.615 },
  { key: '沈阳', city: '沈阳', lat: 41.806, lon: 123.432 },
  { key: '哈尔滨', city: '哈尔滨', lat: 45.804, lon: 126.535 },
  { key: '济南', city: '济南', lat: 36.651, lon: 117.12 },
]

function plain(value: unknown): string {
  return typeof value === 'string' && !value.startsWith(PREFIX) ? value.trim() : ''
}

function approxKm(a: Geo, b: Geo): number {
  const dLat = (a.lat - b.lat) * 111.32
  const dLon = (a.lon - b.lon) * 111.32 * Math.cos(((a.lat + b.lat) * Math.PI) / 360)
  return Math.hypot(dLat, dLon)
}

function nearestRegion(geo: Geo): RegionEntry | undefined {
  let best: { entry: RegionEntry; km: number } | undefined
  for (const entry of CHINA_REGIONS) {
    const km = approxKm(geo, entry)
    if (km <= (entry.isDistrict ? 20 : 45) && (!best || km < best.km)) best = { entry, km }
  }
  return best?.entry
}

function matchRegionsInText(text: string): RegionEntry[] {
  if (!text) return []
  const found: RegionEntry[] = []
  const seenCities = new Set<string>()
  for (const entry of CHINA_REGIONS) {
    if (text.includes(entry.key) && !seenCities.has(entry.key)) {
      seenCities.add(entry.key)
      found.push(entry)
    }
  }
  return found
}

export interface InferredLocationContext {
  /** Keep draft location resolution local while sharing is restricted. */
  disableRemote?: boolean
  recentCities: string[]
  recentCity?: string
  recentCoords?: Geo
  frequentArea: string
  frequentCity?: string
  frequentCoords?: Geo
  savedPlaces: string[]
}

export function toServerLocationContext(ctx: InferredLocationContext): {
  recentCities?: string[]
  frequentArea?: string
  savedPlaces?: string[]
} | undefined {
  if (!ctx.recentCities.length && !ctx.frequentArea && !ctx.savedPlaces.length) return undefined
  return {
    ...(ctx.recentCities.length ? { recentCities: ctx.recentCities.slice(0, 6) } : {}),
    ...(ctx.frequentArea ? { frequentArea: ctx.frequentArea.slice(0, 64) } : {}),
    ...(ctx.savedPlaces.length ? { savedPlaces: ctx.savedPlaces.slice(0, 16) } : {}),
  }
}

export interface NoteContextLike {
  title?: string
  content?: string
  body?: string
  day?: string | null
  updated_at?: number
  deleted_at?: number | null
}

export function inferLocationContext(
  tasks: readonly Task[],
  places: readonly Place[],
  notes: readonly NoteContextLike[] = [],
  targetDate?: string,
  today = logicalToday(),
): InferredLocationContext {
  const anchor = targetDate && /^\d{4}-\d\d-\d\d$/.test(targetDate) ? targetDate : today
  const recentMin = addDaysISO(anchor, -3)
  const recentMax = addDaysISO(anchor, 2)
  const freqMin = addDaysISO(today, -30)

  const recentHits: Array<{ city: string; delta: number; coords: Geo; boost: number }> = []
  const areaCounts = new Map<string, { label: string; city: string; score: number; coords: Geo }>()

  const bumpArea = (entry: RegionEntry, weight: number, coords?: Geo) => {
    const label = entry.isDistrict ? `${entry.city}${entry.key}` : entry.city
    const cur = areaCounts.get(label)
    if (cur) cur.score += weight
    else areaCounts.set(label, { label, city: entry.city, score: weight, coords: coords ?? { lat: entry.lat, lon: entry.lon } })
  }

  const savedPlaces: string[] = []
  for (const place of places) {
    if (place.deleted_at || placeEncrypted(place)) continue
    const name = plain(place.name)
    const addr = plain(place.address)
    if (name && savedPlaces.length < 16) savedPlaces.push(name)
    const g = geoOf(place)
    const coords = g && g !== 'encrypted' ? g : undefined
    const matched = matchRegionsInText(`${name} ${addr}`)
    if (matched.length) {
      bumpArea(matched[0], 3, coords)
    } else if (coords) {
      const reg = nearestRegion(coords)
      if (reg) bumpArea(reg, 2.5, coords)
    }
  }

  for (const task of tasks) {
    if (task.deleted_at) continue
    const title = plain(task.title)
    const desc = plain(task.description)
    const loc = locationOf(task)
    const locObj = loc && loc !== 'encrypted' ? loc : null
    const locText = locObj ? `${locObj.name ?? ''} ${locObj.address ?? ''}` : ''
    const combined = `${title} ${desc} ${locText}`.trim()
    if (!combined && !locObj?.lat) continue

    const taskDate = task.due?.date || (task.completed_at ? new Date(task.completed_at).toISOString().slice(0, 10) : '')
    const coords = typeof locObj?.lat === 'number' && typeof locObj?.lon === 'number'
      ? { lat: locObj.lat, lon: locObj.lon }
      : undefined
    const regions = matchRegionsInText(combined)
    if (!regions.length && coords) {
      const reg = nearestRegion(coords)
      if (reg) regions.push(reg)
    }
    if (!regions.length) continue

    if (!taskDate || taskDate >= freqMin) {
      bumpArea(regions[0], 1, coords)
    }
    if (taskDate && taskDate >= recentMin && taskDate <= recentMax) {
      const dayDiff = Math.abs((Date.parse(`${anchor}T00:00Z`) - Date.parse(`${taskDate}T00:00Z`)) / 86_400_000)
      const travelBoost = /去|到|飞|出差|高铁|航班|抵达|入住|酒店/.test(combined) ? 2 : 1
      const top = regions[0]
      recentHits.push({
        city: top.city,
        delta: dayDiff,
        coords: coords ?? { lat: top.lat, lon: top.lon },
        boost: travelBoost,
      })
    }
  }

  for (const note of notes) {
    if (note.deleted_at) continue
    const combined = `${plain(note.title)} ${plain(note.content ?? note.body)}`.slice(0, 600)
    if (!combined) continue
    const regions = matchRegionsInText(combined)
    if (!regions.length) continue
    const noteDate = note.day && /^\d{4}-\d\d-\d\d$/.test(note.day)
      ? note.day
      : typeof note.updated_at === 'number'
        ? new Date(note.updated_at).toISOString().slice(0, 10)
        : ''
    if (!noteDate || noteDate >= freqMin) bumpArea(regions[0], 1)
    if (noteDate && noteDate >= recentMin && noteDate <= recentMax) {
      const dayDiff = Math.abs((Date.parse(`${anchor}T00:00Z`) - Date.parse(`${noteDate}T00:00Z`)) / 86_400_000)
      recentHits.push({
        city: regions[0].city,
        delta: dayDiff,
        coords: { lat: regions[0].lat, lon: regions[0].lon },
        boost: 1.5,
      })
    }
  }

  recentHits.sort((a, b) => a.delta - b.delta || b.boost - a.boost)
  const recentCities: string[] = []
  for (const h of recentHits) {
    if (!recentCities.includes(h.city)) recentCities.push(h.city)
  }

  const rankedAreas = [...areaCounts.values()].sort((a, b) => b.score - a.score)
  const topArea = rankedAreas[0]

  return {
    recentCities,
    recentCity: recentCities[0],
    recentCoords: recentHits[0]?.coords,
    frequentArea: topArea?.label ?? '',
    frequentCity: topArea?.city,
    frequentCoords: topArea?.coords,
    savedPlaces,
  }
}

// ---- Local Chinese venue extraction (offline & fallback) ----

const NON_VENUE_WORDS = /^(?:线上|腾讯会议|视频会议|钉钉|飞书|微信|电话|网上|家里|家中|手机上|电脑上|群里|邮箱|邮件|待定|这里|那里|哪儿|哪里|今天|明天|后天|上午|下午|晚上|中午|早上|周末|下周|本周)/
const VENUE_PATTERNS: readonly RegExp[] = [
  /地点(?:是|在|为)?[：:\s]*([\u4e00-\u9fa5A-Za-z0-9·\-（）()]{2,24})/,
  /(?:在|去|到(?:了)?|前往|赴)\s*([\u4e00-\u9fa5A-Za-z0-9·\-（）()]{2,24}?)(?=(?:开会|开组会|组会|上课|听课|见|找|接|送|取|拿|吃|喝|买|办|坐|乘|汇合|集合|碰头|面试|答辩|汇报|报到|体检|看牙|洗牙|看病|锻炼|游泳|健身|跑步|自习|学习|出差|旅游|玩|逛|住|签到|打卡|讨论|参加|出席|[，,。；;！!？?\s]|$))/,
]
const VENUE_SUFFIX = /(?:广场|车站|东站|西站|南站|北站|高铁站|地铁站|机场|航站楼|大学|学院|校区|医院|诊所|大厦|中心|园区|科技园|公园|酒店|宾馆|餐厅|饭店|食堂|咖啡|茶馆|图书馆|体育馆|游泳馆|博物馆|商场|步行街|礼堂|报告厅|会议室|实验室|[路街巷号楼栋区市省馆店站院园场港湾城])$/
const ACTION_ONLY = /^(?:看病|看牙|洗牙|体检|开会|上课|吃饭|游泳|跑步|健身|买菜|取件|取快递|拿快递|报销|休息|睡觉|上班|出差|学习|自习|工作|面试|答辩|汇报|实验室|会议室|办公室|教室|自习室|机房|宿舍|寝室|报告厅|礼堂|食堂|餐厅|健身房|游泳馆|图书馆|医院|公司|学校|单位)$/

// 「调到周三第 4 节」 and 「改到图书馆」 share the same preposition.
// Reject time expressions before considering suffixes and keep looking for a
// real venue later in the same sentence.
const TIME_TARGET = /^(?:了)?(?:(?:下下|下|本|这|上)?个?(?:周|星期|礼拜)[一二三四五六日天末1-7]|第?[0-9零〇一二两三四五六七八九十百]+(?:至|到|[-~])?[0-9零〇一二两三四五六七八九十百]*(?:节|堂|课时|点|时|分|号(?!楼|院|门|线|馆|站|厅|区)|日|月|年|周|天)|[0-9]{4}-[0-9]{2}-[0-9]{2}|后天|大后天|早晨|明早|今晚|明晚)/
const SPECIFIC_DESTINATION = /^(?:学校|公司|图书馆|医院|办公室|会议室|教室|实验室|自习室|报告厅|礼堂|食堂|宿舍)$/

export function extractLocalLocation(rawText: string, savedPlaces: readonly string[] = []): { location: string; locationHint?: string } | null {
  const s = rawText.trim()
  if (!s) return null

  for (const placeName of [...savedPlaces].sort((a, b) => b.length - a.length)) {
    if (placeName.length >= 2 && s.includes(placeName) && !TIME_TARGET.test(placeName)) {
      const regions = matchRegionsInText(s)
      return { location: placeName, ...(regions[0] ? { locationHint: regions[0].city } : {}) }
    }
  }

  for (const re of VENUE_PATTERNS) {
    for (const m of s.matchAll(new RegExp(re, 'g'))) {
      const candidate = m[1].trim().replace(/(?:里|内|那边|附近|旁边)$/, '').replace(/(?:吃饭|吃晚饭|吃午饭|喝咖啡|散步|逛街)$/, '')
      if (candidate.length < 2 || NON_VENUE_WORDS.test(candidate) || TIME_TARGET.test(candidate)) continue
      const explicit = m[0].startsWith('地点') || (SPECIFIC_DESTINATION.test(candidate) && m[0].startsWith('到'))
      if (!explicit && ACTION_ONLY.test(candidate)) continue
      const regions = matchRegionsInText(candidate)
      if (!explicit && !regions.length && !VENUE_SUFFIX.test(candidate) && candidate.length < 3) continue
      const hintRegion = regions[0] ?? matchRegionsInText(s)[0]
      return {
        location: candidate,
        ...(hintRegion ? { locationHint: hintRegion.isDistrict ? `${hintRegion.city}${hintRegion.key}` : hintRegion.city } : {}),
      }
    }
  }
  return null
}

// ---- Candidate ranking & homonym disambiguation ----

export interface RankedLocationCandidate {
  key: string
  name: string
  address: string
  location: TaskLocation
  score: number
  reasonTag: 'saved' | 'hint' | 'recent' | 'frequent' | 'approximate' | 'match'
  reasonParam?: string
  approximate?: boolean
}

export function rankLocationCandidates(
  query: string,
  hint: string | undefined,
  ctx: InferredLocationContext,
  places: readonly Place[],
  remoteResults: readonly MeteorMapResult[],
): RankedLocationCandidate[] {
  const q = query.trim()
  if (!q) return []
  const qLower = q.toLowerCase()
  const out: RankedLocationCandidate[] = []
  const seen = new Set<string>()

  for (const place of places) {
    if (place.deleted_at || placeEncrypted(place)) continue
    const name = plain(place.name)
    const addr = plain(place.address)
    if (!name) continue
    if (!name.toLowerCase().includes(qLower) && !qLower.includes(name.toLowerCase()) && !addr.toLowerCase().includes(qLower)) continue
    const loc = locationFromPlace(place)
    if (!loc) continue
    const dedup = `place:${place.id}`
    seen.add(dedup)
    if (loc.lat !== undefined && loc.lon !== undefined) seen.add(`${loc.lat.toFixed(3)},${loc.lon.toFixed(3)}`)
    out.push({
      key: dedup,
      name,
      address: addr,
      location: loc,
      score: name.toLowerCase() === qLower ? 110 : 88,
      reasonTag: 'saved',
    })
  }

  remoteResults.forEach((r, idx) => {
    const loc = makeLocation(r)
    if (!loc) return
    const coordKey = `${r.lat.toFixed(3)},${r.lon.toFixed(3)}`
    if (seen.has(coordKey)) return
    seen.add(coordKey)

    const hay = `${r.name} ${r.address}`
    let score = Math.max(0, 30 - idx * 3)
    let reasonTag: RankedLocationCandidate['reasonTag'] = 'match'
    let reasonParam: string | undefined

    if (r.name && (r.name.toLowerCase() === qLower || r.name.toLowerCase().startsWith(qLower))) {
      score += 16
    }

    if (hint && hay.includes(hint.replace(/市|区$/, ''))) {
      score += 48
      reasonTag = 'hint'
      reasonParam = hint
    } else if (
      ctx.recentCity &&
      (hay.includes(ctx.recentCity) || (ctx.recentCoords && approxKm({ lat: r.lat, lon: r.lon }, ctx.recentCoords) <= 45))
    ) {
      score += 40
      reasonTag = 'recent'
      reasonParam = ctx.recentCity
    } else if (
      ctx.frequentArea &&
      ((ctx.frequentCity && hay.includes(ctx.frequentCity)) ||
        hay.includes(ctx.frequentArea) ||
        (ctx.frequentCoords && approxKm({ lat: r.lat, lon: r.lon }, ctx.frequentCoords) <= 35))
    ) {
      score += 28
      reasonTag = 'frequent'
      reasonParam = ctx.frequentArea
    }

    if (r.approximate) {
      reasonTag = 'approximate'
      reasonParam = undefined
    }

    out.push({
      key: `remote:${idx}:${coordKey}`,
      name: r.name || q,
      address: r.address || '',
      location: loc,
      score,
      reasonTag,
      reasonParam,
      ...(r.approximate ? { approximate: true } : {}),
    })
  })

  out.sort((a, b) => b.score - a.score)
  return out
}
