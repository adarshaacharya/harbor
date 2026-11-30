import { and, eq, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { contacts } from './schema.ts'

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/**
 * Every column that points at a customer, read from the database itself so a table added later is never missed.
 * Their buying summary (one row per customer) is dropped and worked out again instead.
 */
async function customerLinks(tx: Tx) {
  // pg_constraint, not information_schema: the app's role only sees its own tables there.
  const { rows } = await tx.execute<{ table_name: string; column_name: string }>(sql`
    select c.conrelid::regclass::text as table_name, a.attname as column_name
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
    where c.contype = 'f' and c.confrelid = 'public.contacts'::regclass
      and c.conrelid <> 'public.customer_insights'::regclass`)
  return rows.map((r) => [r.table_name, r.column_name] as const)
}

export class MergeError extends Error {}

/**
 * Two records of one person (found by WhatsApp and again by Instagram, or typed in by hand) become one. Everything
 * linked to `fromId` moves to `intoId`; a row that would clash with one the kept customer already has (one per
 * customer) is dropped. The kept customer's details win; the other fills in what's missing, labels are combined,
 * and an opt-out or a block on either stays. Their buying summary is worked out again afterwards by the caller.
 */
export async function mergeContacts(db: Db, fromId: string, intoId: string) {
  if (fromId === intoId) throw new MergeError('Pick two different customers')
  return db.transaction(async (tx) => {
    const [from] = await tx.select().from(contacts).where(eq(contacts.id, fromId)).for('update')
    const [into] = await tx.select().from(contacts).where(eq(contacts.id, intoId)).for('update')
    if (!from || !into) throw new MergeError('Customer not found')
    for (const [table, column] of await customerLinks(tx)) await moveRows(tx, table, column, fromId, intoId)
    // Their buying summary is per customer: the kept one's is recomputed.
    await tx.execute(sql`delete from customer_insights where contact_id = ${fromId}`)
    await tx
      .update(contacts)
      .set({
        name: into.name ?? from.name,
        phone: into.phone ?? from.phone,
        email: into.email ?? from.email,
        attributes: {
          ...from.attributes,
          ...into.attributes,
          sources: { ...from.attributes.sources, ...into.attributes.sources },
        },
        privateFields: { ...from.privateFields, ...into.privateFields },
        labels: [...new Set([...into.labels, ...from.labels])],
        optedOutAt: into.optedOutAt ?? from.optedOutAt,
        blockedAt: into.blockedAt ?? from.blockedAt,
      })
      .where(eq(contacts.id, intoId))
    await tx.delete(contacts).where(and(eq(contacts.id, fromId)))
    return { kept: intoId, moved: fromId }
  })
}

/** Moves one table's rows; a row that clashes with a unique row the kept customer has is left to be deleted. */
async function moveRows(tx: Tx, table: string, column: string, fromId: string, intoId: string) {
  const t = sql.raw(
    table
      .split('.')
      .map((p) => `"${p.replaceAll('"', '')}"`)
      .join('.'),
  )
  const c = sql.identifier(column)
  await tx.execute(sql`savepoint merge_move`)
  try {
    await tx.execute(sql`update ${t} set ${c} = ${intoId} where ${c} = ${fromId}`)
    await tx.execute(sql`release savepoint merge_move`)
  } catch (err) {
    await tx.execute(sql`rollback to savepoint merge_move`)
    if (
      (err as { cause?: { code?: string }; code?: string }).cause?.code !== '23505' &&
      (err as { code?: string }).code !== '23505'
    )
      throw err
    // Row by row, so only the clashing ones are dropped.
    const { rows } = await tx.execute<{ ctid: string }>(sql`select ctid::text from ${t} where ${c} = ${fromId}`)
    for (const { ctid } of rows) {
      await tx.execute(sql`savepoint merge_row`)
      try {
        await tx.execute(sql`update ${t} set ${c} = ${intoId} where ctid = ${ctid}::tid`)
        await tx.execute(sql`release savepoint merge_row`)
      } catch {
        await tx.execute(sql`rollback to savepoint merge_row`)
        await tx.execute(sql`delete from ${t} where ctid = ${ctid}::tid`)
      }
    }
  }
}

/**
 * A phone or email a customer's own channel proves: the WhatsApp number they write from, the address they email from.
 * So does one they proved with a one-time code. One typed in a chat (and saved by the AI) or by a teammate proves
 * nothing: anyone can type someone else's number.
 */
const PROVEN = sql`(
  select contact_id, 'phone' as reason, right(regexp_replace(external_id, '\\D', '', 'g'), 9) as k
    from contact_identities where channel = 'whatsapp'
  union all
  select contact_id, 'email', lower(trim(external_id)) from contact_identities where channel = 'email'
  union all
  select contact_id, case when via = 'email' then 'email' else 'phone' end,
    case when via = 'email' then lower(target) else right(regexp_replace(target, '\\D', '', 'g'), 9) end
    from chat_codes where verified_at is not null
)`

/**
 * Customers who look like the same person: the same phone (last 9 digits) or the same email. Pairs, newest first,
 * each side saying whether its own channel proves the shared detail, so the team checks before merging what one of
 * them only typed (merged, they'd see each other's orders).
 */
export async function duplicateContacts(db: Db) {
  const { rows } = await db.execute<{
    a: string
    b: string
    a_name: string | null
    b_name: string | null
    reason: string
    a_proven: boolean
    b_proven: boolean
  }>(sql`
    with keyed as (
      select id, name, created_at, 'phone' as reason, right(regexp_replace(phone, '\\D', '', 'g'), 9) as k
        from contacts where phone is not null and length(regexp_replace(phone, '\\D', '', 'g')) >= 7
      union all
      select id, name, created_at, 'email', lower(trim(email)) from contacts where email is not null and email <> ''
    )
    , proven as ${PROVEN}
    select pairs.*,
      exists (select 1 from proven p where p.contact_id = pairs.a and p.reason = pairs.reason and p.k = pairs.k) as a_proven,
      exists (select 1 from proven p where p.contact_id = pairs.b and p.reason = pairs.reason and p.k = pairs.k) as b_proven
    from (
      select distinct on (least(x.id, y.id), greatest(x.id, y.id))
        x.id as a, y.id as b, x.name as a_name, y.name as b_name, x.reason, x.k, y.created_at as newest
      from keyed x join keyed y on x.reason = y.reason and x.k = y.k and x.created_at < y.created_at
      order by least(x.id, y.id), greatest(x.id, y.id)
    ) pairs order by newest desc limit 50`)
  // `a` is the older record: the one kept by default.
  return rows.map((r) => ({
    keep: { id: r.a, name: r.a_name, proven: r.a_proven },
    merge: { id: r.b, name: r.b_name, proven: r.b_proven },
    reason: r.reason as 'phone' | 'email',
  }))
}

/**
 * Whether two customers share a phone or email that both of their own channels prove (the same WhatsApp number, the
 * same email address they write from). Anything less needs the team to say they're sure before a merge.
 */
export async function provenSamePerson(db: Db, a: string, b: string) {
  const { rows } = await db.execute<{ same: boolean }>(sql`
    with proven as ${PROVEN}
    select exists (select 1 from proven x join proven y on x.reason = y.reason and x.k = y.k
      where x.contact_id = ${a} and y.contact_id = ${b}) as same`)
  return Boolean(rows[0]?.same)
}
