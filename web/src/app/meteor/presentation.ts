import { meteorDesktopBuild, meteorPhoneBuild } from '../../lib/meteorRequest'
import { DESKTOP_HEADER_QUERY, useMediaQuery } from '../../ui'
import { useFrameState } from '../nativeFrame'

// The colour provider, links, navigation and Settings must agree even when
// a native host takes over the sidebar or the window crosses a breakpoint.
export function useMeteorPresentation() {
  const phoneUi = !useMediaQuery(DESKTOP_HEADER_QUERY)
  const framed = useFrameState()
  const available = phoneUi ? meteorPhoneBuild() : meteorDesktopBuild()
  return { phoneUi, framed, meteor: available && !framed.hosted && !framed.sidebar }
}
