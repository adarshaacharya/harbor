import { gotWorse, whatsappHealth } from '@harbor/channels'
import { type Db, decryptSecret, eq, inboxes, inShop, notifyTeam, sql } from '@harbor/db'
import { env } from '@harbor/env'
import { log } from '@harbor/log'
import { type MetaInboxConfig, WHATSAPP_QUALITY } from '@harbor/shared'

/**
 * Reads each connected WhatsApp number's standing with Meta, keeps it on the inbox for Settings → Channels, and tells
 * the team when it got worse (Delyt's account health), so they slow down before WhatsApp limits or blocks it. A
 * number that can't be read is left as it was; sending problems are reported where they happen.
 */
export async function checkWhatsAppHealth(db: Db) {
  const { rows } = await db.execute<{ shop_id: string; id: string }>(sql`
    select shop_id, id from inboxes where channel = 'whatsapp'
      and config->>'accessTokenEncrypted' is not null and config->>'disconnectedAt' is null`)
  for (const { shop_id, id } of rows) {
    await inShop(shop_id, async () => {
      const [inbox] = await db.select().from(inboxes).where(eq(inboxes.id, id))
      if (!inbox) return
      const config = inbox.config as MetaInboxConfig
      const health = await whatsappHealth({
        phoneNumberId: inbox.externalAccountId,
        accessToken: decryptSecret(config.accessTokenEncrypted as string),
        graphVersion: env.META_GRAPH_VERSION,
      })
      await db
        .update(inboxes)
        .set({ config: { ...config, health: { ...health, checkedAt: new Date().toISOString() } } })
        .where(eq(inboxes.id, id))
      if (gotWorse(config.health, health)) {
        const was = config.health ? ` (was ${WHATSAPP_QUALITY[config.health.quality]})` : ''
        await notifyTeam(db, {
          kind: 'setup',
          actorType: 'system',
          body:
            health.status === 'FLAGGED'
              ? `WhatsApp flagged ${inbox.name}: send fewer broadcasts and answer complaints, or it may be limited.`
              : `WhatsApp rates ${inbox.name} ${WHATSAPP_QUALITY[health.quality]} quality${was}. Send fewer broadcasts; at Low it may be limited or blocked.`,
        })
      }
    }).catch((err) => log.warn('[whatsapp-health]', err instanceof Error ? err.message : err))
  }
}
