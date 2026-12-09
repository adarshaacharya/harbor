import { type Db, deleteSalePage, listSalePages } from '@harbor/db'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** The shop's sale pages with their opens and sales. The Operations agent makes them; the owner can remove one. */
export function salePageRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()
  app.get('/', can('read', 'Workspace'), async (c) => c.json(await listSalePages(db)))
  app.delete('/:id', can('update', 'Workspace'), async (c) => {
    const gone = await deleteSalePage(db, c.req.param('id'))
    return gone ? c.body(null, 204) : c.json({ error: 'Not found' }, 404)
  })
  return app
}
