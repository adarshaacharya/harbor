import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { Db } from './index.ts'

/**
 * Secrets at rest (AI and channel keys, bot tokens, passwords): AES-256-GCM with a random 12-byte nonce, so a
 * changed or swapped byte fails to open instead of decrypting to garbage. Stored as "v2.<key id>.<iv>.<tag>.<data>"
 * in base64url. The key id lets ENCRYPTION_KEY be rotated: old keys stay in ENCRYPTION_KEYS_OLD until
 * `pnpm --filter @omni/db secrets:rotate` has re-encrypted everything with the new one.
 */
type Key = { id: string; bytes: Buffer }

const keyOf = (bytes: Buffer): Key => ({ id: createHash('sha256').update(bytes).digest('hex').slice(0, 8), bytes })

function parseKey(raw: string, name: string): Key {
  const bytes = Buffer.from(raw.trim(), 'base64')
  if (bytes.length !== 32)
    throw new Error(`${name} must be 32 bytes in base64 (make one with: openssl rand -base64 32)`)
  return keyOf(bytes)
}

let loaded: { current: Key; byId: Map<string, Key>; legacy: Buffer | null } | undefined

function keys() {
  if (loaded) return loaded
  const auth = process.env.BETTER_AUTH_SECRET
  const raw = process.env.ENCRYPTION_KEY
  // Installs from before ENCRYPTION_KEY derive one from the auth secret, so they keep working until they set it.
  const current = raw
    ? parseKey(raw, 'ENCRYPTION_KEY')
    : auth
      ? keyOf(Buffer.from(hkdfSync('sha256', auth, 'omni', 'omni-secrets-v2', 32)))
      : undefined
  if (!current) throw new Error('ENCRYPTION_KEY is not set')
  const old = (process.env.ENCRYPTION_KEYS_OLD ?? '')
    .split(',')
    .filter((k) => k.trim())
    .map((k) => parseKey(k, 'ENCRYPTION_KEYS_OLD'))
  loaded = {
    current,
    byId: new Map([current, ...old].map((k) => [k.id, k])),
    // v1 values were keyed by a plain hash of the auth secret.
    legacy: auth ? createHash('sha256').update(`${auth}:omni-secrets`).digest() : null,
  }
  return loaded
}

export function encryptSecret(plain: string) {
  const key = keys().current
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key.bytes, iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v2', key.id, ...[iv, cipher.getAuthTag(), data].map((p) => p.toString('base64url'))].join('.')
}

function open(key: Buffer, iv: string, tag: string, data: string) {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
}

export function decryptSecret(stored: string) {
  const parts = stored.split('.')
  if (parts[0] === 'v2' && parts.length === 5) {
    const [, id, iv, tag, data] = parts as [string, string, string, string, string]
    const key = keys().byId.get(id)
    if (!key)
      throw new Error(`Secret was encrypted with a key that is not set (id ${id}); add it to ENCRYPTION_KEYS_OLD`)
    return open(key.bytes, iv, tag, data)
  }
  if (parts[0] === 'v1' && parts.length === 4) {
    const legacy = keys().legacy
    if (!legacy) throw new Error('BETTER_AUTH_SECRET is needed to read secrets saved before ENCRYPTION_KEY')
    const [, iv, tag, data] = parts as [string, string, string, string]
    return open(legacy, iv, tag, data)
  }
  throw new Error('Unrecognised secret format')
}

/** Whether the secret is already under the current key, so rotation can skip it. */
const isCurrent = (stored: string) => stored.startsWith(`v2.${keys().current.id}.`)

/** Every encrypted column: [table, column]. JSON configs hold theirs under keys ending in "Encrypted". */
const COLUMNS = [
  ['ai_settings', 'api_key_encrypted'],
  ['ai_settings', 'voice_key_encrypted'],
  ['ai_settings', 'embedding_key_encrypted'],
  ['ai_settings', 'checks_key_encrypted'],
  ['ai_settings', 'photo_key_encrypted'],
  ['push_keys', 'private_key_encrypted'],
  ['payment_providers', 'credentials_encrypted'],
  ['ai_tools', 'secret_encrypted'],
  ['telegram_bots', 'token_encrypted'],
] as const
const JSON_COLUMNS = [['inboxes', 'config']] as const

/**
 * Re-encrypts every stored secret with the current ENCRYPTION_KEY (and moves v1 values to v2). Run with the
 * owner connection, which sees every shop. Returns how many values changed.
 */
export async function rotateSecrets(db: Db) {
  let changed = 0
  for (const [table, column] of COLUMNS) {
    const { rows } = await db.execute<{ value: string }>(
      sql`select ${sql.identifier(column)} as value from ${sql.identifier(table)} where ${sql.identifier(column)} is not null`,
    )
    for (const { value } of rows) {
      if (isCurrent(value)) continue
      // Every encrypted value is unique (random nonce), so it identifies its own row.
      await db.execute(
        sql`update ${sql.identifier(table)} set ${sql.identifier(column)} = ${encryptSecret(decryptSecret(value))}
            where ${sql.identifier(column)} = ${value}`,
      )
      changed++
    }
  }
  for (const [table, column] of JSON_COLUMNS) {
    const { rows } = await db.execute<{ id: string; value: Record<string, unknown> }>(
      sql`select id::text as id, ${sql.identifier(column)} as value from ${sql.identifier(table)}`,
    )
    for (const row of rows) {
      const next = { ...row.value }
      let dirty = false
      for (const [k, v] of Object.entries(next)) {
        if (k.endsWith('Encrypted') && typeof v === 'string' && !isCurrent(v)) {
          next[k] = encryptSecret(decryptSecret(v))
          dirty = true
        }
      }
      if (!dirty) continue
      await db.execute(
        sql`update ${sql.identifier(table)} set ${sql.identifier(column)} = ${JSON.stringify(next)}::jsonb
            where id::text = ${row.id}`,
      )
      changed++
    }
  }
  return changed
}
