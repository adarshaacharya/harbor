import { expect, test } from '@playwright/test'

const at = new Date(Date.now() - 3600_000).toISOString()
const REPORT = {
  days: 7,
  checked: 212,
  right: 199,
  flagged: 13,
  open: 1,
  fixed: 11,
  byAgent: [
    { key: 'sales', name: 'Sales agent', checked: 180, right: 171 },
    { key: 'returns', name: 'Returns', checked: 32, right: 28 },
  ],
  bySkill: [{ id: 'k1', name: 'Confirm cash on delivery', chats: 40, right: 39 }],
  themes: [{ title: 'Delivery to Pokhara', chats: 14 }],
  flags: [
    {
      id: '00000000-0000-0000-0000-0000000000f1',
      conversationId: '00000000-0000-0000-0000-0000000000c1',
      customer: 'Priya',
      channel: 'whatsapp',
      at,
      score: 2,
      summary: 'Said returns within 30 days; the policy says 7',
      issues: [
        {
          kind: 'wrong-info',
          reply: 2,
          problem: 'Said returns are accepted within 30 days, but the returns policy says 7 days.',
          messageId: '00000000-0000-0000-0000-0000000000a2',
          replyText: 'Sure! You can return it within 30 days of delivery 😊',
        },
      ],
      verdict: null,
    },
  ],
}

/**
 * The Inspector: every AI chat checked, how many were right by agent and skill, and a flagged chat with what went
 * wrong in which reply. Fix it turns the owner's correction into a rule to keep; Keep as test and Not a problem work
 * from here. The report and those calls are mocked, so no AI is called and nothing is saved.
 */
test('the Inspector shows what went wrong and fixes it from there', async ({ page }) => {
  let verdict: unknown = null
  let kept: unknown = null
  await page.route('**/api/quality/inspector*', (route) => route.fulfill({ json: REPORT }))
  await page.route('**/api/quality/*/verdict', async (route) => {
    verdict = route.request().postDataJSON()
    await route.fulfill({ json: { ok: true } })
  })
  await page.route('**/api/learning/tests', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    kept = route.request().postDataJSON()
    await route.fulfill({ json: { id: 't1' } })
  })
  await page.route('**/api/playbooks/rule-draft', (route) =>
    route.fulfill({
      json: {
        draft: {
          rule: 'Returns are accepted within 7 days of delivery.',
          playbookId: null,
          name: 'Returns',
          trigger: 'A customer wants to return something',
        },
      },
    }),
  )

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/today')
  await page
    .getByRole('link', { name: /Inspector/ })
    .first()
    .click()
  await expect(page).toHaveURL(/\/inspector/)
  await expect(page.getByText('94%')).toBeVisible()
  await expect(page.getByText('Sure! You can return it within 30 days of delivery 😊')).toBeVisible()
  await expect(page.getByText('Wrong price, stock or policy')).toBeVisible()
  await expect(page.getByText('Confirm cash on delivery')).toBeVisible()
  await expect(page.getByText('Delivery to Pokhara')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('inspector.png') })

  // Fix it: what it should have said becomes a rule to keep.
  await page.getByRole('button', { name: 'Fix it' }).click()
  await page.getByLabel('What should it have said?').fill('Returns are within 7 days of delivery.')
  await page.getByRole('button', { name: 'Make it a rule' }).click()
  const offer = page.getByRole('dialog', { name: 'Keep this as a rule?' })
  await expect(offer.getByLabel('Rule')).toHaveValue('Returns are accepted within 7 days of delivery.')
  await page.screenshot({ path: test.info().outputPath('fix-it.png') })
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Keep as test' }).click()
  await expect.poll(() => kept).toEqual({ conversationId: '00000000-0000-0000-0000-0000000000c1' })
  await page.getByRole('button', { name: 'Not a problem' }).click()
  await expect.poll(() => verdict).toEqual({ verdict: 'wrong' })
})
