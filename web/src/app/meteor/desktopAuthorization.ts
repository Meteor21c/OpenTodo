import { request } from '../../lib/api'
import { createStore } from '../../lib/store'
import { authorizationURL, connectionPath } from './connection'
import type { DesktopBridge } from './DesktopSession'

export type BrowserLogin = {
  reserve: () => Promise<number>
  open: (port: number, url: string) => Promise<string>
  close: (port: number) => Promise<void>
}

type Mode = 'browser' | 'app'
type Next = Mode | 'cancel'
type Pending = { kind: 'opening' | 'browser' | 'app' | 'finishing'; choose?: (next: Next) => void }

// A person may close the profile and reopen AI settings during one attempt.
// Share just its controls, never the URL or receipt, with the mounted cards.
export const desktopAttempt = createStore<Pending | null>('meteorDesktopAuthorization', null)

export async function startURL(preview: boolean, desktopPort?: number) {
  const result = await request<{ url: string }>('POST', connectionPath + '/start', desktopPort ? { desktopPort } : {})
  return authorizationURL(result.url, location.origin, preview)
}

export async function desktopLogin(bridge: DesktopBridge, preview: boolean, mode: Mode): Promise<string> {
  if (desktopAttempt.get()) return 'invalid'
  try {
    let next: Next | undefined = mode
    while (next === 'browser' && bridge.browser) {
      const browser = bridge.browser
      desktopAttempt.set({ kind: 'opening' })
      const port = await browser.reserve()
      let state = ''
      let accepted = false
      const choice: { next?: Next } = {}
      try {
        if (!Number.isInteger(port) || port < 32768 || port > 65535) throw Error()
        const target = await startURL(preview, port)
        state = new URL(target).searchParams.get('state') ?? ''
        if (!state.startsWith('dt1_')) throw Error()
        const choose = (action: Next) => {
          if (choice.next || desktopAttempt.get()?.choose !== choose) return
          choice.next = action
          desktopAttempt.set({ kind: 'opening' })
          void browser.close(port).catch(() => {})
        }
        desktopAttempt.set({ kind: 'browser', choose })
        const receipt = await browser.open(port, target)
        next = choice.next
        if (!next) {
          if (receipt === 'closed' || receipt === 'invalid') return receipt
          if (!/^[\w-]{43}$/.test(receipt)) throw Error()
          desktopAttempt.set({ kind: 'finishing' })
          accepted = true
          const result = await request<{ result: string }>('POST', connectionPath + '/desktop', { state, receipt })
          return result.result
        }
      } finally {
        await browser.close(port).catch(() => {})
        if (state && !accepted) {
          // A new login supersedes the old one even if cancellation is offline.
          void request('POST', connectionPath + '/desktop', { state, cancel: true }).catch(() => {})
        }
      }
    }
    if (next === 'cancel') return 'cancelled'
    if (!bridge.authorize) return 'upgrade'
    desktopAttempt.set({ kind: 'app' })
    return await bridge.authorize(await startURL(preview))
  } finally {
    desktopAttempt.set(null)
  }
}
