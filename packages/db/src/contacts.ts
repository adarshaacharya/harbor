import type { CustomerAttributes, CustomerProfile } from '@omni/shared'
import { eq } from 'drizzle-orm'
import type { Db } from './index.ts'
import { contactIdentities, contacts } from './schema.ts'

const MAX_LIST = 30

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

export type ProfileUpdate = Partial<Pick<CustomerProfile, 'name' | 'phone' | 'email'>> & CustomerAttributes

/**
 * Merges what the AI learned into the profile: scalars overwrite, sizes merge by key,
 * preferences and notes append without duplicates (latest 30 kept).
 */
export async function mergeCustomerProfile(db: Db, contactId: string, update: ProfileUpdate) {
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
      preferences: appendUnique(attrs.preferences, update.preferences),
      notes: appendUnique(attrs.notes, update.notes),
    }
    await tx
      .update(contacts)
      .set({
        attributes: next,
        ...(update.name !== undefined && { name: update.name }),
        ...(update.phone !== undefined && { phone: update.phone }),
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
