/**
 * For the browser test of giveaways, on the dev shop only: comments on a posted post (`seed <externalPostId>
 * <accountId>`): two people who said "done" (one of them twice), one who didn't, a hidden one and the shop's own
 * reply. `clean <externalPostId>` removes them again.
 *
 *   npx tsx --env-file=../../.env scripts/e2e-giveaway.ts seed <externalPostId> <accountId>
 */
import { and, eq, getDb, inShop, socialComments, sql } from '@harbor/db'

const [action, postId, accountId] = process.argv.slice(2)
const db = getDb()
const { rows } = await db.execute<{ shop_id: string }>(sql`
  select m.organization_id as shop_id from members m join users u on u.id = m.user_id
  where u.email = 'e2e-owner@harbor.test' limit 1`)
const shopId = rows[0]?.shop_id
if (!shopId || !postId) throw new Error('Use: seed <externalPostId> <accountId> | clean <externalPostId>')

await inShop(shopId, async () => {
  await db
    .delete(socialComments)
    .where(and(eq(socialComments.postId, postId), sql`${socialComments.commentId} like 'e2e-gw-%'`))
  if (action === 'seed' && accountId) {
    const c = (n: string, fromId: string, fromName: string, text: string, hidden = false) => ({
      channel: 'messenger' as const,
      accountId,
      commentId: `e2e-gw-${n}`,
      postId,
      fromId,
      fromName,
      text,
      dmStatus: 'skipped' as const,
      hiddenAt: hidden ? new Date() : null,
    })
    await db
      .insert(socialComments)
      .values([
        c('1', 'gw-asha', 'Asha Thapa', 'Done! Tagged @mina'),
        c('2', 'gw-asha', 'Asha Thapa', 'done again'),
        c('3', 'gw-ram', 'Ram KC', 'done, love it'),
        c('4', 'gw-hari', 'Hari B', 'How much is this?'),
        c('5', 'gw-spam', 'Spam Bot', 'done buy followers', true),
        c('6', accountId, 'The shop', 'Good luck everyone, done!'),
      ])
  }
  console.log('{}')
})
process.exit(0)
