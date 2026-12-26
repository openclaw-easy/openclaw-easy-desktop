import { MAIN_SESSION } from '../../shared/constants'
import type { GatewayRequest } from '../stores/gatewayStore'

/** `null`: the Gateway does not say, or the user switched the tool off. */
export async function canCreatePictures(request: GatewayRequest): Promise<boolean | null> {
  const { toolAccess } = await request('tools.effective', { sessionKey: MAIN_SESSION })
  const status = toolAccess?.tools.find(({ id }: { id: string }) => id === 'image_generate')?.status
  if (status === 'available') return true
  return status === 'unavailable' ? false : null
}
