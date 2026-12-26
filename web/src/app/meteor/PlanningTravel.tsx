import { planning as memoryCopy } from './memoryCopy'
import { matchingRules, type ScheduleMemory } from '../../lib/meteorMemoryRules'
import { useMemo, useState } from 'react'
import { instantToLocalDue } from '../../lib/dates'
import { useEncryption } from '../../lib/e2ee'
import { composing } from '../../lib/composeKey'
import { useMapsOn } from '../../lib/locations'
import { namedPoint, placePoint, planTrips, tripTiming, type TravelPoint, type Trip } from '../../lib/meteorTravel'
import type { Place, Task } from '../../lib/types'
import type { CaptureTask } from '../../meteor/parse'
import { Icon } from '../../ui'
import { useTravelData, useTravelPoint, type Forecast, type Route } from './travelQueries'
import './PlanningTravel.css'

const copy = {
  title: '天气与行程', mode: '交通方式', walking: '步行', driving: '打车', walkRoute: '步行路线', carRoute: '驾车路线',
  origin: '出发地', destination: '目的地', weather: '天气', start: '起点', same: '两场在同一地点',
  stop: '停止', retry: '重新查询', skip: '跳过', use: '使用', later: '临近日期再查天气',
  chooseOrigin: '从哪里出发？', placeHint: '输入地点或地址', replace: '更换出发地', add: '添加出发地',
  skipRoute: '跳过路线', skipDest: '跳过此地点', restoreDest: '重新选择目的地', undo: '撤销改期',
  ends: '预计结束', unknown: '结束待定', limited: '本次展示前 3 段行程。',
  pending: (name: string) => `正在查询${name}…`, unconfigured: (name: string) => `尚未配置个人高德服务，${name}未核实`,
  failed: (name: string, stopped: boolean) => stopped ? `${name}查询已停止` : `${name}未核实`,
  which: (name: string, count: number) => count ? `哪个是${name}？` : `${name}未找到，请核对地点`,
  margin: (label: string, min: number) => min < 0 ? `${label}预计迟到 ${-min} 分钟` : `${label}抵达后还剩 ${min} 分钟`,
  arrival: (time: string, car: boolean) => `预计 ${time} 到达，${car ? '未计等车及进楼时间' : '建议另留 5 分钟进楼'}。`,
  leaveBy: (time: string, unknown: boolean, extra: number) => `${unknown ? '上一场结束时间未知。' : ''}预留 ${5 + extra} 分钟，建议 ${time} 前出发。`,
  forecast: (w: Forecast) => `${w.area} · ${w.date.slice(5)} 白天${w.day} ${w.dayTemp}°，夜间${w.night} ${w.nightTemp}°`,
  published: (time: string) => {
    const at = instantToLocalDue(Date.parse(time), 'Asia/Shanghai')
    return `高德日预报 · 北京时间 ${at.date.slice(5)} ${at.time} 发布`
  },
  checked: (time: string) => `高德路线估时 · ${time} 查询，未预测未来路况`, end: (time: string) => ` · 预计 ${time} 结束`,
  applied: (from: string, to: string, fixed: boolean) => `草稿已调整 · ${from.slice(11)} → ${to.slice(11)}${fixed ? ' · 固定提醒不变' : ''}`,
  delay: (due: string) => `推迟到 ${due.slice(11)}`, minutes: (n: number) => ` ${n} 分钟`,
}

type Common = { rules?: ScheduleMemory[]; drafts: readonly CaptureTask[]; places: readonly Place[]; zone: string; onChange?: (index: number, next: CaptureTask) => void }
type Props = Common & { existing: readonly Task[]; text: string; range?: { from: string; to: string } }
type LoadState = { pending: boolean; stopped: boolean; error?: string; cancel: () => void; retry: () => void }

function QueryStatus({ query, name }: { query: LoadState; name: string }) {
  if (query.pending) return <span role="status">{copy.pending(name)} <button type="button" onClick={query.cancel}>{copy.stop}</button></span>
  if (query.error === 'outside_forecast') return <span>{copy.later}</span>
  if (query.error === 'maps_key_required') return <span>{copy.unconfigured(name)}</span>
  if (query.error || query.stopped) return <span role="status">{copy.failed(name, query.stopped)} <button type="button" onClick={query.retry}>{copy.retry}</button></span>
  return null
}

function Choices({ query, name, choose }: { query: ReturnType<typeof useTravelPoint>; name: string; choose: (point: TravelPoint) => void }) {
  if (query.resolved?.point || !query.resolved) return null
  if (!query.value) return <QueryStatus query={query} name={name} />
  return <div className="mt-trip-choices">
    <span>{copy.which(name, query.matches.length)}</span>
    {query.matches.map((p, i) => <button type="button" key={i} onClick={() => choose({ label: p.name || p.address, point: { lat: p.lat, lon: p.lon } })}>
      {p.name} <small>{p.address}</small>
    </button>)}
  </div>
}

function OriginPicker({ places, choose, skip }: { places: readonly Place[]; choose: (p: TravelPoint) => void; skip: () => void }) {
  const [text, setText] = useState('')
  function submit() { const point = namedPoint(text, places); if (point) choose(point) }
  return <div className="mt-trip-choices">
    <strong>{copy.chooseOrigin}</strong>
    <div className="mt-trip-actions">
      <input aria-label={copy.origin} placeholder={copy.placeHint} maxLength={120} value={text} onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (composing(e)) return; if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); submit() } }} />
      <button type="button" disabled={!text.trim()} onClick={submit}>{copy.use}</button>
      <button type="button" onClick={skip}>{copy.skip}</button>
    </div>
    <div className="mt-trip-actions">{places.map(placePoint).filter((p): p is TravelPoint => !!p).slice(0, 5).map((p, i) =>
      <button type="button" key={i} onClick={() => choose(p)}>{p.label}</button>)}</div>
  </div>
}

function TripCard({ rules, trip, places, zone, onChange, drafts }: Common & { trip: Trip }) {
  const { slot, previous, day } = trip
  const draft = slot.index === undefined ? undefined : drafts[slot.index]
  const [corrected, setCorrected] = useState<TravelPoint>()
  const [picked, setPicked] = useState<TravelPoint>()
  const [editing, setEditing] = useState(false)
  const [skip, setSkip] = useState(false)
  const [mode, setMode] = useState<Route['mode']>('walking')
  const [undo, setUndo] = useState<{ from: string; to: string }>()
  const [dismissed, setDismissed] = useState(false)
  const dest = useTravelPoint(dismissed ? undefined : picked || trip.dest)
  const origin = useTravelPoint(skip || dismissed ? undefined : corrected || trip.origin)
  const a = origin.resolved?.point, b = dest.resolved?.point
  const same = a && b && a.lat === b.lat && a.lon === b.lon
  const route = !same && a && b && { origin: a, destination: b }
  const weather = useTravelData<Forecast>('weather', b && { destination: b, date: day })
  const walk = useTravelData<Route>('route', route && { ...route, mode: 'walking' }, previous?.end)
  const car = useTravelData<Route>('route', route && { ...route, mode: 'driving' }, previous?.end)
  const selected = mode === 'walking' ? walk : car
  const label = copy[mode]
  const time = (ms: number) => {
    const d = instantToLocalDue(ms, zone)
    return d.date === slot.due.slice(0, 10) ? d.time! : `${d.date.slice(5)} ${d.time}`
  }
  const extra = draft?.shared ? 0 : matchingRules(rules ?? [], day, '通勤', '').find(r => r.kind === 'buffer')?.minutes ?? 0
  const timing = selected.value && tripTiming(trip, selected.value.minutes, zone, draft, extra)
  const margin = timing?.margin
  const late = margin !== undefined && margin < 0
  const start = origin.resolved, end = dest.resolved
  const w = weather.value
  const showUndo = !!undo && draft?.due === undo.to && !draft.fixedDate && !draft.recurrence && !draft.shared
  const choose = (p: TravelPoint) => { setCorrected(p); setEditing(false); setSkip(false) }
  const skipRoute = () => { setSkip(true); setEditing(false) }
  function change(due?: string, restore = false) {
    if (!draft || !due || !onChange || slot.index === undefined || draft.fixedDate || draft.recurrence || draft.shared || draft.relative) return
    setUndo(restore ? undefined : { from: draft.due, to: due })
    onChange(slot.index, { ...draft, due })
  }
  if (dismissed) return <div className="mt-trip-actions"><button type="button" onClick={() => setDismissed(false)}>{copy.restoreDest}</button></div>
  return <article className="mt-trip" aria-label={copy.title}>
    <div aria-live="polite" className="mt-trip-summary">
      <strong className={late ? 'is-late' : ''}>{margin !== undefined
        ? copy.margin(label, margin)
        : same ? copy.same : `${day.slice(5)} · ${end?.label}`}</strong>
      {!!extra && timing && <span>{memoryCopy.buffer(extra)}</span>}
      {timing?.arrival !== undefined && <span>{copy.arrival(time(timing.arrival), mode === 'driving')}</span>}
      {timing && !previous?.end && <span>{copy.leaveBy(time(timing.leaveBy), !!previous, extra)}</span>}
    </div>
    <Choices query={dest} name={copy.destination} choose={setPicked} />
    {!b && <button type="button" onClick={() => setDismissed(true)}>{copy.skipDest}</button>}
    {b && <div className="mt-trip-weather">
      {w ? <><span>{copy.forecast(w)}</span>
        <small>{copy.published(w.reportedAt)}</small></> : <QueryStatus name={copy.weather} query={weather} />}
    </div>}
    {start && <div className="mt-trip-line">
      <div><b>{previous?.end ? time(previous.end) : copy.start}</b><span>{previous && <>{previous.title} · {previous.end ? copy.ends : copy.unknown}<br /></>}<Icon name="map-pin" size={13} /> {start.label}</span></div>
      <div><b>{slot.due.slice(11)}</b><span>{slot.title}{slot.end && copy.end(time(slot.end))}<br /><Icon name="map-pin" size={13} /> {end?.label}</span></div>
    </div>}
    <Choices query={origin} name={copy.origin} choose={choose} />
    {route && <>
      <div className="mt-trip-actions" role="group" aria-label={copy.mode}>
        <button type="button" aria-pressed={mode === 'walking'} onClick={() => setMode('walking')}>{copy.walking}{walk.value && copy.minutes(walk.value.minutes)}</button>
        <button type="button" aria-pressed={mode === 'driving'} onClick={() => setMode('driving')}>{copy.driving}{car.value && copy.minutes(car.value.minutes)}</button>
      </div>
      <QueryStatus name={copy.walkRoute} query={walk} /><QueryStatus name={copy.carRoute} query={car} />
    </>}
    {showUndo && <span>{copy.applied(undo.from, undo.to, !!draft.reminderAt)}</span>}
    {slot.start !== 0 && (editing || (!start && !skip && trip.askOrigin)) ? <OriginPicker places={places} choose={choose} skip={skipRoute} /> :
      <div className="mt-trip-actions">
        {timing?.suggested && onChange && <button type="button" className="mt-trip-apply" onClick={() => change(timing.suggested)}>{copy.delay(timing.suggested)}</button>}
        {showUndo && onChange && <button type="button" onClick={() => change(undo.from, true)}><Icon name="undo-2" size={14} /> {copy.undo}</button>}
        {slot.start !== 0 && <button type="button" onClick={() => setEditing(true)}>{start ? copy.replace : copy.add}</button>}
        {start && !a && <button type="button" onClick={skipRoute}>{copy.skipRoute}</button>}
      </div>}
    {selected.value && <small>{copy.checked(time(Date.parse(selected.value.checkedAt)))}</small>}
  </article>
}

export function PlanningTravel({ rules, drafts, existing, places, onChange, zone, text, range }: Props) {
  const mapsOn = useMapsOn()
  const enc = useEncryption()
  const trips = useMemo(() => planTrips(drafts, existing, places, zone, text, range), [drafts, existing, places, zone, text, range])
  if (!mapsOn || enc.enabled || enc.recordMissing || enc.migration || !trips.length) return null
  return <div className="mt-trips">{trips.length > 3 && <small>{copy.limited}</small>}{trips.slice(0, 3).map(trip => <TripCard
    key={JSON.stringify([trip.slot.index, trip.slot.task?.id, trip.day, trip.origin, trip.dest])}
    rules={rules} trip={trip} drafts={drafts} places={places} zone={zone} onChange={onChange} />)}
  </div>
}
