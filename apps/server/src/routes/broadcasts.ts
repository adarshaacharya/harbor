import {
  audienceContacts,
  broadcasts,
  cappedAmong,
  consentEntries,
  type Db,
  eq,
  inboxes,
  messageTemplates,
  sql,
} from '@harbor/db'
import {
  BROADCAST_GROUPS,
  type BroadcastAudience,
  type BroadcastItem,
  type BroadcastJob,
  broadcastAudience,
  createBroadcastBody,
  QUEUES,
  templateVariables,
} from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { PgBoss } from 'pg-boss'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

type Row = {
  id: string
  name: string
  status: BroadcastItem['status']
  template: { name: string }
  audience: BroadcastAudience
  scheduled_at: Date
  completed_at: Date | null
  waiting_until: Date | null
  inbox_id: string
  inbox_name: string
  created_by: string | null
  recipients: number
  pending: number
  sent: number
  delivered: number
  read: number
  failed: number
  replied: number
  orders: number
  sales: number
}

/**
 * Delivery is the status of each recipient's message (updated by WhatsApp's status webhooks); a reply
 * is any customer message in that chat after the broadcast message.
 */
const listQuery = (where: ReturnType<typeof sql>) => sql`
  select b.id, b.name, b.status, b.template, b.audience, b.scheduled_at, b.completed_at, b.waiting_until,
    i.id as inbox_id, i.name as inbox_name, u.name as created_by,
    count(r.id)::int as recipients,
    (count(*) filter (where m.status = 'pending'))::int as pending,
    (count(*) filter (where m.status in ('sent', 'delivered', 'read')))::int as sent,
    (count(*) filter (where m.status in ('delivered', 'read')))::int as delivered,
    (count(*) filter (where m.status = 'read'))::int as read,
    (count(*) filter (where m.status = 'failed'))::int as failed,
    (count(*) filter (where exists (select 1 from messages im where im.conversation_id = m.conversation_id
      and im.direction = 'inbound' and im.created_at > m.created_at)))::int as replied,
    -- What it sold: orders a recipient placed within a week of getting it (not cancelled), only for messages sent.
    coalesce(sum((select count(*) from orders o where o.contact_id = r.contact_id and o.status <> 'cancelled'
      and o.created_at > m.created_at and o.created_at < m.created_at + interval '7 days')
      ) filter (where m.status in ('sent', 'delivered', 'read')), 0)::int as orders,
    coalesce(sum((select coalesce(sum(o.total), 0) from orders o where o.contact_id = r.contact_id and o.status <> 'cancelled'
      and o.created_at > m.created_at and o.created_at < m.created_at + interval '7 days')
      ) filter (where m.status in ('sent', 'delivered', 'read')), 0)::float as sales
  from broadcasts b
  join inboxes i on i.id = b.inbox_id
  left join users u on u.id = b.created_by_user_id
  left join broadcast_recipients r on r.broadcast_id = b.id
  left join messages m on m.id = r.message_id
  ${where}
  group by b.id, i.id, u.name
  order by b.scheduled_at desc
  limit 200`

const toItem = (r: Row): BroadcastItem => ({
  id: r.id,
  name: r.name,
  status: r.status,
  templateName: r.template.name,
  inbox: { id: r.inbox_id, name: r.inbox_name },
  audience: r.audience,
  scheduledAt: new Date(r.scheduled_at).toISOString(),
  completedAt: r.completed_at ? new Date(r.completed_at).toISOString() : null,
  waitingUntil: r.waiting_until ? new Date(r.waiting_until).toISOString() : null,
  createdBy: r.created_by,
  counts: {
    recipients: r.recipients,
    pending: r.pending,
    sent: r.sent,
    delivered: r.delivered,
    read: r.read,
    failed: r.failed,
    replied: r.replied,
    orders: r.orders,
    sales: r.sales,
  },
})

export function broadcastRoutes({ db, boss }: { db: Db; boss: PgBoss }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('read', 'Broadcast'), async (c) => {
    const result = await db.execute<Row>(listQuery(sql``))
    return c.json(result.rows.map(toItem))
  })

  // Who stopped or restarted broadcasts, when, how and by whom (newest first).
  app.get('/opt-outs', can('read', 'Broadcast'), async (c) => c.json(await consentEntries(db)))

  // How many customers a broadcast would reach right now, and how many the weekly cap would leave out.
  app.post('/audience', can('read', 'Broadcast'), zValidator('json', broadcastAudience), async (c) => {
    const people = await audienceContacts(db, c.req.valid('json'))
    return c.json({
      count: people.length,
      capped: await cappedAmong(
        db,
        people.map((p) => p.id),
      ),
    })
  })

  app.post('/', can('create', 'Broadcast'), zValidator('json', createBroadcastBody), async (c) => {
    const body = c.req.valid('json')
    const [inbox] = await db.select().from(inboxes).where(eq(inboxes.id, body.inboxId))
    if (inbox?.channel !== 'whatsapp') return c.json({ error: 'Pick a WhatsApp number to send from' }, 400)

    const [template] = await db.select().from(messageTemplates).where(eq(messageTemplates.id, body.templateId))
    if (!template) return c.json({ error: 'Template not found' }, 404)
    if (template.status !== 'APPROVED') return c.json({ error: 'WhatsApp has not approved this template yet' }, 400)
    const part = (type: string) => template.components.find((p) => p.type === type)
    const headerVars = part('HEADER')?.format === 'TEXT' ? templateVariables(part('HEADER')?.text) : 0
    const { header, body: bodyVars } = body.variables
    const filled = [...header, ...bodyVars].every((v) => v.source !== 'text' || v.text)
    if (header.length !== headerVars || bodyVars.length !== templateVariables(part('BODY')?.text) || !filled) {
      return c.json({ error: 'Choose a value for every variable in the template' }, 400)
    }

    const scheduledAt = body.scheduledAt ? new Date(body.scheduledAt) : new Date()
    const [created] = await db
      .insert(broadcasts)
      .values({
        name: body.name,
        inboxId: inbox.id,
        template: { name: template.name, language: template.language, components: template.components },
        variables: body.variables,
        audience: body.audience,
        scheduledAt,
        createdByUserId: c.get('user').id,
      })
      .returning({ id: broadcasts.id })
    if (!created) throw new Error('broadcast insert failed')
    await boss.send(QUEUES.broadcast, { broadcastId: created.id } satisfies BroadcastJob, {
      startAfter: scheduledAt,
      retryLimit: 2,
    })
    return c.json({ id: created.id }, 201)
  })

  // Sends a finished broadcast again, the same template and words, to the customers it failed to reach.
  app.post('/:id/retry-failed', can('create', 'Broadcast'), async (c) => {
    const id = c.req.param('id')
    const [row] = await db.select().from(broadcasts).where(eq(broadcasts.id, id))
    if (!row) return c.json({ error: 'Broadcast not found' }, 404)
    if (row.status !== 'sent') return c.json({ error: 'Wait until it has finished sending' }, 400)
    const audience: BroadcastAudience = { type: 'retry', broadcastId: row.id }
    const count = (await audienceContacts(db, audience)).length
    if (count === 0) return c.json({ error: 'Nobody to send it to again' }, 400)
    const [created] = await db
      .insert(broadcasts)
      .values({
        name: `${row.name} (again)`,
        inboxId: row.inboxId,
        template: row.template,
        variables: row.variables,
        audience,
        scheduledAt: new Date(),
        createdByUserId: c.get('user').id,
      })
      .returning({ id: broadcasts.id })
    if (!created) throw new Error('broadcast insert failed')
    await boss.send(QUEUES.broadcast, { broadcastId: created.id } satisfies BroadcastJob, { retryLimit: 2 })
    return c.json({ id: created.id, count }, 201)
  })

  app.post('/:id/cancel', can('update', 'Broadcast'), async (c) => {
    const id = c.req.param('id')
    const [row] = await db.select({ status: broadcasts.status }).from(broadcasts).where(eq(broadcasts.id, id))
    if (!row) return c.json({ error: 'Broadcast not found' }, 404)
    if (row.status !== 'scheduled' && row.status !== 'sending') {
      return c.json({ error: 'This broadcast has already finished' }, 400)
    }
    await db.update(broadcasts).set({ status: 'cancelled', completedAt: new Date() }).where(eq(broadcasts.id, id))
    return c.json({ ok: true })
  })

  return app
}
