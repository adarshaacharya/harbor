import type { ChannelAdapter } from '@omni/channels'
import { type Db, webhookEvents } from '@omni/db'
import { type InboundWebhookJob, QUEUES } from '@omni/shared'
import { Hono } from 'hono'
import type { PgBoss } from 'pg-boss'

type Deps = {
  db: Db
  boss: PgBoss
  /** Meta channels by webhook path: /webhooks/whatsapp, /webhooks/messenger, /webhooks/instagram. */
  adapters: Record<'whatsapp' | 'messenger' | 'instagram', ChannelAdapter>
  verifyToken: string
  /** Allow unsigned webhooks only in local development without an app secret. */
  allowUnsigned: boolean
}

export function webhookRoutes({ db, boss, adapters, verifyToken, allowUnsigned }: Deps) {
  const app = new Hono()
  const adapterFor = (source: string) =>
    Object.hasOwn(adapters, source) ? { adapter: adapters[source as keyof Deps['adapters']] } : undefined

  // Meta webhook verification handshake.
  app.get('/:source', (c) => {
    if (!adapterFor(c.req.param('source'))) return c.notFound()
    const mode = c.req.query('hub.mode')
    const token = c.req.query('hub.verify_token')
    const challenge = c.req.query('hub.challenge')
    if (verifyToken && mode === 'subscribe' && token === verifyToken && challenge) return c.text(challenge)
    return c.text('Forbidden', 403)
  })

  // Store the raw event, enqueue processing, and answer Meta quickly.
  app.post('/:source', async (c) => {
    const found = adapterFor(c.req.param('source'))
    if (!found) return c.notFound()
    const raw = await c.req.text()
    const signed = found.adapter.verifySignature(raw, c.req.header('x-hub-signature-256'))
    if (!signed && !allowUnsigned) return c.text('Invalid signature', 401)

    let payload: unknown
    try {
      payload = JSON.parse(raw)
    } catch {
      return c.text('Invalid JSON', 400)
    }

    const [event] = await db
      .insert(webhookEvents)
      .values({ source: found.adapter.channel, payload })
      .returning({ id: webhookEvents.id })
    if (event) await boss.send(QUEUES.inboundWebhook, { eventId: event.id } satisfies InboundWebhookJob)
    return c.text('OK')
  })

  return app
}
