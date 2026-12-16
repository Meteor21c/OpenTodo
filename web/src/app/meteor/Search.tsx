import { useRef, type ReactNode } from 'react'
import { composing } from '../../lib/composeKey'
import { ComboboxField, ComboboxList, Dialog, Icon, Kbd, type ComboboxState } from '../../ui'
import { KIND_ICON, type Entry } from '../palette/entries'
import { ShortcutKeys } from '../palette/BarParts'
import { Snippet, type PaletteNotes } from '../palette/notesSection'
import type { ContentScope } from './searchResults'
import * as words from './messages'
import './search.css'

type Scope = ContentScope | 'commands'
type Props = {
  state: ComboboxState<Entry>
  scope: Scope
  change: (value: Scope) => void
  notes: PaletteNotes
  onClose: () => void
  onEscape: () => void
  context?: ReactNode
}

export default function MeteorSearch({ state, scope, change, notes, onClose, onEscape, context }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const commands = scope === 'commands'
  const text = !!state.query.trim()
  const label = commands ? words.findCommand : scope === 'all' ? words.findContent : words.search + words.scopes[scope]
  const select = (value: Scope) => {
    state.setActive(0)
    change(value)
    input.current?.focus()
  }
  const clear = () => { state.setQuery(''); input.current?.focus() }
  const clearButton = state.query && <button type="button" className="mt-search-clear" aria-label={words.clearSearch}
    onMouseDown={e => e.preventDefault()} onClick={clear}><span>{words.clearQuery}</span><Icon name="x" size={13} /></button>
  const empty = text ? words.noResults : commands || scope === 'all' ? words.emptySearch : words.noScopeItems[scope]
  return <Dialog title={words.search} label={words.search} onClose={onClose} onEscape={onEscape}
    placement="palette" motion="fade" testId="command-palette" data-meteor-search="">
    <div data-combobox data-palette data-bar-mode-current={commands ? 'commands' : 'search'} data-has-query={text || undefined}
      onKeyDownCapture={e => {
        if (!composing(e) && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation() }
      }}>
      <div className="mt-search-field">
        <ComboboxField state={state} inputRef={input} autoFocus expanded label={label} placeholder={label} look="palette"
          trailing={<>{commands && context}{clearButton}</>} />
        <button type="button" className="mt-search-cancel" onClick={onClose}>{words.cancel}</button>
      </div>
      <div className="mt-search-scopes" role="group" aria-label={words.searchScope}>
        {(Object.keys(words.scopes) as Scope[]).map(value => <button key={value} type="button" data-scope={value}
          aria-pressed={value === scope} onMouseDown={e => e.preventDefault()} onClick={() => select(value)}>
          {value === 'commands' && <Icon name="keyboard" size={16} />}{words.scopes[value]}
        </button>)}
      </div>
      <ComboboxList state={state} look="palette" label={words.search} emptyText={empty}
        renderLeading={e => <span className="mt-search-symbol" data-kind={e.kind}>
          <Icon name={e.icon ?? (e.kind === 'project' ? 'folder' : e.kind === 'task' ? 'calendar-check' : KIND_ICON[e.kind])} size={17} />
        </span>}
        renderSecondary={e => {
          const snippet = text && !commands && notes.snippets.get(e.key)
          return snippet && snippet.length ? <Snippet segments={snippet} lead={e.kind === 'note' ? e.marker : undefined} /> : null
        }}
        renderTrailing={e => e.shortcut ? <ShortcutKeys keys={e.shortcut} /> : null} />
      {!state.options.length && text && !commands && scope !== 'all' &&
        <button className="mt-search-all" onClick={() => select('all')}>{words.searchInAll}</button>}
      <div className="mt-search-keys" aria-hidden="true">
        {state.options.length > 0 && <><span><Icon name="arrow-up" size={13} /><Icon name="arrow-down" size={13} />{words.resultKeys.choose}</span>
          <span><Kbd k="↵" only />{commands ? words.resultKeys.run : words.resultKeys.open}</span></>}
        <span><Kbd k="esc" only />{commands ? words.resultKeys.back : words.resultKeys.close}</span>
      </div>
    </div>
  </Dialog>
}
