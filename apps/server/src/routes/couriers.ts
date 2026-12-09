import { courierAccounts, type Db, decryptSecret, encryptSecret, eq } from '@harbor/db'
import { COURIERS, type CourierSetting, paymentProviderBody } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** Couriers the shop books deliveries with: on/off, test mode and write-only keys, like payment providers. */
export function courierRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('read', 'Workspace'), async (c) => {
    const rows = await db.select().from(courierAccounts)
    return c.json(
      COURIERS.map((courier) => {
        const row = rows.find((r) => r.courier === courier)
        return {
          courier,
          enabled: row?.enabled ?? false,
          testMode: row?.testMode ?? true,
          hasKeys: Boolean(row?.credentialsEncrypted),
        } satisfies CourierSetting
      }),
    )
  })

  app.put('/:courier', can('update', 'Workspace'), zValidator('json', paymentProviderBody), async (c) => {
    const courier = c.req.param('courier')
    if (!(COURIERS as readonly string[]).includes(courier)) return c.json({ error: 'Unknown courier' }, 404)
    const { enabled, testMode, credentials } = c.req.valid('json')
    // Keys left out keep their saved values, so editing one doesn't drop the others.
    const [before] = credentials
      ? await db.select().from(courierAccounts).where(eq(courierAccounts.courier, courier))
      : []
    const saved = before?.credentialsEncrypted
      ? (JSON.parse(decryptSecret(before.credentialsEncrypted)) as Record<string, string>)
      : {}
    const filled = Object.fromEntries(Object.entries(credentials ?? {}).filter(([, v]) => v))
    const keys = credentials ? { credentialsEncrypted: encryptSecret(JSON.stringify({ ...saved, ...filled })) } : {}
    await db
      .insert(courierAccounts)
      .values({ courier, enabled, testMode, ...keys })
      .onConflictDoUpdate({
        target: [courierAccounts.shopId, courierAccounts.courier],
        set: { enabled, testMode, ...keys, updatedAt: new Date() },
      })
    return c.json({ ok: true })
  })

  // Disconnecting turns it off and drops its keys; deliveries already booked keep their tracking numbers.
  app.delete('/:courier', can('update', 'Workspace'), async (c) => {
    await db.delete(courierAccounts).where(eq(courierAccounts.courier, c.req.param('courier')))
    return c.json({ ok: true })
  })

  return app
}
