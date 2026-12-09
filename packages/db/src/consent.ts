import type { ConsentEntry } from '@harbor/shared'
import { desc, eq } from 'drizzle-orm'
import { users } from './auth-schema.ts'
import type { Db } from './index.ts'
import { consentLog, contacts } from './schema.ts'

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/**
 * Turns broadcasts off or on for a customer, and logs who did it and how, in one step: every change to consent goes
 * through here, so the register never misses one.
 */
export async function setBroadcastConsent(
  db: Db | Tx,
  contactId: string,
  change: { optedOut: boolean; by: 'customer' | 'team'; userId?: string | null; how: string },
) {
  await db
    .update(contacts)
    .set({ optedOutAt: change.optedOut ? new Date() : null })
    .where(eq(contacts.id, contactId))
  await db.insert(consentLog).values({
    contactId,
    optedOut: change.optedOut,
    by: change.by,
    userId: change.userId ?? null,
    how: change.how,
  })
}

/** The latest changes to who gets broadcasts, newest first. */
export async function consentEntries(db: Db, limit = 100): Promise<ConsentEntry[]> {
  const rows = await db
    .select({
      id: consentLog.id,
      contactId: consentLog.contactId,
      name: contacts.name,
      phone: contacts.phone,
      optedOut: consentLog.optedOut,
      by: consentLog.by,
      teammate: users.name,
      how: consentLog.how,
      at: consentLog.createdAt,
    })
    .from(consentLog)
    .innerJoin(contacts, eq(contacts.id, consentLog.contactId))
    .leftJoin(users, eq(users.id, consentLog.userId))
    .orderBy(desc(consentLog.createdAt))
    .limit(limit)
  return rows.map((r) => ({
    id: r.id,
    contact: { id: r.contactId, name: r.name ?? r.phone ?? 'A customer' },
    optedOut: r.optedOut,
    by: r.by,
    teammate: r.teammate,
    how: r.how,
    at: r.at.toISOString(),
  }))
}
