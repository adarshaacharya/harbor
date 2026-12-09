import {
  type CustomerAttributes,
  type CustomerProfile,
  type FactSource,
  factValues,
  standardPhone,
  withFactSources,
} from '@harbor/shared'
import { and, desc, eq, isNotNull, ne, type SQL, sql } from 'drizzle-orm'
import { checkFieldValues, fieldsOf, withFieldValues } from './customer-fields.ts'
import type { Db } from './index.ts'
import {
  chatCodes,
  contactIdentities,
  contacts,
  conversations,
  inboxes,
  messages,
  workspaceSettings,
} from './schema.ts'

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

/**
 * A customer's profile. The team's screens ask `withPrivate` for the shop's private fields; the AI's never do, so
 * those fields don't reach it at all.
 */
export async function getCustomerProfile(
  db: Db,
  contactId: string,
  { withPrivate = false }: { withPrivate?: boolean } = {},
): Promise<CustomerProfile | undefined> {
  const [contact] = await db.select().from(contacts).where(eq(contacts.id, contactId))
  if (!contact) return undefined
  const identities = await db
    .select({ channel: contactIdentities.channel, externalId: contactIdentities.externalId })
    .from(contactIdentities)
    .where(eq(contactIdentities.contactId, contactId))
  // Phones and emails they proved with a one-time code in a chat.
  const proven = await db
    .selectDistinct({ target: chatCodes.target })
    .from(chatCodes)
    .where(and(eq(chatCodes.contactId, contactId), isNotNull(chatCodes.verifiedAt)))
  return {
    id: contact.id,
    name: contact.name,
    phone: contact.phone,
    email: contact.email,
    attributes: contact.attributes ?? {},
    identities,
    codeVerified: proven.map((p) => p.target),
    labels: contact.labels,
    optedOut: contact.optedOutAt !== null,
    blocked: contact.blockedAt !== null,
    fields: await fieldsOf(db, { open: contact.attributes?.fields, private: contact.privateFields }, { withPrivate }),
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
  Omit<CustomerAttributes, 'fields'> & {
    /** The shop's own fields, by field name; checked against the shop's fields and their options. */
    fields?: Record<string, string>
    /** Preferences or notes that are no longer true, matched by a phrase they contain. */
    forget?: string[]
  }

/**
 * Merges what the AI learned into the profile: scalars overwrite, sizes merge by key,
 * forgotten preferences and notes are removed, new ones append without duplicates (latest 12 kept).
 */
export async function mergeCustomerProfile(
  db: Db,
  contactId: string,
  update: ProfileUpdate,
  /** The chat it was said in, for where each fact came from. */
  from: { conversationId?: string; by?: FactSource['by'] } = {},
) {
  const [shop] = await db.select({ country: workspaceSettings.country }).from(workspaceSettings)
  const phone = update.phone ? (standardPhone(update.phone, shop?.country) ?? update.phone) : update.phone
  const source: FactSource = {
    channel: from.conversationId ? await chatChannel(db, from.conversationId) : null,
    at: new Date().toISOString(),
    by: from.by ?? 'ai',
  }
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(contacts).where(eq(contacts.id, contactId)).for('update')
    if (!current) return undefined
    const attrs = current.attributes ?? {}
    const { open: fields } = await checkFieldValues(tx, update.fields, 'ai')
    const next: CustomerAttributes = {
      ...attrs,
      ...(update.address !== undefined && { address: update.address }),
      ...(update.city !== undefined && { city: update.city }),
      ...(update.language !== undefined && { language: update.language }),
      sizes: { ...attrs.sizes, ...update.sizes },
      preferences: appendUnique(without(attrs.preferences, update.forget), update.preferences),
      notes: appendUnique(without(attrs.notes, update.forget), update.notes),
      fields: withFieldValues(attrs.fields, fields),
    }
    const names = {
      name: update.name !== undefined ? update.name : current.name,
      phone: update.phone !== undefined ? phone : current.phone,
      email: update.email !== undefined ? update.email : current.email,
    }
    next.sources = withFactSources(factValues(current, attrs), factValues(names, next), attrs.sources, source)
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

/** The channel a chat is on. */
export async function chatChannel(db: Db | Tx, conversationId: string) {
  const [row] = await db
    .select({ channel: inboxes.channel })
    .from(conversations)
    .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
    .where(eq(conversations.id, conversationId))
  return row?.channel ?? null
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
    ...profile.fields.filter((f) => f.value).map((f) => `${f.name}: ${f.value}`),
    profile.identities.length > 0 && `Channels: ${profile.identities.map((i) => i.channel).join(', ')}`,
  ].filter(Boolean)
  const missing = profile.fields.filter((f) => !f.value)
  if (missing.length)
    lines.push(
      `Not known yet (the shop's own fields; save them under fields once the customer says):\n${missing.map(describeField).join('\n')}`,
    )
  return lines.join('\n')
}

/** One of the shop's fields as the AI reads it: "- Skin type: what skin they have (one of: dry, oily, normal)". */
const describeField = (f: CustomerProfile['fields'][number]) =>
  `- ${f.name}${f.description ? `: ${f.description}` : ''}${f.options.length ? ` (one of: ${f.options.join(', ')})` : ''}`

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
