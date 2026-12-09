import {
  asc,
  type Db,
  decryptSecret,
  encryptSecret,
  eq,
  getWorkspace,
  paymentMethods,
  paymentProviders,
} from '@harbor/db'
import { log } from '@harbor/log'
import { PAYMENT_PROVIDERS, PROVIDER_COUNTRIES, PROVIDER_REGIONS } from '@harbor/payments'
import { methodItem, publicBase } from '@harbor/payments/service'
import { type PaymentMethodItem, type PaymentSettings, paymentMethodBody, paymentProviderBody } from '@harbor/shared'
import { deleteUpload } from '@harbor/storage'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

const dropUpload = (path: string | null | undefined) =>
  path ? deleteUpload(path).catch((err) => log.error('[uploads]', err.message)) : undefined

/** Online payment providers (on/off, test mode, write-only keys) and the shop's own payment methods. */
export function paymentRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/settings', can('read', 'Workspace'), async (c) => {
    const [rows, methods, { country }] = await Promise.all([
      db.select().from(paymentProviders),
      db.select().from(paymentMethods).orderBy(asc(paymentMethods.createdAt)),
      getWorkspace(db),
    ])
    return c.json({
      country,
      methods: methods.map(methodItem),
      providers: PAYMENT_PROVIDERS.map((provider) => {
        const row = rows.find((r) => r.provider === provider)
        const countries = PROVIDER_COUNTRIES[provider]
        return {
          provider,
          countries: countries ? [...countries] : null,
          region: PROVIDER_REGIONS[provider] ?? null,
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
    // Keys left out keep their saved values, so editing one key doesn't drop the others.
    const [before] = credentials
      ? await db.select().from(paymentProviders).where(eq(paymentProviders.provider, provider))
      : []
    const saved = before?.credentialsEncrypted
      ? (JSON.parse(decryptSecret(before.credentialsEncrypted)) as Record<string, string>)
      : {}
    const filled = Object.fromEntries(Object.entries(credentials ?? {}).filter(([, v]) => v))
    const keys = credentials ? { credentialsEncrypted: encryptSecret(JSON.stringify({ ...saved, ...filled })) } : {}
    await db
      .insert(paymentProviders)
      .values({ provider, enabled, testMode, ...keys })
      .onConflictDoUpdate({
        target: [paymentProviders.shopId, paymentProviders.provider],
        set: { enabled, testMode, ...keys, updatedAt: new Date() },
      })
    return c.json({ ok: true })
  })

  // Forgetting a provider turns it off and drops its keys.
  app.delete('/settings/:provider', can('update', 'Workspace'), async (c) => {
    await db.delete(paymentProviders).where(eq(paymentProviders.provider, c.req.param('provider')))
    return c.json({ ok: true })
  })

  app.post('/methods', can('update', 'Workspace'), zValidator('json', paymentMethodBody), async (c) => {
    const [row] = await db.insert(paymentMethods).values(c.req.valid('json')).returning()
    return c.json({ id: row?.id } satisfies Partial<PaymentMethodItem>, 201)
  })

  app.put('/methods/:id', can('update', 'Workspace'), zValidator('json', paymentMethodBody), async (c) => {
    const body = c.req.valid('json')
    const [before] = await db
      .select()
      .from(paymentMethods)
      .where(eq(paymentMethods.id, c.req.param('id')))
    if (!before) return c.json({ error: 'Not found' }, 404)
    await db.update(paymentMethods).set(body).where(eq(paymentMethods.id, before.id))
    if (before.qrImage !== body.qrImage) await dropUpload(before.qrImage)
    return c.json({ ok: true })
  })

  app.delete('/methods/:id', can('update', 'Workspace'), async (c) => {
    const [gone] = await db
      .delete(paymentMethods)
      .where(eq(paymentMethods.id, c.req.param('id')))
      .returning()
    if (!gone) return c.json({ error: 'Not found' }, 404)
    await dropUpload(gone.qrImage)
    return c.json({ ok: true })
  })

  return app
}
