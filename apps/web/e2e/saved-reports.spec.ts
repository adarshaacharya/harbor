import { execFileSync } from 'node:child_process'
import { expect, type Page, request, test } from '@playwright/test'

const root = new URL('../../..', import.meta.url).pathname
const script = (...args: string[]) =>
  JSON.parse(
    execFileSync('npx', ['tsx', `--env-file=${root}.env`, 'scripts/e2e-saved-report.ts', ...args], {
      cwd: `${root}apps/server`,
      encoding: 'utf8',
    })
      .trim()
      .split('\n')
      .pop() ?? '{}',
  ) as { chatId?: string; status?: string; report?: string; notify?: boolean }

const TITLE = 'Orders by status (e2e)'
const FILE = 'orders-by-status.csv'

const runs = (page: Page) => page.getByRole('region', { name: 'Runs' }).getByRole('listitem')

/**
 * A report saved from the Assistant chat: the chat is a real one in memory (written by a script, no model), whose
 * answer copied orders into the sandbox, ran a script and shared a CSV. Save as report reads that turn's tool calls on
 * the server; the report runs at once in the worker (no AI: the same query, the same script, in the real sandbox), so
 * its page shows the same file with a table preview. Run now makes a second run with the same file. Scheduled to send
 * only when its numbers change, a timer run with the same numbers stays quiet. Its files are private (signed in only)
 * with a 30-day share link. Delete removes it, its schedule and its files.
 */
test('save a chat answer as a report, run it again, schedule it, delete it', async ({ page }) => {
  test.setTimeout(120_000)
  const { chatId } = script('seed')
  if (!chatId) throw new Error('No chat seeded')
  try {
    await page.goto(`/assistant/${chatId}`)
    await expect(page.getByText(FILE).first()).toBeVisible()
    await page.getByRole('button', { name: 'Save as report' }).click()
    const name = page.getByLabel('Report name')
    await expect(name).toHaveValue('Orders by status as a spreadsheet')
    await name.fill(TITLE)
    await page.screenshot({ path: test.info().outputPath('save-from-chat.png') })
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('button', { name: 'Saved to Reports' }).click()

    // Its first run starts on save: the same file, previewed as a table.
    await expect(page).toHaveURL(/\/reports\/saved\/[0-9a-f-]{36}$/)
    const reportUrl = page.url()
    const preview = page.getByRole('region', { name: 'Latest run' })
    await expect(preview.getByText(FILE)).toBeVisible({ timeout: 60_000 })
    await expect(preview.getByRole('columnheader', { name: 'status' })).toBeVisible()
    await expect(preview.getByRole('columnheader', { name: 'orders' })).toBeVisible()
    await expect(runs(page)).toHaveCount(1)

    // Its files are private: opened signed in, never by their stored name or signed out.
    const download = preview.getByRole('link', { name: `Download ${FILE}` })
    const fileUrl = (await download.getAttribute('href')) ?? ''
    expect(fileUrl).toMatch(/^\/api\/reports\/saved\/files\/[a-f0-9]{32}\.csv/)
    const stored = fileUrl.split('/').pop()?.split('?')[0] ?? ''
    expect((await page.request.get(fileUrl)).status()).toBe(200)
    const outsider = await request.newContext({
      baseURL: new URL(page.url()).origin,
      storageState: { cookies: [], origins: [] },
    })
    expect((await outsider.get(fileUrl)).status()).toBe(401)
    expect((await outsider.get(`/uploads/private/${stored}`)).status()).toBe(404)

    // Share: a 30-day link that opens without signing in.
    const [shared] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/share') && r.request().method() === 'POST'),
      preview.getByRole('button', { name: `Share ${FILE}` }).click(),
    ])
    const { url: shareUrl } = (await shared.json()) as { url: string }
    await expect(page.getByText('Link copied. It works for 30 days.')).toBeVisible()
    const link = new URL(shareUrl)
    const opened = await outsider.get(link.pathname + link.search)
    expect(opened.status()).toBe(200)
    expect(await opened.text()).toMatch(/^status,orders/)
    // A link changed by hand doesn't open.
    expect((await outsider.get(link.pathname.replace(/\.[^./]+\//, '.forged/'))).status()).toBe(404)

    // Listed under Reports › Your reports.
    await page.goto('/reports?view=saved')
    const card = page.getByRole('list', { name: 'Your reports' }).getByRole('listitem').filter({ hasText: TITLE })
    await expect(card).toContainText(/Ran today/)
    await page.screenshot({ path: test.info().outputPath('your-reports-1440.png') })

    // Run now: a second run with the same file.
    await card.getByRole('button', { name: 'Run now' }).click()
    await card.getByRole('link', { name: TITLE }).click()
    await expect(page).toHaveURL(reportUrl)
    await expect(runs(page)).toHaveCount(2, { timeout: 60_000 })
    await expect(runs(page).filter({ hasText: '1 file' })).toHaveCount(2, { timeout: 60_000 })
    await expect(preview.getByText(FILE)).toBeVisible()
    // Send by itself: every Monday at 08:00, to the bell and Telegram, only when its numbers change.
    await page.getByRole('button', { name: 'Send by itself' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Telegram' }).click()
    await dialog.getByRole('switch', { name: 'Only when its numbers change' }).click()
    await page.screenshot({ path: test.info().outputPath('schedule-dialog-1440.png') })
    await dialog.getByRole('button', { name: 'Save' }).click()
    const line = 'Mon at 08:00, to the bell and Telegram, when it changes'
    await expect(page.getByText(line)).toBeVisible()

    // The timer fires (run here at once): the same numbers as the last run, so it's kept quiet, not sent.
    const fired = script('fire', chatId)
    expect(fired.status).toBe('quiet')
    expect(fired.notify).toBe(false)
    expect(fired.report).toMatch(/orders\.csv: \d+ rows/)
    expect(fired.report).toMatch(/orders: \d+/)
    await page.reload()
    await expect(runs(page)).toHaveCount(3, { timeout: 30_000 })
    await page.screenshot({ path: test.info().outputPath('report-page-1440.png'), fullPage: true })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(preview.getByText(FILE)).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('report-page-375.png'), fullPage: true })
    await page.goto('/reports?view=saved')
    await expect(page.getByText(TITLE)).toBeVisible()
    await expect(page.getByText(line)).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('your-reports-375.png'), fullPage: true })
    await page.setViewportSize({ width: 1440, height: 900 })

    // Delete, from its page.
    await page.goto(reportUrl)
    await page.getByRole('button', { name: 'Delete report' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
    await expect(page).toHaveURL(/\/reports\?view=saved/)
    await expect(page.getByText(TITLE)).toHaveCount(0)
    // Its files went with it: the share link stops working.
    expect((await outsider.get(link.pathname + link.search)).status()).toBe(404)
    await outsider.dispose()
  } finally {
    script('clean', chatId)
  }
})
