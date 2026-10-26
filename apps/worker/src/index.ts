import {
  createEmailAdapter,
  createMetaMessagingAdapter,
  createWhatsAppAdapter,
  createWidgetAdapter,
} from '@omni/channels'
import { broadcasts, conversations, getDb, inShop, messages, shopOf } from '@omni/db'
import { checkOpenAttempts } from '@omni/payments/service'
import { type AiReplyJob, type BroadcastJob, type InboundWebhookJob, QUEUES, type SendMessageJob } from '@omni/shared'
import { PgBoss } from 'pg-boss'
import { processBroadcast } from './broadcast.ts'
import { loadEmailAccount, startEmailPolling } from './email.ts'
import { startFollowUps } from './follow-ups.ts'
import { type Adapters, processInboundEvent } from './inbound.ts'
import { processAiReply, processSend } from './reply.ts'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) throw new Error('DATABASE_URL is not set')

const db = getDb()
const adapters: Adapters = {
  whatsapp: createWhatsAppAdapter({
    appSecret: process.env.META_APP_SECRET,
    accessToken: process.env.WHATSAPP_ACCESS_TOKEN,
    graphVersion: process.env.META_GRAPH_VERSION,
  }),
  widget: createWidgetAdapter(),
  messenger: createMetaMessagingAdapter('messenger', {
    accessToken: process.env.MESSENGER_PAGE_ACCESS_TOKEN,
    graphVersion: process.env.META_GRAPH_VERSION,
  }),
  instagram: createMetaMessagingAdapter('instagram', {
    accessToken: process.env.INSTAGRAM_ACCESS_TOKEN,
    graphVersion: process.env.META_GRAPH_VERSION,
    publicUrl: process.env.PUBLIC_URL,
  }),
  email: createEmailAdapter({ account: (accountId) => loadEmailAccount(db, accountId) }),
}

const boss = new PgBoss(databaseUrl)
boss.on('error', (err) => console.error('[pg-boss]', err))
await boss.start()
// The server creates queues on start; creating them here too keeps the worker independent of start order.
for (const queue of Object.values(QUEUES)) await boss.createQueue(queue)

await boss.work<InboundWebhookJob>(QUEUES.inboundWebhook, async ([job]) => {
  if (job) await processInboundEvent(db, boss, adapters, job.data.eventId)
})

// Each job runs in the shop its row belongs to (see @omni/db tenant.ts).
await boss.work<AiReplyJob>(QUEUES.aiReply, async ([job]) => {
  const shop = job && (await shopOf(db, conversations, job.data.conversationId))
  if (job && shop) await inShop(shop, () => processAiReply(db, boss, job.data.conversationId, job.data.messageId))
})

await boss.work<SendMessageJob>(QUEUES.sendMessage, async ([job]) => {
  const shop = job && (await shopOf(db, messages, job.data.messageId))
  if (job && shop) await inShop(shop, () => processSend(db, adapters, job.data.messageId))
})

await boss.work<BroadcastJob>(QUEUES.broadcast, async ([job]) => {
  const shop = job && (await shopOf(db, broadcasts, job.data.broadcastId))
  if (job && shop) await inShop(shop, () => processBroadcast(db, boss, job.data.broadcastId))
})

const stopEmail = startEmailPolling(db, boss)
const stopFollowUps = startFollowUps(db, boss)
// Payments where the buyer closed the tab before returning are still found and recorded.
const paymentCheck = setInterval(
  () => void checkOpenAttempts(db, boss).catch((err) => console.error('[payments]', err)),
  5 * 60_000,
)

console.info('worker started')

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    stopEmail()
    stopFollowUps()
    clearInterval(paymentCheck)
    await boss.stop()
    process.exit(0)
  })
}
