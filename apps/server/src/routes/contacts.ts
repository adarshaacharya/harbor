import { forgetChats } from '@harbor/ai'
import {
  and,
  checkFieldValues,
  contactIdentities,
  contacts,
  conversations,
  customerBalance,
  customerInsights,
  type Db,
  desc,
  dueSoon,
  duplicateContacts,
  eq,
  type FilterFields,
  getCustomerInsights,
  getCustomerProfile,
  getSegmentRules,
  ilike,
  inArray,
  labels as labelsTable,
  likePattern,
  MergeError,
  mergeContacts,
  messages,
  OrderError,
  or,
  orders,
  pastChats,
  provenSamePerson,
  receiveFromCustomer,
  recomputeInsights,
  requireShopId,
  segmentFilter,
  setBroadcastConsent,
  sql,
  statementToken,
  tableOffset,
  tableOrderBy,
  tableWhere,
  withFieldValues,
  workspaceSettings,
} from '@harbor/db'
import { publicUrl } from '@harbor/env'
import {
  type ContactChat,
  type ContactList,
  type ContactListItem,
  contactListQuery,
  createContactBody,
  csvCell,
  factValues,
  importContactsBody,
  normalizePhone,
  parseTableQuery,
  segmentRulesSchema,
  updateContactBody,
  withFactSources,
} from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

// Select-list subqueries name the outer table explicitly; drizzle leaves columns unqualified there.
const channelsOf = sql<ContactListItem['channels']>`coalesce((select array_agg(distinct ci.channel::text)
  from contact_identities ci where ci.contact_id = "contacts"."id"), '{}')`
const labelsOf = sql<string[]>`array(select l from unnest("contacts"."labels") l order by l)`
const ordersOf = sql<number>`(select count(*)::int from orders o where o.contact_id = "contacts"."id" and o.status <> 'cancelled')`
const spentOf = sql<number>`(select coalesce(sum(o.total), 0)::float from orders o
  where o.contact_id = "contacts"."id" and o.status <> 'cancelled')`
const spentByCurrencyOf = sql<Record<string, number>>`(select coalesce(jsonb_object_agg(x.currency, x.spent), '{}')
  from (select o.currency, sum(o.total)::float as spent from orders o
    where o.contact_id = "contacts"."id" and o.status <> 'cancelled' group by o.currency) x)`
const lastConversationOf = sql<string | null>`(select cv.id from conversations cv where cv.contact_id = "contacts"."id"
  order by cv.last_message_at desc nulls last limit 1)`
const lastMessageOf = sql<Date | null>`(select max(cv.last_message_at) from conversations cv where cv.contact_id = "contacts"."id")`

/** What the customers table can filter on, by column id. */
const CUSTOMER_FIELDS: FilterFields = {
  name: { variant: 'text', sql: contacts.name },
  phone: { variant: 'text', sql: contacts.phone },
  email: { variant: 'text', sql: contacts.email },
  channels: { variant: 'tags', sql: channelsOf },
  labels: { variant: 'tags', sql: contacts.labels },
  orders: { variant: 'number', sql: ordersOf },
  spent: { variant: 'number', sql: spentOf },
  lastMessage: { variant: 'date', sql: lastMessageOf },
  created: { variant: 'date', sql: contacts.createdAt },
  stage: { variant: 'select', sql: customerInsights.stage },
}
const CUSTOMER_SORT = {
  name: sql`lower(${contacts.name})`,
  stage: customerInsights.nextDueAt,
  orders: ordersOf,
  spent: spentOf,
  lastMessage: lastMessageOf,
  created: contacts.createdAt,
}

/** Labels used anywhere become known labels, so they show in label settings and pickers. */
async function rememberLabels(db: Db, names: string[]) {
  if (names.length)
    await db
      .insert(labelsTable)
      .values(names.map((name) => ({ name })))
      .onConflictDoNothing()
}

/** The contact already known by this WhatsApp number or email, if any. */
async function findExisting(db: Db, phone: string | null, email: string | undefined) {
  if (phone) {
    const [byIdentity] = await db
      .select({ id: contactIdentities.contactId })
      .from(contactIdentities)
      .where(and(eq(contactIdentities.channel, 'whatsapp'), eq(contactIdentities.externalId, phone)))
    if (byIdentity) return byIdentity.id
    const [byPhone] = await db.select({ id: contacts.id }).from(contacts).where(eq(contacts.phone, phone))
    if (byPhone) return byPhone.id
  }
  if (email) {
    const [byEmail] = await db.select({ id: contacts.id }).from(contacts).where(ilike(contacts.email, email))
    if (byEmail) return byEmail.id
  }
  return undefined
}

async function addWhatsAppIdentity(db: Db, contactId: string, phone: string | null) {
  if (!phone) return
  await db.insert(contactIdentities).values({ contactId, channel: 'whatsapp', externalId: phone }).onConflictDoNothing()
}

export function contactRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('read', 'Contact'), zValidator('query', contactListQuery), async (c) => {
    const { segment, t } = c.req.valid('query')
    const q = parseTableQuery(t)
    const term = q.search ? likePattern(q.search) : null
    const where = and(
      segmentFilter(segment),
      term ? or(ilike(contacts.name, term), ilike(contacts.phone, term), ilike(contacts.email, term)) : undefined,
      tableWhere(CUSTOMER_FIELDS, q.filters),
    )
    // "Due this week" reads soonest-due first unless the owner sorts by something else.
    const fallback =
      segment === 'due_soon'
        ? [sql`${customerInsights.nextDueAt} asc nulls last`, desc(contacts.createdAt), desc(contacts.id)]
        : [sql`${lastMessageOf} desc nulls last`, desc(contacts.createdAt), desc(contacts.id)]
    const order = tableOrderBy(CUSTOMER_SORT, q.sort, fallback)
    const rows = await db
      .select({
        contact: contacts,
        channels: channelsOf,
        labels: labelsOf,
        orders: ordersOf,
        spent: spentOf,
        spentByCurrency: spentByCurrencyOf,
        lastMessageAt: lastMessageOf,
        lastConversationId: lastConversationOf,
        insight: {
          stage: customerInsights.stage,
          vip: customerInsights.vip,
          lastOrderAt: customerInsights.lastOrderAt,
          nextDueAt: customerInsights.nextDueAt,
        },
      })
      .from(contacts)
      .leftJoin(customerInsights, eq(customerInsights.contactId, contacts.id))
      .where(where)
      .orderBy(...order)
      .limit(q.perPage)
      .offset(tableOffset(q))

    const [counted] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(contacts)
      .leftJoin(customerInsights, eq(customerInsights.contactId, contacts.id))
      .where(where)
    const [stats] = await db
      .select({
        all: sql<number>`count(*)::int`,
        buyers: sql<number>`(count(*) filter (where ${segmentFilter('buyers')}))::int`,
        newThisMonth: sql<number>`(count(*) filter (where ${contacts.createdAt} >= date_trunc('month', now())))::int`,
        whatsapp: sql<number>`(count(*) filter (where exists (select 1 from contact_identities ci
          where ci.contact_id = "contacts"."id" and ci.channel = 'whatsapp')))::int`,
      })
      .from(contacts)
    const [groups] = (
      await db.execute<ContactList['stats']['groups']>(sql`
        select
          (count(*) filter (where ci.vip))::int as vip,
          (count(*) filter (where ci.stage = 'regular'))::int as regular,
          (count(*) filter (where ci.stage = 'new'))::int as new,
          (count(*) filter (where ci.stage = 'one_time'))::int as one_time,
          (count(*) filter (where ci.stage = 'at_risk'))::int as at_risk,
          (count(*) filter (where ci.stage = 'lapsed'))::int as lapsed,
          (count(*) filter (where ${dueSoon}))::int as due_soon
        from customer_insights ci`)
    ).rows
    // Money is added up per currency, never across.
    const { rows: values } = await db.execute<{ currency: string; vip: number; atRisk: number }>(sql`
      select ci.currency,
        coalesce(sum(ci.total_spent) filter (where ci.vip), 0)::float as vip,
        coalesce(sum(ci.average_order) filter (where ci.stage = 'at_risk'), 0)::float as "atRisk"
      from customer_insights ci where ci.vip or ci.stage = 'at_risk' group by ci.currency`)
    const perCurrency = (key: 'vip' | 'atRisk') =>
      Object.fromEntries(values.filter((v) => v[key] !== 0).map((v) => [v.currency, v[key]]))

    const items: ContactListItem[] = rows.map((r) => ({
      id: r.contact.id,
      name: r.contact.name,
      phone: r.contact.phone,
      email: r.contact.email,
      channels: r.channels,
      labels: r.labels,
      orders: r.orders,
      spent: r.spent,
      spentByCurrency: r.spentByCurrency,
      lastMessageAt: r.lastMessageAt ? new Date(r.lastMessageAt).toISOString() : null,
      lastConversationId: r.lastConversationId,
      optedOut: r.contact.optedOutAt !== null,
      createdAt: r.contact.createdAt.toISOString(),
      stage: r.insight?.stage ?? null,
      vip: r.insight?.vip ?? false,
      lastOrderAt: r.insight?.lastOrderAt ? new Date(r.insight.lastOrderAt).toISOString() : null,
      nextDueAt: r.insight?.nextDueAt ? new Date(r.insight.nextDueAt).toISOString() : null,
    }))
    const all = stats?.all ?? 0
    const buyers = stats?.buyers ?? 0
    return c.json({
      items,
      total: counted?.total ?? 0,
      pageSize: q.perPage,
      stats: {
        all,
        buyers,
        leads: all - buyers,
        newThisMonth: stats?.newThisMonth ?? 0,
        whatsapp: stats?.whatsapp ?? 0,
        groups: {
          vip: groups?.vip ?? 0,
          regular: groups?.regular ?? 0,
          new: groups?.new ?? 0,
          one_time: groups?.one_time ?? 0,
          at_risk: groups?.at_risk ?? 0,
          lapsed: groups?.lapsed ?? 0,
          due_soon: groups?.due_soon ?? 0,
        },
        vipSpent: perCurrency('vip'),
        atRiskValue: perCurrency('atRisk'),
      },
    } satisfies ContactList)
  })

  // What a customer owes across their orders (a khata), and recording money they paid toward it.
  app.get('/:id/balance', can('read', 'Order'), async (c) => c.json(await customerBalance(db, c.req.param('id'))))
  // The private link to what they owe (the statement page), for the team to copy or send.
  app.get('/:id/statement-link', can('read', 'Order'), async (c) => {
    const token = await statementToken(db, c.req.param('id'))
    return token ? c.json({ url: `${publicUrl}/statement/${token}` }) : c.json({ error: 'Customer not found' }, 404)
  })
  app.post(
    '/:id/payment',
    can('update', 'Order'),
    zValidator('json', z.object({ amount: z.number().positive().max(100_000_000) })),
    async (c) => {
      try {
        return c.json(await receiveFromCustomer(db, c.req.param('id'), c.req.valid('json').amount, c.get('user')))
      } catch (err) {
        if (err instanceof OrderError) return c.json({ error: err.message }, 400)
        throw err
      }
    },
  )

  // Customers who look like the same person (same phone or email), to merge.
  app.get('/duplicates', can('update', 'Contact'), async (c) => c.json(await duplicateContacts(db)))

  // One person kept as one customer: everything of the other moves here, then it's gone. Unless both records' own
  // channels prove they're one person (the same WhatsApp number or email address), the team must say they're sure:
  // a phone typed in a chat could be someone else's, and merged they'd see each other's orders.
  const mergeBody = z.object({ into: z.uuid(), sure: z.boolean().optional() })
  app.post('/:id/merge', can('update', 'Contact'), zValidator('json', mergeBody), async (c) => {
    const { into, sure } = c.req.valid('json')
    if (!sure && !(await provenSamePerson(db, c.req.param('id'), into)))
      return c.json({ error: 'Check it’s the same person first', code: 'not_proven' }, 409)
    try {
      await mergeContacts(db, c.req.param('id'), into)
    } catch (err) {
      if (err instanceof MergeError) return c.json({ error: err.message }, 400)
      throw err
    }
    await recomputeInsights(db)
    return c.json(await getCustomerProfile(db, c.req.valid('json').into, { withPrivate: true }))
  })

  // Every customer as CSV, for spreadsheets or moving to another tool.
  app.get('/export.csv', can('read', 'Contact'), async (c) => {
    const rows = await db
      .select({ contact: contacts, labels: labelsOf, orders: ordersOf, spent: spentOf })
      .from(contacts)
      .orderBy(desc(contacts.createdAt))
    const header = ['name', 'phone', 'email', 'city', 'labels', 'orders', 'spent', 'opted_out', 'created_at']
    const lines = rows.map(({ contact, labels, orders: count, spent }) =>
      [
        contact.name,
        contact.phone,
        contact.email,
        contact.attributes.city,
        labels.join('; '),
        count,
        spent,
        contact.optedOutAt ? 'yes' : '',
        contact.createdAt.toISOString(),
      ]
        .map(csvCell)
        .join(','),
    )
    c.header('Content-Type', 'text/csv; charset=utf-8')
    c.header('Content-Disposition', `attachment; filename="customers-${new Date().toISOString().slice(0, 10)}.csv"`)
    return c.body(`${[header.join(','), ...lines].join('\n')}\n`)
  })

  app.post('/', can('create', 'Contact'), zValidator('json', createContactBody), async (c) => {
    const body = c.req.valid('json')
    let phone: string | null = null
    if (body.phone) {
      if (!body.phone.startsWith('+'))
        return c.json({ error: 'Start the number with its country code, e.g. +977' }, 400)
      phone = normalizePhone(body.phone, '')
      if (!phone) return c.json({ error: 'That phone number does not look right' }, 400)
    }
    if (await findExisting(db, phone, body.email)) {
      return c.json({ error: 'A customer with that phone or email already exists' }, 409)
    }
    const [created] = await db
      .insert(contacts)
      .values({ name: body.name, phone, email: body.email ?? null, labels: body.labels })
      .returning({ id: contacts.id })
    if (!created) throw new Error('contact insert failed')
    await addWhatsAppIdentity(db, created.id, phone)
    await rememberLabels(db, body.labels)
    return c.json({ id: created.id }, 201)
  })

  // Rows parsed from a CSV in the browser. Known customers (same number or email) are updated, not duplicated.
  app.post('/import', can('create', 'Contact'), zValidator('json', importContactsBody), async (c) => {
    const { countryCode, rows } = c.req.valid('json')
    let created = 0
    let updated = 0
    const skipped: { row: number; reason: string }[] = []

    for (const [i, row] of rows.entries()) {
      const phone = row.phone ? normalizePhone(row.phone, countryCode) : null
      const email = row.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email) ? row.email : undefined
      if (row.phone && !phone) {
        skipped.push({ row: i + 1, reason: `phone “${row.phone}” does not look right` })
        continue
      }
      if (!phone && !email) {
        skipped.push({ row: i + 1, reason: 'no phone or email' })
        continue
      }
      const existingId = await findExisting(db, phone, email)
      if (existingId) {
        const [current] = await db.select().from(contacts).where(eq(contacts.id, existingId))
        if (!current) continue
        await db
          .update(contacts)
          .set({
            name: current.name ?? row.name ?? null,
            phone: current.phone ?? phone,
            email: current.email ?? email ?? null,
            labels: [...new Set([...current.labels, ...row.labels])],
            attributes:
              row.city && !current.attributes.city ? { ...current.attributes, city: row.city } : current.attributes,
          })
          .where(eq(contacts.id, existingId))
        await addWhatsAppIdentity(db, existingId, phone)
        updated += 1
      } else {
        const [inserted] = await db
          .insert(contacts)
          .values({
            name: row.name || null,
            phone,
            email: email ?? null,
            labels: row.labels,
            attributes: row.city ? { city: row.city } : {},
          })
          .returning({ id: contacts.id })
        if (inserted) await addWhatsAppIdentity(db, inserted.id, phone)
        created += 1
      }
    }
    await rememberLabels(db, [...new Set(rows.flatMap((r) => r.labels))])
    return c.json({ created, updated, skipped })
  })

  // Each shop's thresholds for customer stages and VIP. Saving works everyone out again straight away.
  app.get('/segment-rules', can('read', 'Contact'), async (c) => c.json(await getSegmentRules(db)))

  app.put('/segment-rules', can('update', 'Workspace'), zValidator('json', segmentRulesSchema), async (c) => {
    const rules = c.req.valid('json')
    await db.update(workspaceSettings).set({ segmentRules: rules }).where(eq(workspaceSettings.shopId, requireShopId()))
    await recomputeInsights(db)
    return c.json(rules)
  })

  app.get('/:id', can('read', 'Contact'), async (c) => {
    const profile = await getCustomerProfile(db, c.req.param('id'), { withPrivate: true })
    if (!profile) return c.json({ error: 'Contact not found' }, 404)
    return c.json(profile)
  })

  // Their buying: stage, VIP, rhythm, favourites. Null until the worker has worked it out (or they never wrote).
  app.get('/:id/insights', can('read', 'Contact'), async (c) =>
    c.json((await getCustomerInsights(db, c.req.param('id'))) ?? null),
  )

  // The customer's chats, newest first, with the summary the AI keeps of each.
  app.get('/:id/chats', can('read', 'Contact'), async (c) => {
    const chats: ContactChat[] = await pastChats(db, c.req.param('id'), { limit: 20 })
    return c.json(chats)
  })

  // Staff edits replace each given field as-is (unlike the AI tool, which appends).
  app.patch('/:id', can('update', 'Contact'), zValidator('json', updateContactBody), async (c) => {
    const id = c.req.param('id')
    const { name, phone, email, labels, optedOut, fields, ...attributes } = c.req.valid('json')
    const [current] = await db.select().from(contacts).where(eq(contacts.id, id))
    if (!current) return c.json({ error: 'Contact not found' }, 404)
    // The shop's own fields, checked like the AI's: only fields the shop has, values from their options. Private
    // ones are kept apart, where no AI reads them.
    const checked = fields && (await checkFieldValues(db, fields, 'team'))

    const next = {
      ...current.attributes,
      ...attributes,
      ...(checked && { fields: withFieldValues(current.attributes.fields, checked.open) }),
    }
    const names = {
      name: name !== undefined ? name : current.name,
      phone: phone !== undefined ? phone : current.phone,
      email: email !== undefined ? email : current.email,
    }
    // What the team changed is marked as theirs; what they left alone keeps where it came from.
    next.sources = withFactSources(
      factValues(current, current.attributes),
      factValues(names, next),
      current.attributes.sources,
      { channel: null, at: new Date().toISOString(), by: 'team' },
    )
    await db
      .update(contacts)
      .set({
        attributes: next,
        ...(checked && { privateFields: withFieldValues(current.privateFields, checked.private) }),
        ...(name !== undefined && { name }),
        ...(phone !== undefined && { phone }),
        ...(email !== undefined && { email }),
        ...(labels !== undefined && { labels: [...new Set(labels)] }),
      })
      .where(eq(contacts.id, id))
    // Only a real change is logged, so saving other details doesn't add to the register.
    if (optedOut !== undefined && optedOut !== (current.optedOutAt !== null)) {
      await setBroadcastConsent(db, id, {
        optedOut,
        by: 'team',
        userId: c.get('user').id,
        how: optedOut ? 'Turned off on their profile' : 'Turned back on on their profile',
      })
    }
    if (labels) await rememberLabels(db, labels)
    return c.json(await getCustomerProfile(db, id, { withPrivate: true }))
  })

  // Block (spam, scams): their chats close, and new messages are kept without waking the AI or the team.
  app.post(
    '/:id/block',
    can('update', 'Contact'),
    zValidator('json', z.object({ blocked: z.boolean() })),
    async (c) => {
      const id = c.req.param('id')
      const { blocked } = c.req.valid('json')
      const user = c.get('user')
      const [updated] = await db
        .update(contacts)
        .set({ blockedAt: blocked ? new Date() : null })
        .where(eq(contacts.id, id))
        .returning({ id: contacts.id })
      if (!updated) return c.json({ error: 'Contact not found' }, 404)
      const chats = await db
        .update(conversations)
        .set(blocked ? { status: 'resolved', resolvedAt: new Date() } : {})
        .where(eq(conversations.contactId, id))
        .returning({ id: conversations.id })
      if (chats.length) {
        await db.insert(messages).values(
          chats.map((chat) => ({
            conversationId: chat.id,
            direction: 'outbound' as const,
            senderType: 'system' as const,
            content: blocked ? `Blocked by ${user.name}` : `Unblocked by ${user.name}`,
            status: 'sent' as const,
          })),
        )
      }
      return c.json(await getCustomerProfile(db, id, { withPrivate: true }))
    },
  )

  // Orders are business records, so a customer who has ordered is kept.
  app.delete('/:id', can('delete', 'Contact'), async (c) => {
    const id = c.req.param('id')
    const [ordered] = await db.select({ id: orders.id }).from(orders).where(eq(orders.contactId, id)).limit(1)
    if (ordered) return c.json({ error: 'This customer has orders, so they are kept for your records' }, 409)
    const chats = await db.select({ id: conversations.id }).from(conversations).where(eq(conversations.contactId, id))
    const deleted = await db
      .delete(contacts)
      .where(inArray(contacts.id, [id]))
      .returning({ id: contacts.id })
    if (deleted.length === 0) return c.json({ error: 'Contact not found' }, 404)
    // The AI's memory of their chats goes too, not only our rows.
    await forgetChats(chats.map((chat) => chat.id))
    return c.json({ ok: true })
  })

  return app
}
