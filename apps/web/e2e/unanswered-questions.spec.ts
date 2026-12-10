import { execFileSync } from 'node:child_process'
import { expect, test } from '@playwright/test'

const root = new URL('../../..', import.meta.url).pathname
const script = (...args: string[]) =>
  execFileSync('npx', ['tsx', `--env-file=${root}.env`, 'scripts/e2e-gaps.ts', ...args], {
    cwd: `${root}apps/server`,
    encoding: 'utf8',
  })

/**
 * Questions the AI couldn't answer (Rep AI's "Missing information"): two customers asked the same thing in other
 * words and the AI couldn't answer, so it shows once in Review › To fix, asked twice. The owner types the
 * answer once; it is saved to the AI's knowledge under the question and the question leaves the list. The chats,
 * question and knowledge are removed afterwards.
 */
test('the owner answers a question the AI couldn’t, once', async ({ page }) => {
  const run = Date.now().toString().slice(-6)
  const question = `Do you deliver to Gaptown ${run}?`
  const answer = `Yes, we deliver to Gaptown ${run} in 3 days for NPR 250.`
  script('seed', run)
  try {
    await page.goto('/review')
    const item = page.getByRole('listitem').filter({ hasText: question })
    await expect(item).toHaveCount(1)
    await item.getByRole('button', { name: 'Answer', exact: true }).click()
    const detail = page.getByRole('region', { name: question })
    await expect(detail.getByText('Asked 2×')).toBeVisible()
    await detail.getByRole('textbox').fill(answer)
    await page.screenshot({ path: test.info().outputPath('unanswered-question.png') })
    const saving = page.waitForResponse((r) => r.request().method() === 'POST' && /\/approve$/.test(r.url()))
    await detail.getByRole('button', { name: 'Save answer' }).click()
    expect((await saving).ok()).toBe(true)
    await expect(page.getByText('Added to the AI’s knowledge')).toBeVisible()
    await expect(
      page.getByRole('listitem').filter({ hasText: question }).getByRole('button', { name: 'Answer', exact: true }),
    ).toHaveCount(0)

    const knowledge = (await page.request.get('/api/knowledge').then((r) => r.json())) as {
      id: string
      title: string
      preview: string
    }[]
    const saved = knowledge.find((k) => k.title === question)
    expect(saved?.preview).toBe(answer)
    if (saved) await page.request.delete(`/api/knowledge/${saved.id}`)
  } finally {
    script('clean', run)
  }
})
