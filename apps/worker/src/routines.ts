import { followUpsOnEvent, installRoutines, type RoutineRunResult, runRoutine, syncShopSchedules } from '@harbor/ai'
import { telegram, toTelegramHtml } from '@harbor/channels'
import { activeStore } from '@harbor/connectors'
import {
  and,
  catalogSources,
  claimShopEvents,
  clearOldReportFiles,
  type Db,
  decryptSecret,
  detectShopEvents,
  eq,
  inArray,
  inShop,
  isNotNull,
  lt,
  members,
  notifications,
  notifyUsers,
  organizations,
  requireShopId,
  routineHealth,
  routineRuns,
  routines,
  routinesForEvent,
  shopEvents,
  sql,
  telegramBots,
  telegramLinks,
  users,
  workspaceSettings,
} from '@harbor/db'
import { publicUrl as base, emailConfigured } from '@harbor/env'
import { log } from '@harbor/log'
import { sendMail } from '@harbor/mail'
import {
  type CatalogPushJob,
  type ChatEventJob,
  isRoutineEvent,
  QUEUES,
  REPORT_FILES_KEEP_DAYS,
  type RoutineRunJob,
} from '@harbor/shared'
import { deleteUpload, readUpload } from '@harbor/storage'
import type { PgBoss } from 'pg-boss'
import { hasChatListeners } from './chat-events.ts'
import { fanOutToWebhooks } from './webhooks.ts'

const ROUTE_MS = 15_000
const DETECT_MS = 5 * 60_000
const DAY_MS = 86_400_000
/** A routine with nothing to do for this long gets one note to the owner, at most once a month. */
const IDLE_DAYS = 14
const NUDGE_EVERY_DAYS = 30
/** Skipped runs are kept this long, for "why did it do nothing?". */
const KEEP_SKIPS_DAYS = 30
const publicUrl = () => base

/** Owners and admins of the current shop: they hear about routines. */
async function owners(db: Db) {
  const rows = await db
    .select({ id: members.userId })
    .from(members)
    .where(and(eq(members.organizationId, requireShopId()), inArray(members.role, ['owner', 'admin'])))
  return rows.map((r) => r.id)
}

/** A report as plain lines for email: Markdown bold and links turned into their words (the button opens Today). */
const plainLines = (text: string) =>
  text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .split(/\n+/)
    .filter((l) => l.trim())

type Attachment = { bytes: Uint8Array; name: string; type: string }

/**
 * Emails a routine's report to the owners, with its files, when the install can send email. Its button opens the
 * routine's own page (a saved report's), or Home. One failing never stops the rest.
 */
async function emailOwners(
  db: Db,
  userIds: string[],
  mail: { subject: string; text: string; link?: string; attachments: Attachment[] },
) {
  if (!emailConfigured || userIds.length === 0) return
  const [shop] = await db.select({ name: workspaceSettings.name }).from(workspaceSettings)
  const people = await db.select({ email: users.email }).from(users).where(inArray(users.id, userIds))
  const action = mail.link
    ? { label: 'Open the report', url: `${publicUrl()}${mail.link}` }
    : { label: 'Open Home', url: `${publicUrl()}/home` }
  for (const { email } of people) {
    await sendMail({
      to: email,
      subject: mail.subject,
      from: shop?.name ?? 'Your shop',
      lines: plainLines(mail.text),
      action,
      attachments: mail.attachments,
    }).catch((err) => log.warn('[routines] email', err instanceof Error ? err.message : err))
  }
}

/** A run's files, read back from storage for email and Telegram. One missing file is left out. */
async function readFiles(files: { url: string; name: string }[] = []): Promise<Attachment[]> {
  const read: Attachment[] = []
  for (const f of files) {
    const file = await readUpload(f.url).catch(() => null)
    if (file) read.push({ bytes: file.bytes, name: f.name, type: file.mimeType })
  }
  return read
}

/**
 * Tells the owners about a run. Every run is in Updates on the Routines page; the bell rings only when it needs
 * them or failed, or the routine switched itself off. Telegram gets what the routine is set to tell.
 */
async function deliver(db: Db, { routine, run, notify, paused, files, buttons, link }: RoutineRunResult) {
  const urgent = run.outcome === 'needs_you' || run.outcome === 'failed'
  const bell = paused || (urgent && run.source !== 'manual' && routine.channels.includes('inbox'))
  if (!notify && !bell) return
  const text = paused
    ? (routine.pausedReason ?? 'It kept failing and switched itself off.')
    : run.outcome === 'failed'
      ? `It failed: ${run.error ?? 'unknown error'}`
      : run.report
  const recipients = await owners(db)
  if (bell) {
    await notifyUsers(db, recipients, {
      kind: 'routine',
      actorType: 'ai',
      routineId: routine.id,
      body: `${routine.name}\n${text}`,
    })
  }
  if (!(notify || paused)) return
  const attachments = paused || run.outcome === 'failed' ? [] : await readFiles(files)
  if (routine.channels.includes('email'))
    await emailOwners(db, recipients, { subject: routine.name, text, link, attachments })
  if (!routine.channels.includes('telegram')) return
  const [bot] = await db.select().from(telegramBots)
  if (!bot) return
  const links = await db
    .select({ chatId: telegramLinks.chatId })
    .from(telegramLinks)
    .where(and(isNotNull(telegramLinks.chatId), inArray(telegramLinks.userId, recipients)))
  const token = decryptSecret(bot.tokenEncrypted)
  const html = toTelegramHtml(`**${routine.name}**\n\n${text}`, publicUrl())
  for (const { chatId } of links) {
    if (!chatId) continue
    // The brief's one-tap buttons (approve, confirm) work like the ones on alerts.
    await telegram
      .sendMessage(token, chatId, html, buttons)
      .catch((err) => log.warn('[routines] telegram', err.message))
    for (const file of attachments) {
      await telegram.sendDocument(token, chatId, file).catch((err) => log.warn('[routines] telegram file', err.message))
    }
  }
}

/** Runs one routine (from its schedule, an event or "Run now") in its shop and delivers the result. */
export async function processRoutineRun(db: Db, job: RoutineRunJob) {
  await inShop(job.shopId, async () => {
    const [event] = job.eventId
      ? await db
          .select({
            id: shopEvents.id,
            type: shopEvents.type,
            subjectId: shopEvents.subjectId,
            summary: shopEvents.summary,
          })
          .from(shopEvents)
          .where(eq(shopEvents.id, job.eventId))
      : []
    // Routines only start on their own events, never the app's internal chat events.
    const routineEvent = event && isRoutineEvent(event.type) ? { ...event, type: event.type } : undefined
    const result = await runRoutine({
      routineId: job.routineId,
      source: job.source,
      key: job.key,
      event: routineEvent,
      slot: job.slot,
    })
    if (result) await deliver(db, result)
  })
}

/** Queues the routines each new shop event starts, and the app's own chat listeners (see chat-events.ts). */
async function routeEvents(db: Db, boss: PgBoss) {
  for (;;) {
    const events = await claimShopEvents(db)
    for (const event of events) {
      if (hasChatListeners(event.type)) {
        await boss.send(QUEUES.chatEvent, {
          eventId: event.id,
          shopId: event.shopId,
          type: event.type,
          conversationId: event.subjectId,
        } satisfies ChatEventJob)
      }
      // A shop with a Google Sheet or WooCommerce store gets each order change sent to it.
      if (event.type.startsWith('order.') && (await inShop(event.shopId, () => hasPickedSheet(db)))) {
        await boss.send(
          QUEUES.catalogPush,
          {
            shopId: event.shopId,
            orderId: event.subjectId,
            event: event.type,
            eventId: event.id,
          } satisfies CatalogPushJob,
          { retryLimit: 3, retryDelay: 60 },
        )
      }
      // The shop's webhooks that want it; one failing never holds up its routines.
      await inShop(event.shopId, () => fanOutToWebhooks(db, boss, event)).catch((err) =>
        log.error('[webhooks] fan out', err instanceof Error ? err.message : err),
      )
      // Follow-ups it settles (their order was paid, cancelled or went out) end now, not at the next sweep.
      await inShop(event.shopId, () => followUpsOnEvent(event)).catch((err) =>
        log.error('[follow-up] on event', err instanceof Error ? err.message : err),
      )
      const matching = await inShop(event.shopId, () => routinesForEvent(db, event.type))
      for (const { id } of matching) {
        await boss.send(QUEUES.routineRun, {
          shopId: event.shopId,
          routineId: id,
          source: 'event',
          key: `event:${event.id}`,
          eventId: event.id,
        } satisfies RoutineRunJob)
      }
    }
    if (events.length < 50) return
  }
}

/** Adds the ready-made routines to shops that don't have them yet and lines up every shop's schedules. */
export async function prepareRoutines(db: Db) {
  const shops = await db.select({ id: organizations.id }).from(organizations)
  for (const { id } of shops) {
    await inShop(id, async () => {
      await installRoutines()
      await syncShopSchedules()
    }).catch((err) => log.error(`[routines] shop ${id}`, err))
  }
}

/**
 * A routine that's on but has had nothing to do for two weeks (a checkout never left, Shopify not connected, every
 * customer skipped) gets one quiet note in the bell saying so and why, at most once a month.
 */
export async function nudgeIdleRoutines(db: Db) {
  const since = new Date(Date.now() - IDLE_DAYS * DAY_MS)
  const idle = await db
    .select()
    .from(routines)
    .where(
      and(
        eq(routines.enabled, true),
        lt(routines.createdAt, since),
        sql`not exists (select 1 from ${routineRuns} r where r.routine_id = ${routines.id}
          and r.status <> 'skipped' and r.started_at >= ${since})`,
        sql`not exists (select 1 from ${notifications} n where n.routine_id = ${routines.id}
          and n.body like ${'%anything to do%'} and n.created_at >= ${new Date(Date.now() - NUDGE_EVERY_DAYS * DAY_MS)})`,
      ),
    )
  if (!idle.length) return
  const store = await activeStore(db).catch(() => null)
  const recipients = await owners(db)
  for (const routine of idle) {
    const health = await routineHealth(
      db,
      routine,
      store ? { kind: store.kind, lastError: store.source.lastError } : null,
    )
    const top = health.skipped.reasons[0]
    const why =
      health.needs ??
      (top
        ? `Skipped ${health.skipped.total} times, mostly: ${top.reason}.`
        : health.waitingFor
          ? `${health.waitingFor.event} hasn’t happened.`
          : '')
    await notifyUsers(db, recipients, {
      kind: 'routine',
      actorType: 'system',
      routineId: routine.id,
      body: `${routine.name}\nHasn’t had anything to do in ${IDLE_DAYS} days.${why ? ` ${why}` : ''}`,
    })
  }
}

/**
 * In every shop: the idle-routine notes, skipped runs older than 30 days cleared, and saved reports' files older than
 * 90 days deleted. Part of the daily upkeep.
 */
export async function dailyRoutineChecks(db: Db) {
  for (const shop of await db.select({ id: organizations.id }).from(organizations)) {
    await inShop(shop.id, async () => {
      await db
        .delete(routineRuns)
        .where(
          and(
            eq(routineRuns.status, 'skipped'),
            lt(routineRuns.startedAt, new Date(Date.now() - KEEP_SKIPS_DAYS * DAY_MS)),
          ),
        )
      await nudgeIdleRoutines(db)
      // Saved reports' old runs keep their numbers; their files go.
      for (const path of await clearOldReportFiles(db, REPORT_FILES_KEEP_DAYS))
        await deleteUpload(path).catch(() => undefined)
    }).catch((err) => log.error('[routines] daily check failed', { shopId: shop.id, error: err }))
  }
}

export function startRoutines(db: Db, boss: PgBoss) {
  let routing = false
  const route = setInterval(async () => {
    if (routing) return
    routing = true
    await routeEvents(db, boss).catch((err) => log.error('[routines] events', err))
    routing = false
  }, ROUTE_MS)
  const detect = setInterval(
    () => void detectShopEvents(db).catch((err) => log.error('[routines] detect', err)),
    DETECT_MS,
  )
  return () => {
    clearInterval(route)
    clearInterval(detect)
  }
}

async function hasPickedSheet(db: Db) {
  const [row] = await db
    .select({ id: catalogSources.id })
    .from(catalogSources)
    .where(
      and(
        inArray(catalogSources.kind, ['google_sheets', 'woocommerce']),
        isNotNull(catalogSources.externalId),
        eq(catalogSources.enabled, true),
      ),
    )
    .limit(1)
  return Boolean(row)
}
