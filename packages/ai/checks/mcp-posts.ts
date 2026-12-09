import { getDb, inShop, posts, sql } from '@harbor/db'
import { log } from '@harbor/log'

/**
 * Checks posting over the shop's MCP server on the dev database, with no model and no real Meta calls: an outside
 * agent sees recent posts, a post with confirmed=false only shows its card and saves nothing, a read-only token
 * can't post, and confirmed=true schedules it (as the token's owner, with the post.scheduled event). Saving an idea
 * keeps a draft with no time. Uses the sample accounts from packages/posts/scripts/demo.ts, and removes what it adds.
 *
 *   pnpm --filter @harbor/ai check:mcp-posts
 */
// Through the package's entry, as the server loads it.
const { runAsMcpCaller, shopMcpServer } = await import('../src/index.ts')

const db = getDb()
let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const { rows } = await db.execute<{ shop_id: string; user_id: string; name: string }>(sql`
  select m.organization_id as shop_id, m.user_id, u.name from members m join users u on u.id = m.user_id
  where m.role = 'owner' order by m.created_at limit 1`)
const owner = rows[0]
if (!owner) throw new Error('The dev database needs a shop with an owner')

const tools = (await shopMcpServer().getToolListInfo()).tools.map((t) => t.name)
/** Calls one of the server's tools in-process, as an outside agent's call would run. */
const tool = (id: string) => async (input: unknown) => {
  const result = await shopMcpServer().executeTool(id, input)
  return (result.status === 'completed' ? result.output : { error: 'suspended' }) as Record<string, unknown>
}

log.info('# Posting over MCP\n')
check(
  'the server offers recent posts, scheduling a post and saving an idea',
  ['recent-posts', 'schedule-post', 'save-post-idea'].every((t) => tools.includes(t)),
  tools.join(', '),
)

const added: string[] = []
await inShop(owner.shop_id, async () => {
  const caller = { userId: owner.user_id, userName: owner.name, role: 'owner' as const }
  const account = await db.execute<{ id: string }>(sql`select id from inboxes where external_account_id = 'demo-page'`)
  if (!account.rows[0])
    throw new Error('Add the sample accounts first: npx tsx --env-file=../../.env scripts/demo.ts in packages/posts')
  const before = (await db.select({ id: posts.id }).from(posts)).length
  const input = {
    words: 'Weekend restock: kurtas in every size are back.',
    accounts: ['facebook'],
    products: [],
    at: new Date(Date.now() + 2 * 86_400_000).toISOString(),
    why: 'Check from an outside agent',
  }
  try {
    const recent = await runAsMcpCaller({ ...caller, scope: 'read' }, () => tool('recent-posts')({}))
    check(
      'an outside agent reads recent posts',
      !('error' in recent) || !recent.error,
      JSON.stringify(recent).slice(0, 200),
    )

    const readOnly = await runAsMcpCaller({ ...caller, scope: 'read' }, () =>
      tool('schedule-post')({ ...input, confirmed: true }),
    )
    check('a read-only token can’t post', readOnly.ok === false && /only look things up/.test(String(readOnly.error)))

    const preview = await runAsMcpCaller({ ...caller, scope: 'write' }, () =>
      tool('schedule-post')({ ...input, confirmed: false }),
    )
    const after = (await db.select({ id: posts.id }).from(posts)).length
    check(
      'confirmed=false shows the card and saves nothing',
      preview.needsConfirmation === true && Boolean(preview.preview) && after === before,
      JSON.stringify(preview).slice(0, 300),
    )

    const done = await runAsMcpCaller({ ...caller, scope: 'write' }, () =>
      tool('schedule-post')({ ...input, confirmed: true }),
    )
    const [made] = await db
      .execute<{ id: string; status: string; approved_by_user_id: string; source: string }>(sql`
      select id, status, approved_by_user_id, source from posts where caption = ${input.words} and note = ${input.why}
      order by created_at desc limit 1`)
      .then((r) => r.rows)
    if (made) added.push(made.id)
    const events = made
      ? await db.execute<{ type: string }>(sql`select type from shop_events where subject_id = ${made.id}`)
      : { rows: [] }
    check(
      'confirmed=true schedules it as the token’s owner, and tells routines and webhooks',
      done.ok === true &&
        made?.status === 'scheduled' &&
        made.approved_by_user_id === owner.user_id &&
        events.rows.some((e) => e.type === 'post.scheduled'),
      JSON.stringify({ done, made }),
    )

    const idea = await runAsMcpCaller({ ...caller, scope: 'read' }, () =>
      tool('save-post-idea')({ idea: 'Kids’ kurta sizes, asked about this week', why: 'Check from an outside agent' }),
    )
    const [kept] = await db
      .execute<{ id: string; status: string; scheduled_at: string | null }>(sql`
      select id, status, scheduled_at from posts where note = 'Check from an outside agent' and source = 'ai' and status = 'draft'
      order by created_at desc limit 1`)
      .then((r) => r.rows)
    if (kept) added.push(kept.id)
    check('an idea is kept as a draft with no time', idea.ok === true && kept?.scheduled_at === null)
  } finally {
    for (const id of added) {
      await db.execute(sql`delete from shop_events where subject_id = ${id}`)
      await db.execute(sql`delete from posts where id = ${id}`)
    }
  }
})
log.info(`\n${passed}/${total} passed`)
process.exit(passed === total ? 0 : 1)
