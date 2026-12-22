import { useEffect, useMemo } from 'react'
import { assignedToSomeoneElse, withoutArchived } from '../../lib/dayLists'
import { useLiveTasks } from '../../lib/liveTasks'
import { useMembershipMapOrLoading, useProjectsLoaded, useUserPrefsRow } from '../../lib/localData'
import { schedule } from '../../lib/meteorAgenda'
import { isMeteorStableBuild } from '../../lib/meteorReminderFilter'
import { meteorSelection } from '../../lib/meteorRequest'
import { readTaskOpen } from '../../lib/userPrefs'
import { setTaskSplit } from '../panel'
import { useToday, useViewerZone } from '../useViews'

export function useAgenda(userId: string) {
  const tasks = useLiveTasks(), projects = useProjectsLoaded(), memberships = useMembershipMapOrLoading()
  const selected = meteorSelection.use(), today = useToday(), zone = useViewerZone()
  const day = selected.day ?? today
  const visible = useMemo(() => tasks && projects ? withoutArchived(tasks, projects).filter(t => !t.skipped && !t.deleted_at) : [], [tasks, projects])
  const personal = useMemo(() => visible.filter(t => !assignedToSomeoneElse(t, userId)), [visible, userId])
  const agenda = useMemo(() => schedule(personal, day, today, zone, false), [personal, day, today, zone])
  return { ...agenda, selected, today, day, zone, visible, personal, projects, memberships, loaded: !!tasks && !!projects && !!memberships }
}

// The agenda and both overviews use the same default as the detail selector.
export function useAgendaPanel(desktop: boolean) {
  const choice = readTaskOpen(useUserPrefsRow())
  useEffect(() => {
    if (!isMeteorStableBuild() && desktop && choice === 'panel') return setTaskSplit(true)
  }, [desktop, choice])
}
