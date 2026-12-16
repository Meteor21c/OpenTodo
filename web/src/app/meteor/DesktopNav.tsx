import * as words from './messages'
import { useMemo, useState, type ReactNode } from 'react'
import { categoryColor, monthDays, moveMonth, weekNames } from '../../lib/meteorAgenda'
import type { Label, Task, User } from '../../lib/types'
import { inToday } from '../../lib/views'
import { Icon } from '../../ui'

type Mode = 'day' | 'month' | 'list'
type Props = {
  user: User; labels: Label[]; tasks: Task[]; selectedLabel?: string; mode: Mode; today: string; day: string
  marked: Set<string>; go: (mode: Mode, day: string, label?: string) => void
  full: boolean; showFull: (on: boolean) => void; navigation: ReactNode
  profile: () => void; search: () => void
  folded: boolean; toggle: () => void
}
const items = [['day', words.day, 'calendar-check'], ['month', words.month, 'calendar-days'], ['list', words.list, 'list']] as const

// Paging the small calendar only browses. Choosing a date updates the agenda.
function MiniMonth({ day, today, marked, go }: Pick<Props, 'day' | 'today' | 'marked' | 'go'>) {
  const [month, setMonth] = useState(day)
  const dates = monthDays(month)
  return <section className="mt-mini-cal" aria-label={words.miniCalendar}>
    <div className="mt-cal-head">
      <strong>{month.slice(0, 4)}年{Number(month.slice(5, 7))}月</strong>
      <button aria-label={words.miniPrevious} onClick={() => setMonth(moveMonth(month, -1))}><Icon name="chevron-left" size={16} /></button>
      <button aria-label={words.miniNext} onClick={() => setMonth(moveMonth(month, 1))}><Icon name="chevron-right" size={16} /></button>
    </div>
    <div className="mt-cal-grid">{weekNames.map(n => <small key={n}>{n}</small>)}
      {dates.map(date => <button key={date} className={date.slice(0, 7) !== month.slice(0, 7) ? 'mt-out' : ''}
        aria-label={date + (marked.has(date) ? ' 有安排' : '')} aria-pressed={date === day}
        aria-current={date === today ? 'date' : undefined} onClick={() => { setMonth(date); go('day', date) }}>
        <span>{Number(date.slice(8))}</span>{marked.has(date) && <i />}
      </button>)}
    </div>
  </section>
}

export default function DesktopNav({ user, labels, tasks, selectedLabel, mode, today, day, marked, go, full, showFull,
  navigation, profile, search, folded, toggle }: Props) {
  const counts = useMemo(() => {
    const totals = new Map<string, number>()
    let due = 0
    for (const task of tasks) {
      if (task.completed_at) continue
      if (inToday(task, today)) due++
      for (const id of task.labels) totals.set(id, (totals.get(id) ?? 0) + 1)
    }
    return { due, totals }
  }, [tasks, today])
  const account = user.name || user.email
  if (full) return <aside id="sidebar" className="mt-full-sidebar" data-sidebar="">
    <button className="mt-side-back" onClick={() => showFull(false)}><Icon name="chevron-left" />{words.returnHome}</button>
    <div className="mt-native-navigation">{navigation}</div>
  </aside>
  return <aside className="mt-sider" id="sidebar" data-sidebar="" aria-label={words.brand}>
    <div className="mt-brand">
      <span className="mt-mark" aria-hidden="true"><Icon name="sparkles" size={20} /></span>
      <strong>{words.brand}</strong>
      <button className="mt-fold" onClick={toggle} aria-label={folded ? words.expand : words.collapse}>
        <Icon name={folded ? 'panel-left-open' : 'panel-left-close'} size={18} /></button>
    </div>
    <nav aria-label={words.navigation}>{items.map(([id, text, icon]) =>
      <button key={id} title={text} aria-label={text} aria-current={id === mode && !selectedLabel ? 'page' : undefined}
        className="mt-sidenav" onClick={() => go(id, id === 'day' ? today : day)}>
        <Icon name={icon} size={18} /><span>{text}</span>
        {id === 'day' && counts.due > 0 && <b>{counts.due}</b>}
      </button>)}
      <button className="mt-sidenav" title={words.searchTasks} aria-label={words.searchTasks} onClick={search}><Icon name="search" size={18} /><span>{words.search}</span></button>
      <button className="mt-sidenav" title={words.allFeatures} aria-label={words.allFeatures} onClick={() => showFull(true)}><Icon name="layers" size={18} /><span>{words.allFeatures}</span></button>
    </nav>
    {labels.length > 0 && <section className="mt-categories" aria-label={words.labels}>
      <h2>{words.labels}</h2>
      <div className="mt-cat-scroll">{labels.map(l => <button className="mt-cat" key={l.id} aria-pressed={l.id === selectedLabel}
        onClick={() => go('list', day, selectedLabel === l.id ? undefined : l.id)}>
        <i style={{ background: categoryColor(l.name) }} /><span>{l.name}</span><b>{counts.totals.get(l.id) ?? 0}</b>
      </button>)}</div>
    </section>}
    <MiniMonth key={day} day={day} today={today} marked={marked} go={go} />
    <button className="mt-account" title={words.profile} aria-label={words.profile} onClick={profile}>
      <span className="mt-avatar">{[...account][0]?.toUpperCase()}</span><strong>{account}</strong><Icon name="sliders-horizontal" size={16} />
    </button>
  </aside>
}
