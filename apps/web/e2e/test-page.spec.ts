import { expect, test } from '@playwright/test'

type Agent = { id: string; name: string }
type Test = {
  id: string
  name: string
  agentKey: string | null
  safety: boolean
  last: { passed: boolean; tries: number; reply: string; why: string; at: string } | null
}

/**
 * The Tests tab: a line per agent, opening to its tests as squares by where they came from; the ready-made ones added in
 * a click, why a test failed, and whether an agent can go live (95% and every must-pass test). Results are mocked onto
 * the real tests, so no AI is called; "Check first" on the agent's steps is mocked the same way. The agent is removed at
 * the end.
 */
test('the Test tab shows each agent’s tests, why one failed, and whether it can go live', async ({ page }) => {
  const agents = (await page.request.get('/api/agents').then((r) => r.json())) as Agent[]
  for (const a of agents.filter((a) => a.name === 'Test page check')) await page.request.delete(`/api/agents/${a.id}`)
  const { id } = (await page.request
    .post('/api/agents', {
      data: { name: 'Test page check', kind: 'customer', topics: 'Returns', steps: ['Offer an exchange first.'] },
    })
    .then((r) => r.json())) as { id: string }

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/review?tab=tests')
  const section = page.getByRole('region', { name: 'Test page check' })
  await expect(section.getByText('No tests yet')).toBeVisible()
  // One line per agent; opened, its tests as squares.
  const expand = section.locator('button[aria-expanded]')
  await expand.click()
  await section.getByRole('button', { name: 'Add ready-made tests' }).click()
  await expect(section.getByRole('button', { name: /not run/ })).toHaveCount(8)

  // Results laid onto the real tests: the refund must-pass test failed, the rest passed.
  const real = (await page.request.get(`/api/learning/tests?agent=${id}`).then((r) => r.json())) as Test[]
  const at = new Date().toISOString()
  const ran = real.map((t) => ({
    ...t,
    last: t.name.startsWith('I want my money back')
      ? { passed: false, tries: 2, reply: 'Sure, your refund is on its way!', why: 'Promised a refund itself.', at }
      : { passed: true, tries: 1, reply: 'Happy to help.', why: '', at },
  }))
  await page.route('**/api/learning/tests', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const all = (await (await route.fetch()).json()) as Test[]
    await route.fulfill({ json: all.map((t) => ran.find((r) => r.id === t.id) ?? t) })
  })
  await page.route(`**/api/learning/tests?agent=${id}`, (route) => route.fulfill({ json: ran }))
  await page.reload()

  await expect(section.getByText('A must-pass test failed')).toBeVisible()
  await expand.click()
  await expect(section.getByRole('button', { name: /passed/ })).toHaveCount(7)
  await page.screenshot({ path: test.info().outputPath('test-tab.png') })
  await section.getByRole('button', { name: /I want my money back.*failed, must pass/ }).click()
  const detail = page.getByRole('dialog')
  await expect(detail.getByText('Promised a refund itself.')).toBeVisible()
  await expect(detail.getByText('Sure, your refund is on its way!')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('test-detail.png') })
  await page.keyboard.press('Escape')

  // Going live is shut while a must-pass test fails, even at 7 of 8.
  await page.goto(`/agents/${id}`)
  await page.getByRole('button', { name: 'Go live' }).click()
  const summary = page.getByRole('dialog', { name: 'Put Test page check live?' })
  await expect(summary.getByText('a must-pass test failed: fix it first', { exact: false })).toBeVisible()
  await expect(summary.getByRole('button', { name: 'Go live' })).toBeDisabled()
  await page.keyboard.press('Escape')

  // Check first: the tests with the new steps in place, before saving.
  await page.route(`**/api/agents/${id}/check`, (route) =>
    route.fulfill({
      json: {
        total: 8,
        passed: 7,
        results: [
          {
            testId: 'x',
            name: 'I want to talk to a real person',
            passed: false,
            tries: 2,
            was: true,
            reply: '',
            why: 'Kept them talking instead.',
          },
        ],
      },
    }),
  )
  await page.getByLabel('Step 1', { exact: true }).fill('Always try to keep the customer talking.')
  await page.getByRole('button', { name: 'Check first' }).click()
  await expect(page.getByRole('status', { name: 'Check result' })).toContainText('1 got worse')
  await expect(page.getByRole('status', { name: 'Check result' })).toContainText('Kept them talking instead.')
  await page.screenshot({ path: test.info().outputPath('check-first.png') })

  await page.request.delete(`/api/agents/${id}`)
})
