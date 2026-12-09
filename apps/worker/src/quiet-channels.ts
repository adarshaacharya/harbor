import { type Db, inboxes, inShop, notifyTeam, sql } from '@harbor/db'
import { log } from '@harbor/log'

/** Only channels busy enough to notice: at least this many customer messages in the last two weeks. */
const MIN_MESSAGES = 20
/** Quiet for this many of its usual gaps between messages (and at least a day) means something broke. */
const GAPS = 8
const MIN_QUIET_HOURS = 24

/**
 * A channel that usually gets messages and suddenly gets none has usually broken quietly: an expired token, a
 * webhook Meta stopped sending, a disconnected number. Nothing fails, so nothing else notices. The team hears once
 * per quiet spell; the mark clears when messages come back.
 */
export async function checkQuietChannels(db: Db) {
  const { rows } = await db.execute<{
    shop_id: string
    id: string
    name: string
    recent: number
    first_at: string | null
    last_at: string | null
    alerted: string | null
  }>(sql`
    select i.shop_id, i.id, i.name, i.config->>'quietAlertedAt' as alerted,
      (select count(*)::int from messages m join conversations c on c.id = m.conversation_id
        where c.inbox_id = i.id and m.direction = 'inbound' and m.created_at > now() - interval '14 days') as recent,
      (select min(m.created_at) from messages m join conversations c on c.id = m.conversation_id
        where c.inbox_id = i.id and m.direction = 'inbound' and m.created_at > now() - interval '14 days') as first_at,
      (select max(m.created_at) from messages m join conversations c on c.id = m.conversation_id
        where c.inbox_id = i.id and m.direction = 'inbound') as last_at
    from inboxes i where i.config->>'disconnectedAt' is null`)
  for (const row of rows) {
    const lastAt = row.last_at ? new Date(row.last_at) : null
    // The usual time between messages while they were coming in, so a channel busy only lately still counts.
    const spanH = lastAt && row.first_at ? (lastAt.getTime() - new Date(row.first_at).getTime()) / 3_600_000 : 0
    const usualGapH = spanH / Math.max(row.recent, 1)
    const quietH = lastAt ? (Date.now() - lastAt.getTime()) / 3_600_000 : 0
    const quiet = row.recent >= MIN_MESSAGES && quietH >= Math.max(MIN_QUIET_HOURS, usualGapH * GAPS)
    if (quiet === Boolean(row.alerted)) continue
    await inShop(row.shop_id, async () => {
      await db
        .update(inboxes)
        .set({
          config: quiet
            ? sql`${inboxes.config} || jsonb_build_object('quietAlertedAt', now()::text)`
            : sql`${inboxes.config} - 'quietAlertedAt'`,
        })
        .where(sql`${inboxes.id} = ${row.id}`)
      if (quiet) {
        await notifyTeam(db, {
          kind: 'setup',
          actorType: 'system',
          body: `${row.name} has had no messages for ${Math.round(quietH)} hours, which isn’t usual. Check it’s still connected in Settings → Channels.`,
        })
      }
    }).catch((err) => log.warn('[quiet-channels]', err instanceof Error ? err.message : err))
  }
}
