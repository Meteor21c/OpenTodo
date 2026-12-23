import { Icon, Tooltip } from '../../ui'
import { navigate } from '../router'
import { connectionRoute } from './connection'
import { checkModelConnection, connectModel } from './messages'

export function CaptureConnectionAction({ check, description }: { check: boolean; description: string }) {
  return (
    <Tooltip label={description} side="top">
      <button type="button" className="mt-connect mt-model-connect" onClick={() => navigate(connectionRoute)}>
        <Icon name="sparkles" size={14} />
        {check ? checkModelConnection : connectModel}
        <Icon name="chevron-right" size={12} />
      </button>
    </Tooltip>
  )
}
