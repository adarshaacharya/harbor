import { answerMarketPlan, startMarketReport } from '@harbor/ai'
import { type Db, getMarketReport, listMarketReports, setMarketIdea } from '@harbor/db'
import { answerMarketPlanBody, marketIdeaBody, startMarketReportBody } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/**
 * Market trends: reports the AI researched (Products → Trends). Starting one asks the owner's OK on its plan first;
 * ideas are acted on (in the assistant) or dismissed with a reason the next report reads.
 */
export function trendsRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()
  app.use('*', can('update', 'Product'))

  app.get('/', async (c) => c.json(await listMarketReports(db)))

  app.get('/:id', zValidator('param', z.object({ id: z.uuid() })), async (c) => {
    const report = await getMarketReport(db, c.req.valid('param').id)
    return report ? c.json(report) : c.json({ error: 'Report not found' }, 404)
  })

  app.post('/', zValidator('json', startMarketReportBody), async (c) => {
    const report = await startMarketReport({
      question: c.req.valid('json').question,
      askFirst: true,
      startedBy: c.get('user').id,
    })
    return c.json({ id: report.id }, 201)
  })

  app.post('/:id/plan', zValidator('json', answerMarketPlanBody), async (c) => {
    const { approved, brief } = c.req.valid('json')
    if (!(await answerMarketPlan(c.req.param('id'), approved, brief)))
      return c.json({ error: 'This plan is no longer waiting' }, 409)
    return c.json({ ok: true })
  })

  app.patch('/:id/ideas/:ideaId', zValidator('json', marketIdeaBody), async (c) => {
    const { status, reason } = c.req.valid('json')
    const ideas = await setMarketIdea(db, c.req.param('id'), c.req.param('ideaId'), status, reason)
    return ideas ? c.json(ideas) : c.json({ error: 'Report not found' }, 404)
  })

  return app
}
