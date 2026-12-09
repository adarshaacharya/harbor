import type { AudienceCondition, BroadcastAudience, ContactSegment } from '@harbor/shared'
import { and, eq, isNull, or, type SQL, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { contactIdentities, contacts } from './schema.ts'

// Written against "contacts" by name: inside select lists drizzle drops the table from column names,
// which would make these subqueries compare against their own tables.

/** The customer's insights row matches the condition (written against the row as "ci"). */
const insight = (condition: SQL) =>
  sql`exists (select 1 from customer_insights ci where ci.contact_id = "contacts"."id" and ${condition})`

/** Expected to order within the next seven days by their buying rhythm. */
export const dueSoon = sql`ci.next_due_at between now() and now() + interval '7 days' and ci.stage <> 'lapsed'`

/** Buyers have an order that was not cancelled; leads have none. Other groups come from the buying insights. */
export function segmentFilter(segment: ContactSegment): SQL | undefined {
  const bought = sql`exists (select 1 from orders o where o.contact_id = "contacts"."id" and o.status <> 'cancelled')`
  switch (segment) {
    case 'all':
      return undefined
    case 'buyers':
      return bought
    case 'leads':
      return sql`not ${bought}`
    case 'vip':
      return insight(sql`ci.vip`)
    case 'due_soon':
      return insight(dueSoon)
    default:
      return insight(sql`ci.stage = ${segment}`)
  }
}

/** The customer carries the label. */
export const labelFilter = (label: string) => sql`${label} = any("contacts"."labels")`

/** Orders a customer placed that weren't cancelled (written against the row as "o"). */
const theirOrders = sql`from orders o where o.contact_id = "contacts"."id" and o.status <> 'cancelled'`

/** One condition of a "customers who match" audience, as a filter on contacts. */
export function conditionFilter(c: AudienceCondition): SQL {
  switch (c.field) {
    case 'group':
      return segmentFilter(c.is) ?? sql`true`
    case 'label':
      return labelFilter(c.is)
    case 'custom':
      // Private fields live apart from the AI's view (contacts.private_fields); the team's audiences may use both.
      return sql`lower(coalesce("contacts"."attributes"->'fields'->>${c.fieldId}, "contacts"."private_fields"->>${c.fieldId})) = lower(${c.is})`
    case 'city':
      return sql`lower(trim("contacts"."attributes"->>'city')) = lower(${c.is})`
    case 'orders':
      return sql`(select count(*) ${theirOrders}) >= ${c.atLeast}`
    case 'ordered-within':
      return sql`exists (select 1 ${theirOrders} and o.created_at > now() - make_interval(days => ${c.days}))`
    case 'not-ordered-for':
      return sql`exists (select 1 ${theirOrders}) and not exists (select 1 ${theirOrders} and o.created_at > now() - make_interval(days => ${c.days}))`
  }
}

/** Who an audience means, before the channel and consent rules below. */
function audienceFilter(audience: BroadcastAudience) {
  switch (audience.type) {
    case 'label':
      return labelFilter(audience.label)
    case 'retry':
      return failedIn(audience.broadcastId)
    case 'match': {
      const each = audience.conditions.map(conditionFilter)
      return audience.match === 'all' ? and(...each) : or(...each)
    }
    default:
      return segmentFilter(audience.type)
  }
}

/** Customers a broadcast's message failed to reach. */
const failedIn = (broadcastId: string) =>
  sql`${contacts.id} in (select r.contact_id from broadcast_recipients r join messages m on m.id = r.message_id
    where r.broadcast_id = ${broadcastId} and m.status = 'failed')`

/** Who a broadcast reaches: customers with a WhatsApp number who have not opted out. */
export async function audienceContacts(db: Db, audience: BroadcastAudience) {
  return db
    .select({ id: contacts.id, name: contacts.name, waId: contactIdentities.externalId })
    .from(contacts)
    .innerJoin(
      contactIdentities,
      and(eq(contactIdentities.contactId, contacts.id), eq(contactIdentities.channel, 'whatsapp')),
    )
    .where(and(isNull(contacts.optedOutAt), isNull(contacts.blockedAt), audienceFilter(audience)))
}
