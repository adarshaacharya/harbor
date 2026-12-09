import { installRoutines } from '@harbor/ai'
import { type Db, getWorkspace, inShop, workspaceSettings } from '@harbor/db'
import { createShopBody, type ShopSummary } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { type AuthEnv, auth } from '../auth.ts'

const slugify = (name: string) =>
  `${
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'shop'
  }-${Math.random().toString(36).slice(2, 8)}`

/** The shops a person is in, and starting a new one. Reachable before they belong to any shop. */
export function shopRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', (c) => c.json({ shops: c.get('shops'), current: c.get('shop')?.id ?? null }))

  app.post('/', zValidator('json', createShopBody), async (c) => {
    const { name, currency, timezone } = c.req.valid('json')
    const created = await auth.api.createOrganization({
      headers: c.req.raw.headers,
      body: { name, slug: slugify(name) },
    })
    if (!created) return c.json({ error: 'Could not create the shop' }, 500)
    await inShop(created.id, async () => {
      await getWorkspace(db)
      await db.update(workspaceSettings).set({ name, ...(currency && { currency }), ...(timezone && { timezone }) })
      await installRoutines()
    })
    return c.json({ id: created.id, name: created.name, logo: null, role: 'owner' } satisfies ShopSummary, 201)
  })

  return app
}
