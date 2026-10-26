import type { BroadcastAudience, ContactSegment } from '@omni/shared'
import { and, eq, isNull, type SQL, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { contactIdentities, contacts } from './schema.ts'

// Written against "contacts" by name: inside select lists drizzle drops the table from column names,
// which would make these subqueries compare against their own tables.

/** Buyers have an order that was not cancelled; leads have none. */
export function segmentFilter(segment: ContactSegment): SQL | undefined {
  const bought = sql`exists (select 1 from orders o where o.contact_id = "contacts"."id" and o.status <> 'cancelled')`
  if (segment === 'buyers') return bought
  if (segment === 'leads') return sql`not ${bought}`
  return undefined
}

/** The customer carries the label, or one of their chats does. */
export const labelFilter = (label: string) =>
  sql`(${label} = any("contacts"."labels") or exists (select 1 from conversations cv
    where cv.contact_id = "contacts"."id" and ${label} = any(cv.labels)))`

/** Who a broadcast reaches: customers with a WhatsApp number who have not opted out. */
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
        audience.type === 'label' ? labelFilter(audience.label) : segmentFilter(audience.type),
      ),
    )
}
