import { type CustomerAttributes, type CustomerProfile, standardPhone } from '@omni/shared'
import { and, desc, eq, ne, type SQL, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { contactIdentities, contacts, conversations, inboxes, messages, workspaceSettings } from './schema.ts'

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

const textArray = (names: string[]) =>
  sql`array[${sql.join(
    names.map((n) => sql`${n}`),
    sql`, `,
  )}]::text[]`
/** The customer a chat belongs to. Labels live on the customer, so every chat of theirs shows them. */
const customerOf = (conversationId: string): SQL =>
  sql`${contacts.id} = (select contact_id from ${conversations} where id = ${conversationId})`

/** Adds labels to the customer of a chat (from the inbox, the AI or an automation). */
export async function addChatLabels(db: Db | Tx, conversationId: string, names: string[]) {
  if (names.length === 0) return
  await db
    .update(contacts)
    .set({ labels: sql`array(select distinct unnest(${contacts.labels} || ${textArray(names)}))` })
    .where(customerOf(conversationId))
}

/** Replaces the labels of a chat's customer. */
export async function setChatLabels(db: Db | Tx, conversationId: string, names: string[]) {
  await db
    .update(contacts)
    .set({ labels: [...new Set(names)] })
    .where(customerOf(conversationId))
}

/** The AI keeps its notes short, like a person's memory: the oldest drop off as new ones come in. */
const MAX_LIST = 12

export async function getCustomerProfile(db: Db, contactId: string): Promise<CustomerProfile | undefined> {
  const [contact] = await db.select().from(contacts).where(eq(contacts.id, contactId))
  if (!contact) return undefined
  const identities = await db
    .select({ channel: contactIdentities.channel, externalId: contactIdentities.externalId })
    .from(contactIdentities)
    .where(eq(contactIdentities.contactId, contactId))
  return {
    id: contact.id,
    name: contact.name,
    phone: contact.phone,
    email: contact.email,
    attributes: contact.attributes ?? {},
    identities,
    labels: contact.labels,
    optedOut: contact.optedOutAt !== null,
  }
}

function appendUnique(existing: string[] = [], added: string[] = []) {
  const seen = new Set(existing.map((v) => v.toLowerCase()))
  const merged = [...existing]
  for (const value of added) {
    if (value && !seen.has(value.toLowerCase())) {
      merged.push(value)
      seen.add(value.toLowerCase())
    }
  }
  return merged.slice(-MAX_LIST)
}

/** Drops preferences or notes that contain any of the forgotten phrases. */
function without(values: string[] = [], forget: string[] = []) {
  const phrases = forget.map((f) => f.trim().toLowerCase()).filter(Boolean)
  return phrases.length ? values.filter((v) => !phrases.some((p) => v.toLowerCase().includes(p))) : values
}

export type ProfileUpdate = Partial<Pick<CustomerProfile, 'name' | 'phone' | 'email'>> &
  CustomerAttributes & {
    /** Preferences or notes that are no longer true, matched by a phrase they contain. */
    forget?: string[]
  }

/**
 * Merges what the AI learned into the profile: scalars overwrite, sizes merge by key,
 * forgotten preferences and notes are removed, new ones append without duplicates (latest 12 kept).
 */
export async function mergeCustomerProfile(db: Db, contactId: string, update: ProfileUpdate) {
  const [shop] = await db.select({ country: workspaceSettings.country }).from(workspaceSettings)
  const phone = update.phone ? (standardPhone(update.phone, shop?.country) ?? update.phone) : update.phone
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(contacts).where(eq(contacts.id, contactId)).for('update')
    if (!current) return undefined
    const attrs = current.attributes ?? {}
    const next: CustomerAttributes = {
      ...attrs,
      ...(update.address !== undefined && { address: update.address }),
      ...(update.city !== undefined && { city: update.city }),
      ...(update.language !== undefined && { language: update.language }),
      sizes: { ...attrs.sizes, ...update.sizes },
      preferences: appendUnique(without(attrs.preferences, update.forget), update.preferences),
      notes: appendUnique(without(attrs.notes, update.forget), update.notes),
    }
    await tx
      .update(contacts)
      .set({
        attributes: next,
        ...(update.name !== undefined && { name: update.name }),
        ...(update.phone !== undefined && { phone }),
        ...(update.email !== undefined && { email: update.email }),
      })
      .where(eq(contacts.id, contactId))
    return next
  })
}

/** Renders the profile as plain lines for the agent's instructions. Empty fields are left out. */
export function describeProfile(profile: CustomerProfile) {
  const a = profile.attributes
  const lines = [
    profile.name && `Name: ${profile.name}`,
    profile.phone && `Phone: ${profile.phone}`,
    profile.email && `Email: ${profile.email}`,
    a.address && `Address: ${a.address}`,
    a.city && `City: ${a.city}`,
    a.language && `Preferred language: ${a.language}`,
    a.sizes &&
      Object.keys(a.sizes).length > 0 &&
      `Sizes: ${Object.entries(a.sizes)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')}`,
    a.preferences?.length && `Preferences: ${a.preferences.join('; ')}`,
    a.notes?.length && `Notes: ${a.notes.join('; ')}`,
    profile.identities.length > 0 && `Channels: ${profile.identities.map((i) => i.channel).join(', ')}`,
  ].filter(Boolean)
  return lines.join('\n')
}

/** The customer's other chats, newest first, with the summary the AI keeps of each. */
export async function pastChats(
  db: Db,
  contactId: string,
  { except, limit = 3 }: { except?: string; limit?: number } = {},
) {
  return db
    .select({
      id: conversations.id,
      channel: inboxes.channel,
      summary: conversations.summary,
      lastMessageAt: conversations.lastMessageAt,
    })
    .from(conversations)
    .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
    .where(and(eq(conversations.contactId, contactId), except ? ne(conversations.id, except) : undefined))
    .orderBy(desc(conversations.lastMessageAt))
    .limit(limit)
}

export type PastChat = Awaited<ReturnType<typeof pastChats>>[number]

/** The team's notes the AI follows for this customer (from any of their chats), newest first. */
export async function notesForAi(db: Db, contactId: string, limit = 10): Promise<string[]> {
  const rows = await db
    .select({ content: messages.content })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(
      and(
        eq(conversations.contactId, contactId),
        eq(messages.isPrivate, true),
        eq(messages.forAi, true),
        ne(messages.content, ''),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(limit)
  return rows.map((r) => r.content)
}
