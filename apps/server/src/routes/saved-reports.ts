import { queueReportRun, reportActions } from '@harbor/ai'
import { type Db, getReport, listReports, reportFileOwned } from '@harbor/db'
import { reportScheduleSchema, saveReportBody } from '@harbor/shared'
import { Hono } from 'hono'
import { z } from 'zod'
import { actionRoute } from '../action-route.ts'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'
import { FILE_NAME, sendFile, shareLink } from './report-files.ts'

/** Reports saved from the Assistant chat: the list, one report with its runs, Save, Run now, Schedule and Delete. */
export function savedReportRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('read', 'Report'), async (c) => c.json(await listReports(db)))

  const isId = (id: string) => z.uuid().safeParse(id).success

  app.get('/:id', can('read', 'Report'), async (c) => {
    const report = isId(c.req.param('id')) ? await getReport(db, c.req.param('id')) : null
    return report ? c.json(report) : c.json({ error: 'Report not found' }, 404)
  })

  // The Save button on an answer in the chat: the same save-report the Assistant uses, from that answer's turn.
  app.post(
    '/',
    ...actionRoute<{ reportId: string }>(reportActions.saveReport, {
      input: async (c) => {
        const body = saveReportBody.safeParse(await c.req.json().catch(() => null))
        if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? 'Check what you entered' }, 400)
        return { title: body.data.title, chat: body.data.chat, answer: body.data.toolCallId }
      },
      reply: (c, result) => c.json({ id: result.reportId }, 201),
    }),
  )

  // A run's private file, for the signed-in team: only files of this shop's runs.
  app.get('/files/:name', can('read', 'Report'), async (c) => {
    const name = c.req.param('name')
    if (!FILE_NAME.test(name) || !(await reportFileOwned(db, `/private/${name}`)))
      return c.json({ error: 'File not found' }, 404)
    return sendFile(c, name)
  })

  // Share: a link to one file that works for 30 days without signing in (for an accountant).
  app.post('/files/:name/share', can('update', 'Report'), async (c) => {
    const name = c.req.param('name')
    const body = z.object({ download: z.string().max(200) }).safeParse(await c.req.json().catch(() => ({})))
    if (!FILE_NAME.test(name) || !(await reportFileOwned(db, `/private/${name}`)))
      return c.json({ error: 'File not found' }, 404)
    return c.json(shareLink(name, body.success ? body.data.download : name))
  })

  app.post('/:id/run', can('read', 'Report'), async (c) => {
    const reportId = c.req.param('id')
    if (!isId(reportId) || !(await getReport(db, reportId))) return c.json({ error: 'Report not found' }, 404)
    return c.json({ runId: await queueReportRun(reportId) }, 202)
  })

  // Schedule on the report's page: the same schedule-report the Assistant uses. A null schedule stops it.
  app.put(
    '/:id/schedule',
    ...actionRoute(reportActions.scheduleReport, {
      input: async (c) => {
        const body = z
          .object({ schedule: reportScheduleSchema.nullable() })
          .safeParse(await c.req.json().catch(() => null))
        if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? 'Check what you entered' }, 400)
        return { report: c.req.param('id'), schedule: body.data.schedule }
      },
      reply: (c) => c.json({ ok: true }),
    }),
  )

  app.delete(
    '/:id',
    ...actionRoute(reportActions.deleteReport, {
      input: (c) => ({ report: c.req.param('id') }),
      reply: (c) => c.body(null, 204),
    }),
  )

  return app
}
