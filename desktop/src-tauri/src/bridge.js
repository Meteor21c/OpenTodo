// Inject only into the top-level calendar document. Tauri ACLs and native
// origin checks independently deny panel commands and other origins.
(() => {
  if (window !== window.top || location.origin !== '__CALENDAR__') return
  const publish = event => window.__TAURI_INTERNALS__.invoke('desktop_event', { event })
  Object.defineProperty(window, 'meteorDesktop', {
    value: Object.freeze({
      protocol: 1, publish,
      authorize: url => publish({ kind: 'authorize', url }),
      browser: Object.freeze({
        reserve: () => publish({ kind: 'browser-prepare' }),
        open: (port, url) => publish({ kind: 'browser-open', port, url }),
        close: port => publish({ kind: 'browser-close', port })
      })
    })
  })
  Object.defineProperty(window, 'opentodoShell', {
    value: Object.freeze({
      bridge: 1, platform: 'desktop', app: '__VERSION__',
      capabilities: Object.freeze(['reminders', 'first-paint']),
      scheduleReminders: async json => {
        await publish({ kind: 'schedule', items: JSON.parse(json).slice(0, 500), active: [], at: Date.now() })
        return 'granted'
      },
      testNotification: () => publish({ kind: 'test' }),
      painted: () => void publish({ kind: 'painted' }).catch(() => {})
    })
  })
  window.addEventListener('pagehide', () => void publish({ kind: 'navigating' }).catch(() => {}))
})()
