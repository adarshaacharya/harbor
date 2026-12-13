import {
  alertMissedRoutines,
  getMastra,
  onDailyUpkeep,
  oneReplyAtATime,
  onFrequentChecks,
  onRoutineFire,
  recoverAssistantRuns,
  runReport,
  setJobQueue,
} from '@harbor/ai'
import {
  createEmailAdapter,
  createMetaMessagingAdapter,
  createWhatsAppAdapter,
  createWidgetAdapter,
} from '@harbor/channels'
import { pushOrder, syncCatalog, syncStoreProduct } from '@harbor/connectors'
import { trackAllDeliveries } from '@harbor/couriers/service'
import {
  broadcasts,
  catalogSources,
  conversations,
  type Db,
  findAllLateDeliveries,
  inShop,
  messages,
  ownerQuestions,
  returns,
  shopOf,
} from '@harbor/db'
import { env } from '@harbor/env'
import { log } from '@harbor/log'
import { checkOpenAttempts } from '@harbor/payments/service'
import { runAllPosts } from '@harbor/posts/service'
import {
  type AiReplyJob,
  type BroadcastJob,
  type CatalogProductJob,
  type CatalogPushJob,
  type CatalogSyncJob,
  type ChatEventJob,
  type CodeSendJob,
  type CommentReplyJob,
  type InboundWebhookJob,
  type OwnerAnswerJob,
  QUEUE_POLICIES,
  QUEUES,
  type ReportRunJob,
  type ReturnJob,
  type RoutineRunJob,
  type SendMessageJob,
  type WebhookSendJob,
} from '@harbor/shared'
import { PgBoss } from 'pg-boss'
import { startApprovalExpiry } from './approval-expiry.ts'
import { processBroadcast } from './broadcast.ts'
import { startCatalogSync, startLeftCartChecks } from './catalog-sync.ts'
import { cleanOldChanges } from './changes.ts'
import { sendChatCode } from './chat-codes.ts'
import { processChatEvent } from './chat-events.ts'
import { settleAllChatResults } from './chat-results.ts'
import { sendApprovedCommentReply } from './comments.ts'
import { nightlyCustomerThemes } from './customer-themes.ts'
import { loadEmailAccount, startEmailPolling } from './email.ts'
import { startEmbeddings } from './embeddings.ts'
import { type Adapters, processInboundEvent } from './inbound.ts'
import { startInsights } from './insights.ts'
import { startLogCleanup } from './log-cleanup.ts'
import { relayOwnerAnswer, relayReturnUpdate } from './questions.ts'
import { checkQuietChannels } from './quiet-channels.ts'
import { processAiReply, processSend, REPLIES_AT_ONCE } from './reply.ts'
import { dailyRoutineChecks, prepareRoutines, processRoutineRun, startRoutines } from './routines.ts'
import { checkTargets } from './target-checks.ts'
import { sendRecoveredReplies, startTelegram } from './telegram.ts'
import { testsAfterEdits } from './tests-after-edits.ts'
import { cleanOldDeliveries, sendDelivery } from './webhooks.ts'
import { checkWhatsAppHealth } from './whatsapp-health.ts'

/**
 * The job queue the worker (and anything in its process) uses. Named so Settings → System can tell the worker
 * is running.
 */
export async function openJobQueue() {
  const boss = new PgBoss({ connectionString: env.DATABASE_URL, application_name: 'harbor-worker' })
  boss.on('error', (err) => log.error('[pg-boss]', err))
  await boss.start()
  // The assistant's tools queue jobs through it.
  setJobQueue(boss)
  // The server creates queues on start; creating them here too keeps the worker independent of start order.
  for (const queue of Object.values(QUEUES)) await boss.createQueue(queue, { policy: QUEUE_POLICIES[queue] })
  return boss
}

/**
 * Starts the background work: receiving and sending messages, AI replies, routines and the regular checks.
 * The caller opens the database and the job queue, and calls `runSchedulesHere()` before anything starts the
 * AI, so the same process can also run the web app (apps/standalone). Returns what stops the regular checks.
 */
export async function startWorker({ db, boss }: { db: Db; boss: PgBoss }) {
  // These read webhooks. Sending as a shop's WhatsApp, Messenger or Instagram account uses that shop's own
  // token (see channel-adapters.ts), so they hold none.
  const adapters: Adapters = {
    whatsapp: createWhatsAppAdapter({}),
    widget: createWidgetAdapter(),
    messenger: createMetaMessagingAdapter('messenger', {}),
    instagram: createMetaMessagingAdapter('instagram', {}),
    email: createEmailAdapter({ account: (accountId) => loadEmailAccount(db, accountId) }),
  }

  await boss.work<InboundWebhookJob>(QUEUES.inboundWebhook, async ([job]) => {
    if (job) await processInboundEvent(db, boss, adapters, job.data.eventId)
  })

  // Each job runs in the shop its row belongs to (see @harbor/db tenant.ts). Several chats get replies at once, one at
  // a time per chat (join-reply.ts).
  await boss.work<AiReplyJob>(QUEUES.aiReply, { localConcurrency: REPLIES_AT_ONCE }, async ([job]) => {
    const shop = job && (await shopOf(db, conversations, job.data.conversationId))
    if (job && shop) {
      await oneReplyAtATime(job.data.conversationId, () =>
        inShop(shop, () => processAiReply(db, boss, job.data.conversationId, job.data.messageId)),
      )
    }
  })

  await boss.work<SendMessageJob>(QUEUES.sendMessage, async ([job]) => {
    const shop = job && (await shopOf(db, messages, job.data.messageId))
    if (job && shop) await inShop(shop, () => processSend(db, adapters, job.data.messageId))
  })

  await boss.work<BroadcastJob>(QUEUES.broadcast, async ([job]) => {
    const shop = job && (await shopOf(db, broadcasts, job.data.broadcastId))
    if (job && shop) await inShop(shop, () => processBroadcast(db, boss, job.data.broadcastId))
  })

  await boss.work<OwnerAnswerJob>(QUEUES.ownerAnswer, async ([job]) => {
    const shop = job && (await shopOf(db, ownerQuestions, job.data.questionId))
    if (job && shop) await inShop(shop, () => relayOwnerAnswer(db, boss, job.data.questionId))
  })
  await boss.work<ReturnJob>(QUEUES.returnUpdate, async ([job]) => {
    const shop = job && (await shopOf(db, returns, job.data.returnId))
    if (job && shop) await inShop(shop, () => relayReturnUpdate(db, boss, job.data))
  })

  // Routines: each schedule fire, event or "Run now" becomes one job, run in its shop.
  onRoutineFire(async (job) => {
    await boss.send(QUEUES.routineRun, job satisfies RoutineRunJob, { retryLimit: 0 })
  })
  await boss.work<RoutineRunJob>(QUEUES.routineRun, async ([job]) => {
    if (job) await processRoutineRun(db, job.data)
  })
  // A saved report's Run now: its recipe re-run by code, no AI (packages/ai/src/reports/run.ts).
  await boss.work<ReportRunJob>(QUEUES.reportRun, async ([job]) => {
    if (job) await inShop(job.data.shopId, () => runReport(job.data.reportId, 'manual', job.data.runId))
  })
  // Once a day, on a Mastra schedule (daily-upkeep): clean-ups, idle-routine notes and what customers talked about.
  onDailyUpkeep(async () => {
    await cleanOldChanges(db)
    await cleanOldDeliveries(db)
    await dailyRoutineChecks(db)
    await nightlyCustomerThemes(db)
  })
  // Every 10 minutes, on a Mastra schedule (frequent-checks): tests rerun after the owner's edits, and chat results
  // settled from orders and returns.
  onFrequentChecks(async () => {
    await testsAfterEdits(db)
    await settleAllChatResults(db)
  })
  // A held comment reply a teammate approved: sent on the channel, and its ask marked done.
  await boss.work<CommentReplyJob>(QUEUES.commentReply, async ([job]) => {
    if (job) await inShop(job.data.shopId, () => sendApprovedCommentReply(db, adapters, job.data))
  })
  // One-time codes a customer asked for in a chat, made and sent by WhatsApp or email.
  await boss.work<CodeSendJob>(QUEUES.codeSend, async ([job]) => {
    if (job) await inShop(job.data.shopId, () => sendChatCode(db, job.data))
  })
  // Chat events (went quiet, still going) for memory and quality checks.
  await boss.work<ChatEventJob>(QUEUES.chatEvent, async ([job]) => {
    if (job) await processChatEvent(db, boss, job.data)
  })
  // Webhook deliveries: sent, retried on their schedule, and resent on request.
  await boss.work<WebhookSendJob>(QUEUES.webhookSend, async ([job]) => {
    if (job) await inShop(job.data.shopId, () => sendDelivery(db, boss, job.data.deliveryId))
  })
  // The shop's sheet, mirrored into its products: on "Sync now" and every 15 minutes.
  await boss.work<CatalogSyncJob>(QUEUES.catalogSync, async ([job]) => {
    const shop = job && (await shopOf(db, catalogSources, job.data.sourceId))
    if (job && shop) await inShop(shop, () => syncCatalog(db, job.data.sourceId, job.data.trigger))
  })
  // A store said one product changed (webhook): sync just that one.
  await boss.work<CatalogProductJob>(QUEUES.catalogProduct, async ([job]) => {
    if (job) await inShop(job.data.shopId, () => syncStoreProduct(db, job.data.sourceId, job.data.productId))
  })
  // Order changes written back to the sheet: stock on confirm or cancel, and the Orders tab.
  await boss.work<CatalogPushJob>(QUEUES.catalogPush, async ([job]) => {
    if (job) await inShop(job.data.shopId, () => pushOrder(db, job.data))
  })
  await getMastra().startWorkers()
  // Workflow runs a restart cut off mid-step carry on: follow-ups (their message steps never send twice) and routine
  // fires. Runs another process still owns are left to it.
  void getMastra()
    .restartAllActiveWorkflowRuns()
    .catch((err) => log.warn('[workflows] cut-off runs not carried on:', err.message))
  await prepareRoutines(db)

  const stopEmail = startEmailPolling(db, boss)
  const stopEmbeddings = startEmbeddings(db)
  const stopInsights = startInsights(db)
  const stopTelegram = startTelegram(db, boss)
  const stopRoutines = startRoutines(db, boss)
  const stopApprovalExpiry = startApprovalExpiry(db)
  const stopCatalogSync = startCatalogSync(db, boss)
  const stopLeftCarts = startLeftCartChecks(db)
  const stopLogCleanup = startLogCleanup()
  // Payments where the buyer closed the tab before returning are still found and recorded.
  const paymentCheck = setInterval(
    () => void checkOpenAttempts(db, boss).catch((err) => log.error('[payments]', err)),
    5 * 60_000,
  )
  // Approved posts go out when due; their likes and comments are read a few hours apart.
  const postPublish = setInterval(
    () => void runAllPosts(db, 'publish').catch((err) => log.error('[posts]', err)),
    30_000,
  )
  const postStats = setInterval(
    () => void runAllPosts(db, 'stats').catch((err) => log.error('[posts]', err)),
    60 * 60_000,
  )
  // Each WhatsApp number's quality rating, a few times a day; the team hears when it drops.
  const whatsappCheck = setInterval(
    () => void checkWhatsAppHealth(db).catch((err) => log.error('[whatsapp-health]', err)),
    6 * 60 * 60_000,
  )
  // Routines whose scheduled time passed without a run: the team hears once a day per routine.
  const missedCheck = setInterval(
    () => void alertMissedRoutines().catch((err) => log.error('[routines]', err)),
    60 * 60_000,
  )
  // Targets that fell behind: the team hears once a day, to plan again.
  const targetCheck = setInterval(() => void checkTargets(db).catch((err) => log.error('[targets]', err)), 60 * 60_000)
  // A channel that usually gets messages and has gone silent (expired token, a stopped webhook): checked hourly.
  const quietCheck = setInterval(
    () => void checkQuietChannels(db).catch((err) => log.error('[quiet-channels]', err)),
    60 * 60_000,
  )
  // Parcels booked with a courier from the app: delivered ones are marked delivered, returns tell the team. Then any
  // parcel past the shop's usual delivery time is marked late, once.
  const deliveryCheck = setInterval(
    () =>
      void trackAllDeliveries(db)
        .catch((err) => log.error('[couriers]', err))
        .then(() => findAllLateDeliveries(db))
        .catch((err) => log.error('[orders] late parcels', err)),
    60 * 60_000,
  )

  log.info('worker started')
  // Telegram replies a restart cut short carry on, and go to the teammate's Telegram.
  void recoverAssistantRuns(['telegram'])
    .then((done) => sendRecoveredReplies(db, done))
    .catch((err) => log.warn('[telegram] cut-off replies not carried on:', err.message))

  return () => {
    stopEmail()
    stopEmbeddings()
    stopInsights()
    stopTelegram()
    stopRoutines()
    stopApprovalExpiry()
    stopCatalogSync()
    stopLeftCarts()
    stopLogCleanup()
    clearInterval(paymentCheck)
    clearInterval(deliveryCheck)
    clearInterval(postPublish)
    clearInterval(postStats)
    clearInterval(whatsappCheck)
    clearInterval(quietCheck)
    clearInterval(targetCheck)
    clearInterval(missedCheck)
  }
}
