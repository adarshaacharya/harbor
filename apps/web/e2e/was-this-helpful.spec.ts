import { expect, test } from '@playwright/test'

const API = 'http://localhost:3100'

/**
 * "Was this helpful?" (Manifest's "rated positively"): on the website the question comes with Yes / No to tap, and a
 * tap sends the answer. The owner can turn the question off in Reports › AI results. The widget's API is mocked;
 * the switch is put back after.
 */
test('the website shows Yes / No under "Was this helpful?", and the owner can turn it off', async ({ page }) => {
  const sent: string[] = []
  await page.route(`${API}/api/widget/wk_test/**`, async (route) => {
    const url = route.request().url()
    if (url.endsWith('/config'))
      return route.fulfill({ json: { name: 'Test shop', greeting: 'Hi!', color: '#8a1c3c', suggestions: [] } })
    if (url.endsWith('/session')) return route.fulfill({ json: { token: 'visitor.sig' } })
    if (url.endsWith('/messages') && route.request().method() === 'POST') {
      sent.push((route.request().postDataJSON() as { text: string }).text)
      return route.fulfill({ json: { ok: true } })
    }
    return route.fulfill({
      headers: { 'X-Chat-Mode': 'ai' },
      json: [
        {
          id: 'm1',
          from: 'visitor',
          senderType: 'contact',
          content: 'Is it in M?',
          attachments: [],
          artifact: null,
          createdAt: new Date().toISOString(),
        },
        {
          id: 'm2',
          from: 'business',
          senderType: 'ai',
          content: 'Yes, M is in stock.',
          attachments: [],
          artifact: null,
          createdAt: new Date().toISOString(),
        },
        {
          id: 'm3',
          from: 'business',
          senderType: 'ai',
          content: 'Was this helpful?',
          attachments: [],
          artifact: null,
          choices: [
            { id: 'rate:yes', label: 'Yes' },
            { id: 'rate:no', label: 'No' },
          ],
          createdAt: new Date().toISOString(),
        },
      ],
    })
  })
  await page.route(`${API}/e2e-shop`, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><body><h1>A shop</h1><script src="${API}/widget.js" data-key="wk_test"></script></body></html>`,
    }),
  )
  await page.goto(`${API}/e2e-shop`)
  await page.getByRole('button', { name: 'Open chat' }).click()
  await expect(page.getByText('Was this helpful?')).toBeVisible()
  await page.waitForTimeout(300)
  await page.screenshot({ path: test.info().outputPath('was-this-helpful.png') })
  await page.getByRole('button', { name: 'Yes', exact: true }).click()
  await expect.poll(() => sent).toEqual(['Yes'])

  const before = (await page.request.get('/api/reports/ai/ask-rating').then((r) => r.json())) as { ask: boolean }
  try {
    await page.request.put('/api/reports/ai/ask-rating', { data: { ask: true } })
    await page.goto('/reports?view=ai')
    const toggle = page.getByRole('switch', { name: 'Ask Was this helpful' })
    await expect(toggle).toBeChecked()
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    const after = (await page.request.get('/api/reports/ai/ask-rating').then((r) => r.json())) as { ask: boolean }
    expect(after.ask).toBe(false)
  } finally {
    await page.request.put('/api/reports/ai/ask-rating', { data: before })
  }
})
