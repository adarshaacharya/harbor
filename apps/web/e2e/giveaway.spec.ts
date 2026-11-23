import { execFileSync } from 'node:child_process'
import { expect, test } from '@playwright/test'

const root = new URL('../../..', import.meta.url).pathname
const comments = (...args: string[]) =>
  execFileSync('npx', ['tsx', `--env-file=${root}.env`, 'scripts/e2e-giveaway.ts', ...args], {
    cwd: `${root}apps/server`,
    encoding: 'utf8',
  })

/**
 * A giveaway on a posted post (Instagram giveaway pickers): the app picks one commenter at random, once per person,
 * leaving out hidden comments and the shop's own; with words given, only comments that say them enter. Every draw
 * stays listed. Comments are seeded on a sample post and removed at the end.
 */
test('a giveaway picks a commenter at random from those who entered', async ({ page }) => {
  const { posts } = (await page.request.get('/api/posts').then((r) => r.json())) as {
    posts: {
      id: string
      caption: string
      status: string
      results: { channel: string; externalId?: string; accountId: string }[]
    }[]
  }
  const post = posts.find(
    (p) => p.status === 'posted' && p.results.some((r) => r.channel === 'facebook' && r.externalId),
  )
  const result = post?.results.find((r) => r.channel === 'facebook' && r.externalId)
  if (!post || !result?.externalId) throw new Error('The sample data needs a posted Facebook post')
  comments('seed', result.externalId, result.accountId)
  try {
    const draw = async (mustInclude?: string) =>
      (await page.request.post(`/api/posts/${post.id}/giveaway`, { data: { mustInclude } }).then((r) => r.json())) as {
        entries: number
        winner: { name: string } | null
      }
    // Everyone but the hidden comment and the shop, once each: Asha, Ram and Hari.
    const all = await draw()
    expect(all.entries).toBe(3)
    expect(['Asha Thapa', 'Ram KC', 'Hari B']).toContain(all.winner?.name)
    // Only those who said "done": Asha and Ram.
    const done = await draw('done')
    expect(done.entries).toBe(2)
    expect(['Asha Thapa', 'Ram KC']).toContain(done.winner?.name)
    expect((await draw('no one says this')).winner).toBeNull()

    await page.goto('/posts?tab=posts')
    await page.getByRole('tab', { name: /Posted/ }).click()
    await page
      .getByRole('button', { name: new RegExp(post.caption.slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })
      .first()
      .click()
    const section = page.getByRole('region', { name: 'Giveaway' })
    await section.getByLabel('Comment must include').fill('done')
    await section.getByRole('button', { name: 'Pick a winner' }).click()
    await expect(page.getByText(/Winner: (Asha Thapa|Ram KC)/)).toBeVisible()
    const draws = section.getByRole('list', { name: 'Draws' })
    await expect(draws.getByRole('listitem')).toHaveCount(4)
    await expect(draws.getByRole('listitem').first()).toContainText('From 2 people saying “done”')
    await page.screenshot({ path: test.info().outputPath('giveaway.png') })
  } finally {
    comments('clean', result.externalId)
  }
})
