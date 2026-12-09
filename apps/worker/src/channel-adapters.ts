import { type ChannelAdapter, metaAdapter } from '@harbor/channels'
import { type Db, metaCredentials } from '@harbor/db'
import { type Channel, META_CHANNELS, type MetaChannel } from '@harbor/shared'
import type { Adapters } from './inbound.ts'

const isMeta = (channel: Channel): channel is MetaChannel => (META_CHANNELS as readonly string[]).includes(channel)

/**
 * The adapter that talks to the channel as this shop's account: WhatsApp, Messenger and Instagram use the
 * token the shop saved for that account. The shared adapters only parse webhooks and hold no token.
 */
export async function adapterFor(
  db: Db,
  shared: Adapters,
  channel: Channel,
  accountId: string,
): Promise<ChannelAdapter | undefined> {
  if (!isMeta(channel)) return shared[channel]
  const credentials = await metaCredentials(db, channel, accountId)
  return credentials && metaAdapter(channel, credentials)
}
