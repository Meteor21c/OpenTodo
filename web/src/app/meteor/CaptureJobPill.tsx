// Compact cross-page floating pill that stays visible while a background AI
// capture or Calendar Agent job is running, reconnecting, completed, or errored
// while the user is browsing another screen.
import { useEffect, useState } from 'react'
import { questionTitle } from '../../meteor/intake'
import { Icon } from '../../ui'
import { navigate } from '../router'
import {
  dismissCalendarAgentJob,
  stopCalendarAgentJob,
  useCalendarAgentJob,
} from './calendarAgentRunner'
import {
  dismissCaptureRunnerJob,
  stopCaptureRunnerJob,
  useCaptureJob,
} from './captureRunner'
import * as smart from './smartMessages'

function useElapsedSeconds(startedAt: number | undefined, active: boolean): number {
  const [sec, setSec] = useState(() => (startedAt ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : 0))
  useEffect(() => {
    if (!active || !startedAt) return
    const update = () => setSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)))
    update()
    const timer = setInterval(update, 1000)
    return () => clearInterval(timer)
  }, [startedAt, active])
  return sec
}

export default function CaptureJobPill({
  userId,
  activeCaptureDraftKey,
  captureVisible,
  calendarAgentVisible,
}: {
  userId: string
  activeCaptureDraftKey?: string
  captureVisible: boolean
  calendarAgentVisible: boolean
}) {
  const captureJob = useCaptureJob(userId)
  const agentJob = useCalendarAgentJob(userId)

  const captureHostVisible = captureVisible && !!captureJob && activeCaptureDraftKey === captureJob.draftKey
  const showCapture = !!captureJob && !captureHostVisible
  const showAgent = !showCapture && !!agentJob && !calendarAgentVisible

  const activeJob = showCapture ? captureJob : showAgent ? agentJob : null
  const isRunning = activeJob?.status === 'running' || activeJob?.status === 'reconnecting'
  const sec = useElapsedSeconds(activeJob?.startedAt, !!isRunning)

  if (!activeJob) return null

  if (showCapture && captureJob) {
    const count = captureJob.outcome?.mapped?.length ?? 0
    const isReady = captureJob.status === 'ready'
    const isErr = captureJob.status === 'error'
    const label =
      captureJob.status === 'reconnecting'
        ? smart.bgCaptureReconnecting
        : captureJob.status === 'running'
          ? captureJob.mode === 'refine'
            ? smart.bgCaptureRefineRunning(captureJob.roundNumber, sec)
            : smart.bgCaptureRunning(sec)
          : isReady
            ? captureJob.mode === 'refine'
              ? smart.bgCaptureRefineReady(captureJob.roundNumber, count)
              : count ? smart.bgCaptureReady(count) : captureJob.outcome?.result.kind === 'clarify' ? questionTitle(captureJob.outcome.result.source) : '规划已就绪'
            : smart.bgCaptureError

    return (
      <div
        className={'mt-bg-job-pill' + (isReady ? ' is-ready' : isErr ? ' is-error' : '')}
        role="status"
        aria-label={smart.bgJobAria}
        data-testid="meteor-bg-job-pill"
      >
        <span className="mt-bg-job-dot" aria-hidden="true">
          <Icon name={isReady ? 'check' : isErr ? 'circle-alert' : 'sparkles'} size={14} />
        </span>
        <span className="mt-bg-job-text">{label}</span>
        {isRunning ? (
          <button
            type="button"
            className="mt-bg-job-btn"
            data-testid="meteor-bg-job-stop"
            onClick={() => stopCaptureRunnerJob(userId)}
          >
            {smart.bgCaptureStopBtn}
          </button>
        ) : (
          <>
            <button
              type="button"
              className="mt-bg-job-btn is-primary"
              data-testid="meteor-bg-job-open"
              onClick={() => navigate(captureJob.originRoute)}
            >
              {smart.bgCaptureViewBtn}
            </button>
            <button
              type="button"
              className="mt-bg-job-close"
              aria-label={smart.bgCaptureDismissAria}
              onClick={() => dismissCaptureRunnerJob(userId)}
            >
              <Icon name="x" size={14} />
            </button>
          </>
        )}
      </div>
    )
  }

  if (showAgent && agentJob) {
    const isReady = agentJob.status === 'ready'
    const isErr = agentJob.status === 'error'
    const label =
      agentJob.status === 'reconnecting'
        ? smart.bgAgentReconnecting
        : agentJob.status === 'running'
          ? smart.bgAgentRunning(sec)
          : isReady
            ? agentJob.outcome?.mode === 'clarify' ? questionTitle(agentJob.outcome.source) : smart.bgAgentReady
            : smart.bgCaptureError
    return (
      <div
        className={'mt-bg-job-pill' + (isReady ? ' is-ready' : isErr ? ' is-error' : '')}
        role="status"
        aria-label={smart.bgJobAria}
        data-testid="meteor-bg-job-pill"
      >
        <span className="mt-bg-job-dot" aria-hidden="true">
          <Icon name={isReady ? 'check' : isErr ? 'circle-alert' : 'sparkles'} size={14} />
        </span>
        <span className="mt-bg-job-text">{label}</span>
        {isRunning ? (
          <button
            type="button"
            className="mt-bg-job-btn"
            data-testid="meteor-bg-job-stop"
            onClick={() => stopCalendarAgentJob(userId)}
          >
            {smart.bgCaptureStopBtn}
          </button>
        ) : (
          <>
            <button
              type="button"
              className="mt-bg-job-btn is-primary"
              data-testid="meteor-bg-job-open"
              onClick={() => navigate(agentJob.originRoute)}
            >
              {smart.bgAgentViewBtn}
            </button>
            <button
              type="button"
              className="mt-bg-job-close"
              aria-label={smart.bgCaptureDismissAria}
              onClick={() => dismissCalendarAgentJob(userId)}
            >
              <Icon name="x" size={14} />
            </button>
          </>
        )}
      </div>
    )
  }

  return null
}
