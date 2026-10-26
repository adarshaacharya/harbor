import { zValidator } from '@hono/zod-validator'
import { type Db, encryptSecret, paymentProviders } from '@omni/db'
import { PAYMENT_PROVIDERS } from '@omni/payments'
import { publicBase } from '@omni/payments/service'
import { type PaymentSettings, paymentProviderBody } from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** Which payment providers are on, their test mode and (write-only) keys. */
export function paymentRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/settings', can('read', 'Workspace'), async (c) => {
    const rows = await db.select().from(paymentProviders)
    return c.json({
      providers: PAYMENT_PROVIDERS.map((provider) => {
        const row = rows.find((r) => r.provider === provider)
        return {
          provider,
          enabled: row?.enabled ?? false,
          testMode: row?.testMode ?? true,
          hasKeys: Boolean(row?.credentialsEncrypted),
        }
      }),
      publicUrl: publicBase(),
    } satisfies PaymentSettings)
  })

  app.put('/settings/:provider', can('update', 'Workspace'), zValidator('json', paymentProviderBody), async (c) => {
    const provider = c.req.param('provider')
    if (!(PAYMENT_PROVIDERS as readonly string[]).includes(provider)) return c.json({ error: 'Unknown provider' }, 404)
    const { enabled, testMode, credentials } = c.req.valid('json')
    const keys = credentials ? { credentialsEncrypted: encryptSecret(JSON.stringify(credentials)) } : {}
    await db
      .insert(paymentProviders)
      .values({ provider, enabled, testMode, ...keys })
      .onConflictDoUpdate({
        target: [paymentProviders.shopId, paymentProviders.provider],
        set: { enabled, testMode, ...keys, updatedAt: new Date() },
      })
    return c.json({ ok: true })
  })

  return app
}
