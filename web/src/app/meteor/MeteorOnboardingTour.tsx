// Per-device 5-step spotlight & coach-mark onboarding tour for Meteor builds (R26).
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useDemo } from '../../lib/demo'
import { meteorOnboardingOpen, meteorPrefill } from '../../lib/meteorRequest'
import { useSyncStatus } from '../../lib/sync'
import type { User } from '../../lib/types'
import { DESKTOP_HEADER_QUERY, Icon, useMediaQuery } from '../../ui'
import { navigate, type Route } from '../router'
import { useWelcome } from '../WelcomeDialog'
import { meteorStyle, useWorkspaceLook } from './Elements'
import {
  isMeteorOnboardingDone,
  markMeteorOnboardingDone,
  METEOR_ONBOARDING_STEPS,
  onboardingCopy,
  type SpotlightTargetGroup,
} from './onboardingCopy'

interface CutoutRect {
  left: number
  top: number
  width: number
  height: number
  right: number
  bottom: number
}

interface CardPlacement {
  left: number
  top: number
  width: number
  arrow: 'up' | 'down' | 'none'
  arrowX: number
}

function hasBlockingOverlay(): boolean {
  if (typeof document === 'undefined') return false
  return !!document.querySelector(
    '[role="dialog"]:not([data-testid="meteor-onboarding-tour"]), [data-meteor-sheet]',
  )
}

function measureSpotlightGroups(
  groups: readonly SpotlightTargetGroup[],
  vw: number,
  vh: number,
): CutoutRect[] {
  const out: CutoutRect[] = []
  for (const g of groups) {
    const pad = g.pad ?? 6
    let minL = Infinity
    let minT = Infinity
    let maxR = -Infinity
    let maxB = -Infinity
    for (const sel of g.selectors) {
      const nodes = document.querySelectorAll<HTMLElement>(sel)
      for (const el of nodes) {
        if (el.closest('[hidden],[inert]')) continue
        const r = el.getBoundingClientRect()
        if (r.width < 4 || r.height < 4) continue
        if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue
        minL = Math.min(minL, r.left)
        minT = Math.min(minT, r.top)
        maxR = Math.max(maxR, r.right)
        maxB = Math.max(maxB, r.bottom)
      }
    }
    if (!Number.isFinite(minL) || !Number.isFinite(minT)) continue
    const left = Math.max(6, Math.round(minL - pad))
    const top = Math.max(6, Math.round(minT - pad))
    const right = Math.min(vw - 6, Math.round(maxR + pad))
    let bottom = Math.min(vh - 6, Math.round(maxB + pad))
    if (g.maxHeightRatio) {
      const cap = Math.round(vh * g.maxHeightRatio)
      if (bottom - top > cap) bottom = top + cap
    }
    if (right - left >= 12 && bottom - top >= 12) {
      out.push({ left, top, width: right - left, height: bottom - top, right, bottom })
    }
  }
  return out
}

function computeCardPlacement(
  rects: readonly CutoutRect[],
  vw: number,
  vh: number,
  cardH: number,
): CardPlacement {
  const margin = 12
  const gap = 14
  const width = Math.max(260, Math.min(388, vw - margin * 2))
  const clampX = (centerX: number) =>
    Math.round(Math.max(margin, Math.min(vw - width - margin, centerX - width / 2)))

  if (rects.length === 0) {
    return {
      left: Math.round((vw - width) / 2),
      top: Math.round(Math.max(margin, (vh - cardH) / 2)),
      width,
      arrow: 'none',
      arrowX: Math.round(width / 2),
    }
  }

  if (rects.length >= 2) {
    const sorted = [...rects].sort((a, b) => a.top - b.top)
    const upper = sorted[0]
    const lower = sorted[sorted.length - 1]
    const midSpace = lower.top - upper.bottom
    const midCenterX = (upper.left + upper.width / 2 + lower.left + lower.width / 2) / 2
    const left = clampX(midCenterX)
    if (midSpace >= cardH + 16) {
      const top = Math.round(upper.bottom + Math.max(10, (midSpace - cardH) / 2))
      return { left, top, width, arrow: 'none', arrowX: Math.round(width / 2) }
    }
  }

  const primary = rects[0]
  const targetCenter = primary.left + primary.width / 2
  const left = clampX(targetCenter)
  const arrowX = Math.round(Math.max(24, Math.min(width - 24, targetCenter - left)))
  const spaceBelow = vh - primary.bottom - margin
  const spaceAbove = primary.top - margin

  if (spaceBelow >= cardH + gap || spaceBelow >= spaceAbove) {
    const top = Math.round(Math.min(vh - cardH - margin, Math.max(margin, primary.bottom + gap)))
    return {
      left,
      top,
      width,
      arrow: top >= primary.bottom + 4 ? 'up' : 'none',
      arrowX,
    }
  }

  const top = Math.round(Math.max(margin, primary.top - cardH - gap))
  return {
    left,
    top,
    width,
    arrow: top + cardH <= primary.top - 4 ? 'down' : 'none',
    arrowX,
  }
}

function useSpotlightLayout(
  targetGroups: readonly SpotlightTargetGroup[],
  stepIndex: number,
  cardRef: React.RefObject<HTMLDivElement | null>,
) {
  const [layout, setLayout] = useState<{ rects: CutoutRect[]; card: CardPlacement }>(() => ({
    rects: [],
    card: computeCardPlacement(
      [],
      typeof window !== 'undefined' ? window.innerWidth : 1280,
      typeof window !== 'undefined' ? window.innerHeight : 860,
      220,
    ),
  }))

  const refreshLayout = useCallback(() => {
    if (typeof window === 'undefined') return
    const vw = window.innerWidth
    const vh = window.innerHeight
    const rects = measureSpotlightGroups(targetGroups, vw, vh)
    const measuredH = cardRef.current?.offsetHeight || 224
    const card = computeCardPlacement(rects, vw, vh, measuredH)
    setLayout({ rects, card })
  }, [cardRef, targetGroups])

  useLayoutEffect(() => {
    refreshLayout()
    let raf = 0
    const schedule = () => {
      if (raf) return
      raf = window.requestAnimationFrame(() => {
        raf = 0
        refreshLayout()
      })
    }
    const t1 = window.setTimeout(refreshLayout, 70)
    const t2 = window.setTimeout(refreshLayout, 220)
    const t3 = window.setTimeout(refreshLayout, 520)
    let obs: MutationObserver | null = null
    if (typeof MutationObserver !== 'undefined') {
      const root = document.querySelector('[data-meteor-workspace]') ?? document.body
      obs = new MutationObserver((records) => {
        for (const rec of records) {
          if (rec.target instanceof Element && rec.target.closest('.mt-tour-root')) continue
          schedule()
          break
        }
      })
      obs.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['hidden', 'class'],
      })
    }
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    return () => {
      if (raf) window.cancelAnimationFrame(raf)
      obs?.disconnect()
      window.clearTimeout(t1)
      window.clearTimeout(t2)
      window.clearTimeout(t3)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
    }
  }, [refreshLayout, stepIndex])

  return layout
}

function TourOverlayCard({
  stepIndex,
  desktop,
  onSelectStep,
  onSkip,
  onFinish,
  onTrySample,
}: {
  stepIndex: number
  desktop: boolean
  onSelectStep: (idx: number) => void
  onSkip: () => void
  onFinish: () => void
  onTrySample: () => void
}) {
  const theme = useWorkspaceLook()
  const maskId = useId()
  const cardRef = useRef<HTMLDivElement>(null)
  const total = METEOR_ONBOARDING_STEPS.length
  const step = METEOR_ONBOARDING_STEPS[stepIndex]
  const isLast = stepIndex === total - 1
  const targetGroups = desktop ? step.desktopTargets : step.phoneTargets
  const bodyText = desktop ? step.desktopBody : step.phoneBody
  const layout = useSpotlightLayout(targetGroups, stepIndex, cardRef)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onSkip()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        if (!isLast) onSelectStep(stepIndex + 1)
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        if (stepIndex > 0) onSelectStep(stepIndex - 1)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [isLast, onSelectStep, onSkip, stepIndex])

  if (typeof document === 'undefined') return null

  return createPortal(
    <div
      className="meteor-ui mt-tour-root"
      data-meteor-mode={theme.mode}
      style={meteorStyle(theme)}
      role="dialog"
      aria-modal="true"
      aria-label={onboardingCopy.dialogAria}
      data-testid="meteor-onboarding-tour"
      data-tour-step={step.id}
    >
      <svg className="mt-tour-svg" aria-hidden="true">
        <defs>
          <mask id={maskId}>
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {layout.rects.map((r, i) => (
              <rect
                key={i}
                x={r.left}
                y={r.top}
                width={r.width}
                height={r.height}
                rx="16"
                ry="16"
                fill="black"
              />
            ))}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill="rgba(10, 15, 28, 0.58)"
          mask={`url(#${maskId})`}
        />
      </svg>

      {layout.rects.map((r, i) => (
        <div
          key={i}
          className="mt-tour-ring"
          aria-hidden="true"
          data-testid="meteor-onboarding-ring"
          style={{
            /* physical: viewport coordinates */
            left: r.left,
            top: r.top,
            width: r.width,
            height: r.height,
          }}
        />
      ))}

      <div
        ref={cardRef}
        className={'mt-tour-card is-arrow-' + layout.card.arrow}
        data-testid="meteor-onboarding-card"
        style={{
          /* physical: viewport coordinates */
          left: layout.card.left,
          top: layout.card.top,
          width: layout.card.width,
          '--tour-arrow-x': `${layout.card.arrowX}px`,
        } as React.CSSProperties}
      >
        {layout.card.arrow !== 'none' && <span className="mt-tour-arrow" aria-hidden="true" />}

        <div className="mt-tour-head">
          <span className="mt-tour-badge">
            <Icon name="sparkles" size={13} />
            <span>{step.badge}</span>
            <small>{onboardingCopy.stepCounter(stepIndex + 1, total)}</small>
          </span>
          <button
            type="button"
            className="mt-tour-skip"
            aria-label={onboardingCopy.skipAria}
            data-testid="meteor-onboarding-skip"
            onClick={onSkip}
          >
            {onboardingCopy.skipBtn}
          </button>
        </div>

        <h2 className="mt-tour-title">{step.title}</h2>
        <p className="mt-tour-body">{bodyText}</p>

        <div className="mt-tour-foot">
          <div className="mt-tour-dots" role="tablist" aria-label={onboardingCopy.dialogAria}>
            {METEOR_ONBOARDING_STEPS.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={idx === stepIndex}
                aria-label={onboardingCopy.stepDotAria(idx + 1, total)}
                className={'mt-tour-dot' + (idx === stepIndex ? ' is-active' : '')}
                onClick={() => onSelectStep(idx)}
              >
                <i aria-hidden="true" />
              </button>
            ))}
          </div>

          <div className="mt-tour-actions">
            {stepIndex > 0 && (
              <button
                type="button"
                className="mt-tour-btn is-ghost"
                data-testid="meteor-onboarding-prev"
                onClick={() => onSelectStep(stepIndex - 1)}
              >
                {onboardingCopy.prevBtn}
              </button>
            )}
            {isLast ? (
              <>
                <button
                  type="button"
                  className="mt-tour-btn is-secondary"
                  data-testid="meteor-onboarding-sample"
                  onClick={onTrySample}
                >
                  {onboardingCopy.trySampleBtn}
                </button>
                <button
                  type="button"
                  className="mt-tour-btn is-primary"
                  data-testid="meteor-onboarding-finish"
                  onClick={onFinish}
                >
                  {onboardingCopy.finishBtn}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="mt-tour-btn is-primary"
                data-testid="meteor-onboarding-next"
                onClick={() => onSelectStep(stepIndex + 1)}
              >
                {onboardingCopy.nextBtn}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}

export default function MeteorOnboardingTour({
  user,
  route,
}: {
  user: User
  route: Route
}) {
  const demo = useDemo()
  const synced = useSyncStatus().lastSyncedAt !== null
  const welcome = useWelcome(user)
  const manualRequested = meteorOnboardingOpen.use()
  const desktop = useMediaQuery(DESKTOP_HEADER_QUERY)

  const [sessionDismissed, setSessionDismissed] = useState(false)
  const [active, setActive] = useState(false)
  const [stepIndex, setStepIndex] = useState(0)
  const [overlayBlocked, setOverlayBlocked] = useState(() => hasBlockingOverlay())

  // Observe blocking dialogs when waiting to auto-open on this device.
  useEffect(() => {
    if (active || sessionDismissed || demo || !synced || welcome || isMeteorOnboardingDone()) return
    const check = () => setOverlayBlocked(hasBlockingOverlay())
    check()
    if (typeof MutationObserver === 'undefined') return
    const obs = new MutationObserver(check)
    obs.observe(document.body, { childList: true, subtree: true })
    return () => obs.disconnect()
  }, [active, demo, sessionDismissed, synced, welcome])

  // Manual replay request from Help or Profile menu.
  useEffect(() => {
    if (!manualRequested) return
    meteorOnboardingOpen.set(false)
    setStepIndex(0)
    setActive(true)
    if (route.view !== 'today') navigate({ view: 'today' })
  }, [manualRequested, route.view])

  // Automatic one-time launch per device once synced and clear of other dialogs.
  useEffect(() => {
    if (active || sessionDismissed || demo || !synced || welcome || overlayBlocked) return
    if (isMeteorOnboardingDone()) return
    const timer = window.setTimeout(() => {
      if (hasBlockingOverlay() || isMeteorOnboardingDone()) return
      setStepIndex(0)
      setActive(true)
      if (route.view !== 'today') navigate({ view: 'today' })
    }, 180)
    return () => window.clearTimeout(timer)
  }, [active, demo, overlayBlocked, route.view, sessionDismissed, synced, welcome])

  const selectStep = useCallback((nextIdx: number) => {
    const clamped = Math.max(0, Math.min(METEOR_ONBOARDING_STEPS.length - 1, nextIdx))
    const targetRoute = METEOR_ONBOARDING_STEPS[clamped].route
    setStepIndex(clamped)
    navigate(targetRoute)
  }, [])

  const closeAndReturnToday = useCallback((prefillSample: boolean) => {
    markMeteorOnboardingDone()
    setSessionDismissed(true)
    setActive(false)
    navigate({ view: 'today' })
    if (prefillSample) {
      window.setTimeout(() => {
        meteorPrefill.set(onboardingCopy.samplePrompt)
      }, 40)
    }
  }, [])

  if (!active) return null

  return (
    <TourOverlayCard
      stepIndex={stepIndex}
      desktop={desktop}
      onSelectStep={selectStep}
      onSkip={() => closeAndReturnToday(false)}
      onFinish={() => closeAndReturnToday(false)}
      onTrySample={() => closeAndReturnToday(true)}
    />
  )
}
