import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ErrorText, Icon, Tooltip } from '../../ui'
import { emailSignup as words } from './messages'
import './signupPasswords.css'

interface Props {
  value: string
  onChange: (value: string) => void
  busy?: boolean
}

// Only the original password leaves this pair, including for invitation forms.
export function SignupPasswords({ value, onChange, busy }: Props) {
  const [repeat, setRepeat] = useState('')
  const [attempted, setAttempted] = useState(false)
  const confirmation = useRef<HTMLInputElement>(null)
  const difference = repeat && repeat !== value ? words.mismatch : ''
  const errorId = useId()
  const error = attempted && (repeat ? difference : words.repeatHint)

  // Native validation covers keyboard submission and checks edits to either field.
  useLayoutEffect(() => { confirmation.current?.setCustomValidity(difference) }, [difference])

  return <>
    <PasswordEntry value={value} busy={busy} onChange={onChange} />
    <PasswordEntry value={repeat} busy={busy} onChange={setRepeat} confirm={confirmation}
      onInvalid={() => setAttempted(true)} errorId={error ? errorId : undefined} />
    {error && <ErrorText id={errorId} size="body">{error}</ErrorText>}
  </>
}

function PasswordEntry({ value, onChange, busy, confirm, onInvalid, errorId }: Props & {
  confirm?: React.RefObject<HTMLInputElement | null>
  onInvalid?: () => void
  errorId?: string
}) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  const action = confirm
    ? visible ? words.hideRepeat : words.showRepeat
    : visible ? words.hidePassword : words.showPassword
  useEffect(() => {
    if (!visible) return
    function mask() { if (document.hidden) setVisible(false) }
    document.addEventListener('visibilitychange', mask)
    return () => document.removeEventListener('visibilitychange', mask)
  }, [visible])

  return <div className="text-body">
    <label className="mb-1 block text-muted" htmlFor={id}>{confirm ? words.repeat : words.password}</label>
    <div className="mt-signup-password">
      <input className="ui-input" ref={confirm} id={id} required minLength={confirm ? undefined : 10}
        type={visible ? 'text' : 'password'} autoComplete="new-password" autoCapitalize="none" autoCorrect="off"
        spellCheck={false} placeholder={confirm ? words.repeatHint : words.passwordHint} readOnly={busy}
        aria-invalid={errorId ? true : undefined} aria-describedby={errorId} value={value}
        onChange={(e) => onChange(e.target.value)}
        onInvalid={confirm ? (e) => {
          e.preventDefault()
          const field = e.currentTarget
          // Let the browser focus an invalid email or first password first.
          const first = field.form?.querySelector('input:invalid')
          if (first && first !== field) return
          onInvalid?.()
          field.focus()
        } : undefined} />
      <Tooltip label={action}>
        <button type="button" aria-controls={id} aria-label={action}
          onMouseDown={(e) => e.preventDefault()} onClick={() => setVisible(v => !v)}>
          <Icon name={visible ? 'eye-off' : 'eye'} size="md" />
        </button>
      </Tooltip>
    </div>
  </div>
}
