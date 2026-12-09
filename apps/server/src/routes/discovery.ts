import { type Db, discoveryMisses, discoveryStats, eq, listProductSearches, playbooks } from '@harbor/db'
import { agentSteps } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** The picking rules live as one skill for the Sales agent, so every customer agent follows them too. */
const PICKING = { templateKey: 'picking-rules', name: 'Picking products' }

/** Discovery (Agents → Discovery): the AI's product searches, the shop's picking rules, and what wasn't found. */
export function discoveryRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get(
    '/searches',
    can('read', 'Workspace'),
    zValidator('query', z.object({ before: z.iso.datetime({ offset: true }).optional() })),
    async (c) => c.json(await listProductSearches(db, { before: c.req.valid('query').before })),
  )
  app.get('/stats', can('read', 'Workspace'), async (c) => c.json(await discoveryStats(db)))
  app.get('/not-found', can('read', 'Workspace'), async (c) => c.json(await discoveryMisses(db)))

  const rulesOf = async () => {
    const [row] = await db.select().from(playbooks).where(eq(playbooks.templateKey, PICKING.templateKey))
    return row
  }
  app.get('/rules', can('read', 'Workspace'), async (c) => {
    const row = await rulesOf()
    return c.json({
      rules: row
        ? row.instructions
            .split('\n')
            .map((l) => l.replace(/^\s*[-•]\s*/, '').trim())
            .filter(Boolean)
        : [],
    })
  })
  // The owner's picking rules in plain words, one a line; the AI follows them after the must-haves.
  app.put('/rules', can('update', 'Workspace'), zValidator('json', z.object({ rules: agentSteps })), async (c) => {
    const { rules } = c.req.valid('json')
    const instructions = rules.map((r) => `- ${r}`).join('\n')
    const row = await rulesOf()
    if (row) {
      if (rules.length) await db.update(playbooks).set({ instructions }).where(eq(playbooks.id, row.id))
      else await db.delete(playbooks).where(eq(playbooks.id, row.id))
    } else if (rules.length) {
      await db.insert(playbooks).values({
        name: PICKING.name,
        trigger:
          'Choosing which products to show a customer, after search-products returned what fits their must-haves',
        instructions,
        agents: ['sales'],
        templateKey: PICKING.templateKey,
      })
    }
    return c.json({ rules })
  })

  return app
}
