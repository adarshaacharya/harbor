import type { BroadcastAudience, ContactSegment } from '@omni/shared'
import { and, eq, isNull, type SQL, sql } from 'drizzle-orm'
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

/** Who a broadcast reaches: customers with a WhatsApp number who have not opted out. */
/** Customers a broadcast's message failed to reach. */
const failedIn = (broadcastId: string) =>
  sql`${contacts.id} in (select r.contact_id from broadcast_recipients r join messages m on m.id = r.message_id
    where r.broadcast_id = ${broadcastId} and m.status = 'failed')`

export async function audienceContacts(db: Db, audience: BroadcastAudience) {
  return db
    .select({ id: contacts.id, name: contacts.name, waId: contactIdentities.externalId })
    .from(contacts)
    .innerJoin(
      contactIdentities,
      and(eq(contactIdentities.contactId, contacts.id), eq(contactIdentities.channel, 'whatsapp')),
    )
    .where(
      and(
        isNull(contacts.optedOutAt),
        audience.type === 'label'
          ? labelFilter(audience.label)
          : audience.type === 'retry'
            ? failedIn(audience.broadcastId)
            : segmentFilter(audience.type),
      ),
    )
}
