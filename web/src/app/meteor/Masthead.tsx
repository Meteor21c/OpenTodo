import type { ReactNode } from 'react'
import { Icon, PAGE_FRAME, PageHeader } from '../../ui'
import * as words from './messages'
import dawn from './dawn.svg?inline'

type Props = {
  title: string; sky: boolean; desktop: boolean; meta: ReactNode
  onMenu: () => void; onSearch: () => void; today?: () => void; children?: ReactNode
}

// Keep the shared heading and its focus target. The date and tools live in
// the artwork on phones as well as desktop, even without the shell's top bar.
export function Masthead({ title, sky, desktop, meta, onMenu, onSearch, today, children }: Props) {
  return <div className={PAGE_FRAME + ' mt-mast'}>
    <div className="mt-backdrop">{sky && <img className="mt-land" src={dawn} alt="" />}</div>
    <div className="mt-intro">
      <div><PageHeader kind="day" title={title} sticky={false} />{meta}</div>
      <div className="mt-tools">
        {today && <button className="mt-today" onClick={today}>{words.day}</button>}
        <button className="mt-glass" aria-label={words.searchTasks} onClick={onSearch}><Icon name="search" size={18} /></button>
        {!desktop && <button className="mt-glass" aria-label={words.openMenu} onClick={onMenu}><Icon name="menu" size={19} /></button>}
      </div>
    </div>
    {children}
  </div>
}
