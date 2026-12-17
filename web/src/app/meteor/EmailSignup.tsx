import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, ApiError } from '../../lib/api'
import { Button, ErrorText } from '../../ui'
import { emailSignup as words } from './messages'

function errorMessage(error: unknown) {
  if (!(error instanceof ApiError)) return words.offline
  switch (error.code) {
    case 'invalid_email': return words.emailError
    case 'invalid_password': return words.passwordError
    case 'signup_unavailable': return words.unavailable
    case 'signup_attempts': return words.locked
    case 'verification_invalid': return words.invalid
    case 'signup_mail_limit': return words.tooMany
    case 'rate_limited': return words.tooSoon
    default: return words.failed
  }
}

interface Props {
  email: string
  setEmail: (email: string) => void
  busy: boolean
  setBusy: (busy: boolean) => void
  onAuthenticated: () => void
}

// A single native input lets iOS and password managers offer email autofill.
// Both the challenge and password live only in this component until sign-in.
export default function EmailSignup({ email, setEmail, busy, setBusy, onAuthenticated }: Props) {
  const [password, setPassword] = useState('')
  const [challenge, setChallenge] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [seconds, setSeconds] = useState(0)
  const [sending, setSending] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const active = useRef(false)

  useEffect(() => {
    if (!challenge) return
    const deadline = Date.now() + 60_000
    const timer = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      setSeconds(left)
      if (left === 0) window.clearInterval(timer)
    }, 1000)
    input.current?.focus()
    return () => window.clearInterval(timer)
  }, [challenge])

  async function submit(event: FormEvent, resend = false) {
    event.preventDefault()
    if (busy || active.current || (resend && seconds > 0)) return
    const send = !challenge || resend
    if (!send && (code.length !== 6 || blocked)) return
    active.current = true
    setBusy(true)
    setSending(send)
    setError('')
    const address = email.trim()
    try {
      if (send) {
        const result = await api.register(address, '', password)
        if (!result.verificationRequired || !result.signupChallenge) {
          setError(words.failed)
          return
        }
        setEmail(address)
        setCode('')
        setBlocked(false)
        setSeconds(60)
        setChallenge(result.signupChallenge)
      } else {
        const result = await api.confirmSignupCode(address, challenge, code)
        if (!result?.user) {
          setError(words.failed)
          return
        }
        onAuthenticated()
      }
    } catch (err) {
      setError(errorMessage(err))
      if (err instanceof ApiError && err.code === 'signup_attempts') setBlocked(true)
      if (!send) input.current?.select()
    } finally {
      active.current = false
      setBusy(false)
      setSending(false)
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-3" data-email-signup>
      {!challenge ? <>
        <label className="block text-body">
          <span className="mb-1 block text-muted">{words.email}</span>
          <input className="ui-input" type="email" required autoFocus autoComplete="email" autoCapitalize="none"
            readOnly={busy} value={email} onChange={(event) => { setEmail(event.target.value); setError('') }} />
        </label>
        <label className="block text-body">
          <span className="mb-1 block text-muted">{words.password}</span>
          <input className="ui-input" type="password" required minLength={10} placeholder={words.passwordHint}
            autoComplete="new-password" readOnly={busy} value={password}
            onChange={(event) => { setPassword(event.target.value); setError('') }} />
        </label>
      </> : <>
        <div className="mt-auth-delivery" role="status">
          <p>{words.sent}</p>
          <strong>{email}</strong>
        </div>
        <label className="block text-body">
          <span className="mb-1 block text-muted">{words.code}</span>
          <input ref={input} className="ui-input mt-auth-digits" type="text" inputMode="numeric" autoComplete="one-time-code"
            required pattern="[0-9]{6}" readOnly={busy || blocked} value={code} aria-describedby="email-signup-hint"
            onChange={(event) => { setCode(event.target.value.replace(/\D/g, '').slice(0, 6)); setError('') }} />
        </label>
        <p id="email-signup-hint" className="text-meta text-muted">{words.hint}</p>
      </>}
      {error && <ErrorText size="body">{error}</ErrorText>}
      <Button type="submit" variant="primary" className="w-full" disabled={busy || (!!challenge && (blocked || code.length !== 6))}>
        {busy ? (sending ? words.sending : words.confirming) : challenge ? words.confirm : words.request}
      </Button>
      {challenge && <div className="mt-auth-actions">
        <button type="button" disabled={busy} onClick={() => { setChallenge(''); setCode(''); setError(''); setBlocked(false) }}>{words.edit}</button>
        <button type="button" disabled={busy || seconds > 0} onClick={(event) => void submit(event, true)}>
          {seconds > 0 ? words.countdown(seconds) : words.resend}
        </button>
      </div>}
    </form>
  )
}
