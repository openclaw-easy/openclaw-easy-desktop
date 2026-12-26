import type { TFunction } from 'i18next'
import { WECHAT_ID } from '../../shared/chatApps'

/** Language-file group of a chat app; WeChat's config id is not a good key there. */
export function chatAppKey(channelId: string): string {
  return channelId === WECHAT_ID ? 'weixin' : channelId
}

export function chatAppName(t: TFunction, channelId: string): string {
  return t(`channels.${chatAppKey(channelId)}`, channelId)
}
