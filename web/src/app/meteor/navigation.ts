import * as words from './messages'
import { readCalendarMode } from '../../lib/calendarMode'
import { useFeatures } from '../../lib/features'
import { meteorSelection } from '../../lib/meteorRequest'
import { navigateFromSidebar, type Route } from '../router'

export const destinations = [
  ['today', words.day, 'calendar-check'],
  ['calendar', words.month, 'calendar-days'],
  ['lists', words.list, 'list'],
  ['collaboration', words.collab, 'users'],
] as const

export function useDestinations(route: Route) {
  const on = useFeatures()
  const active = route.view === 'today' ? 'today'
    : ['day', 'week', 'month', 'quarter', 'plan', 'upcoming'].includes(route.view) ? 'calendar'
    : ['assigned', 'waiting', 'feed', 'workspace-activity'].includes(route.view) ? 'collaboration'
    : ['projects', 'project', 'labels', 'label', 'inbox', 'views', 'view', 'filter', 'anytime', 'someday', 'completed', 'trash', 'triage'].includes(route.view) ? 'lists' : null
  function go(id: typeof destinations[number][0]) {
    const date = meteorSelection.get().day ?? undefined
    if (id === 'today') meteorSelection.set({ day: null })
    navigateFromSidebar(id === 'today' ? { view: 'today' }
      : id === 'calendar' ? on('calendar') ? { view: readCalendarMode('month'), date } : { view: 'upcoming' }
      : id === 'lists' ? { view: 'projects', overview: true } : { view: 'assigned', overview: true })
  }
  return { active, go }
}
