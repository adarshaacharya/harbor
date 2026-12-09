import { and, type Db, eq, pushSubscriptions } from '@harbor/db'
import { pushSubscriptionBody } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { pushToUser, vapidKeys } from '../push.ts'

/** Turning push notifications on and off for the signed-in teammate's devices. */
export function pushRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/key', async (c) => c.json({ publicKey: (await vapidKeys(db)).publicKey }))

  // The same browser can be signed in as someone else later, so the endpoint moves to the current teammate.
  app.post('/subscriptions', zValidator('json', pushSubscriptionBody), async (c) => {
    const { endpoint, keys } = c.req.valid('json')
    const userId = c.get('user').id
    const userAgent = c.req.header('user-agent')?.slice(0, 300) ?? null
    await db
      .insert(pushSubscriptions)
      .values({ userId, endpoint, p256dh: keys.p256dh, auth: keys.auth, userAgent })
      .onConflictDoUpdate({
        target: pushSubscriptions.endpoint,
        set: { userId, p256dh: keys.p256dh, auth: keys.auth, userAgent },
      })
    return c.json({ ok: true })
  })

  app.delete('/subscriptions', zValidator('json', z.object({ endpoint: z.string().max(1000) })), async (c) => {
    await db
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.endpoint, c.req.valid('json').endpoint),
          eq(pushSubscriptions.userId, c.get('user').id),
        ),
      )
    return c.json({ ok: true })
  })

  app.post('/test', async (c) => {
    const sent = await pushToUser(db, c.get('user').id, {
      title: 'Push notifications are on',
      body: 'Mentions, assigned chats, AI handovers and new orders will show here.',
      url: '/settings/notifications',
      tag: 'test',
    })
    return c.json({ sent })
  })

  return app
}
