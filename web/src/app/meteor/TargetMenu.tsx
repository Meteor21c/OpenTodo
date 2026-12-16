import { useId, useState, type KeyboardEvent } from 'react'
import { composing } from '../../lib/composeKey'
import { Icon } from '../../ui'
import type { Destination } from '../../lib/meteorReview'
import { targetQuery, type Target } from './targets'
import * as words from './messages'

type Targets = { projects: Target[]; labels: Target[] }
function Description({ item }: { item: Target }) {
  return <>
    <Icon name={item.patch.assigneeId ? 'user-check' : item.patch.shared ? 'users' : item.patch.label ? 'tag' : 'folder'} size={17} />
    <strong>{item.name}</strong><small>{item.hint}</small>
  </>
}

export function TargetList({ targets, select }: { targets: Targets; select: (t: Target) => void }) {
  return <>
    <p className="mt-note">{words.batchHint}</p>
    {[targets.projects, targets.labels].map((items, i) => !!items.length &&
      <div className="mt-options" key={i}>{items.map(t =>
        <button key={t.key} className="mt-option mt-target" onClick={() => select(t)}><Description item={t} /></button>)}</div>)}
  </>
}

export function useTargetMenu(text: string, targets: Targets, choose: (rest: string, patch: Destination) => void) {
  const [focused, setFocused] = useState(false)
  const [hidden, setHidden] = useState<string | null>(null)
  const [index, setIndex] = useState(-1)
  const id = useId()
  const query = focused && hidden !== text ? targetQuery(text) : null
  const items = query ? (query.tag ? targets.labels : targets.projects)
    .filter(t => t.name.toLocaleLowerCase().includes(query.query.toLocaleLowerCase())).slice(0, 8) : []
  const current = items[index]
  function apply(item: Target) {
    if (query) choose(query.rest, item.patch)
    setIndex(-1)
  }
  function handle(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (composing(e)) return false
    if (!items.length || e.shiftKey) return false
    if (e.key === 'Escape') setHidden(text)
    else if (e.key === 'Enter' && current) apply(current)
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const next = e.key === 'ArrowDown' ? (index + 1) % items.length : (index <= 0 ? items.length : index) - 1
      setIndex(next)
      document.getElementById(id + next)?.scrollIntoView({ block: 'nearest' })
    } else return false
    e.preventDefault()
    e.stopPropagation()
    return true
  }
  const menu = items.length > 0 && <div className="mt-suggest" id={id} role="listbox" aria-label={words.placeEntry}>
    {items.map((item, i) => <button key={item.key} id={id + i} className="mt-target" role="option"
      aria-selected={i === index} tabIndex={-1} onMouseDown={e => e.preventDefault()} onClick={() => apply(item)}>
      <Description item={item} />
    </button>)}
  </div>
  return { menu, handle, field: {
    onFocus: () => setFocused(true), onBlur: () => { setFocused(false); setIndex(-1) },
    onInput: () => { setHidden(null); setIndex(-1) },
    'aria-controls': items.length ? id : undefined, 'aria-activedescendant': current ? id + index : undefined,
  } }
}
