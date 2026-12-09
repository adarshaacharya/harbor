import { timingSafeEqual } from 'node:crypto'
import { metaSignatureValid } from '@harbor/channels'
import { type Db, webhookEvents } from '@harbor/db'
import { type InboundWebhookJob, META_CHANNELS, type MetaChannel, QUEUES } from '@harbor/shared'
import { Hono } from 'hono'
import type { PgBoss } from 'pg-boss'
import { metaAppByKey } from '../meta-app.ts'

type Deps = {
  db: Db
  boss: PgBoss
  /** Unsigned webhooks pass only in local development, for a shop that hasn't saved its app secret yet. */
  allowUnsigned: boolean
}

const same = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/**
 * Where Meta sends WhatsApp, Messenger and Instagram events: /webhooks/<channel>/<the shop's key>. The key says
 * which shop's Meta app this is, so the signature is checked against that shop's secret before anything is kept.
 */
export function webhookRoutes({ db, boss, allowUnsigned }: Deps) {
  const app = new Hono()
  const channelOf = (source: string) =>
    (META_CHANNELS as readonly string[]).includes(source) ? (source as MetaChannel) : null

  // Meta's handshake when the webhook is first set up: it sends the verify token the owner pasted.
  app.get('/:source/:key', async (c) => {
    if (!channelOf(c.req.param('source'))) return c.notFound()
    const metaApp = await metaAppByKey(db, c.req.param('key'))
    if (!metaApp) return c.notFound()
    const token = c.req.query('hub.verify_token')
    const challenge = c.req.query('hub.challenge')
    if (c.req.query('hub.mode') === 'subscribe' && token && challenge && same(token, metaApp.verifyToken)) {
      return c.text(challenge)
    }
    return c.text('Forbidden', 403)
  })

  // Store the raw event, enqueue processing, and answer Meta quickly.
  app.post('/:source/:key', async (c) => {
    const channel = channelOf(c.req.param('source'))
    if (!channel) return c.notFound()
    const metaApp = await metaAppByKey(db, c.req.param('key'))
    if (!metaApp) return c.notFound()
    const raw = await c.req.text()
    const signed = metaApp.appSecret
      ? metaSignatureValid(raw, c.req.header('x-hub-signature-256'), metaApp.appSecret)
      : allowUnsigned
    if (!signed) return c.text('Invalid signature', 401)

    let payload: unknown
    try {
      payload = JSON.parse(raw)
    } catch {
      return c.text('Invalid JSON', 400)
    }

    const [event] = await db
      .insert(webhookEvents)
      .values({ source: channel, payload, signedByShopId: metaApp.shopId })
      .returning({ id: webhookEvents.id })
    if (event) await boss.send(QUEUES.inboundWebhook, { eventId: event.id } satisfies InboundWebhookJob)
    return c.text('OK')
  })

  return app
}
