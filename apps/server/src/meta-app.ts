import { randomBytes } from 'node:crypto'
import { type Db, decryptSecret, encryptSecret, eq, metaApps } from '@harbor/db'
import type { MetaAppPublic } from '@harbor/shared'

/**
 * A shop's Meta app (see the meta_apps table). Each shop has its own webhook address, so a webhook's signature
 * is checked against that shop's secret, and one shop's Meta app never has to match another's.
 */

const key = (bytes: number) => randomBytes(bytes).toString('base64url')

/** The current shop's Meta app, made on first use so the dialog has an address and verify token to show. */
export async function shopMetaApp(db: Db): Promise<typeof metaApps.$inferSelect> {
  const [found] = await db.select().from(metaApps)
  if (found) return found
  await db
    .insert(metaApps)
    .values({ webhookKey: `wh_${key(18)}`, verifyToken: key(24) })
    .onConflictDoNothing()
  const [made] = await db.select().from(metaApps)
  if (!made) throw new Error('Could not set up the shop’s Meta app')
  return made
}

export const publicMetaApp = (app: typeof metaApps.$inferSelect): MetaAppPublic => ({
  webhookKey: app.webhookKey,
  verifyToken: app.verifyToken,
  secretHint: app.secretHint,
})

/** Saves the app secret for the current shop. */
export async function saveMetaAppSecret(db: Db, appSecret: string) {
  const app = await shopMetaApp(db)
  await db
    .update(metaApps)
    .set({ appSecretEncrypted: encryptSecret(appSecret), secretHint: appSecret.slice(-4) })
    .where(eq(metaApps.id, app.id))
}

/**
 * The Meta app a webhook address belongs to, for the public webhook route (no shop is signed in there, so this
 * reads across shops by the address key, as the website chat does with its key).
 */
export async function metaAppByKey(db: Db, webhookKey: string) {
  const [app] = await db.select().from(metaApps).where(eq(metaApps.webhookKey, webhookKey))
  if (!app) return null
  return {
    shopId: app.shopId,
    verifyToken: app.verifyToken,
    appSecret: app.appSecretEncrypted ? decryptSecret(app.appSecretEncrypted) : null,
  }
}
