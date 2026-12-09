import { type Db, inShop, listTargets, notifyTeam, sql, targets } from '@harbor/db'
import { log } from '@harbor/log'
import { formatMoney } from '@harbor/shared'

/**
 * The daily check-in on each running target: one that fell behind where it should be by now tells the team once a
 * day, pointing to Targets to plan again. Nothing is changed or sent; the owner decides.
 */
export async function checkTargets(db: Db) {
  const { rows } = await db.execute<{ shop_id: string }>(
    sql`select distinct shop_id from targets where stopped_at is null and ends_at > now()`,
  )
  for (const { shop_id } of rows) {
    await inShop(shop_id, async () => {
      for (const t of await listTargets(db)) {
        if (t.state !== 'behind') continue
        // Claimed in one update, so two workers can't both tell.
        const { rows: claimed } = await db.execute(sql`
          update ${targets} set behind_alert_at = now()
          where id = ${t.id} and (behind_alert_at is null or behind_alert_at < now() - interval '22 hours')
          returning id`)
        if (claimed.length === 0) continue
        const gap = t.expected - t.done
        const by =
          t.measure === 'sales'
            ? formatMoney(gap, t.currency)
            : `${Math.ceil(gap)} ${t.measure === 'orders' ? 'orders' : 'customers'}`
        await notifyTeam(db, {
          kind: 'target',
          actorType: 'system',
          body: `${t.name} is behind by ${by}, with ${t.daysLeft} days left. Plan again on Targets.`,
        })
      }
    }).catch((err) => log.warn('[targets]', err instanceof Error ? err.message : err))
  }
}
