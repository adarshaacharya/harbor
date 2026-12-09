import { expect, test } from '@playwright/test'

/**
 * Website chat keeps the visitor (Crisp's, Tawk.to's): after their first message the widget asks once for an email,
 * so a reply reaches them after they leave. The widget's API is mocked here, so no AI answers and no email is sent.
 */
test('the website chat asks once for an email after the first message', async ({ page }) => {
  const api = 'http://localhost:3100'
  let saved = ''
  let page_ = ''
  await page.route(`${api}/api/widget/wk_test/**`, async (route) => {
    const url = route.request().url()
    if (url.endsWith('/config'))
      return route.fulfill({ json: { name: 'Test shop', greeting: 'Hi!', color: '#D4441F', suggestions: [] } })
    if (url.endsWith('/session')) return route.fulfill({ json: { token: 'visitor.sig' } })
    if (url.endsWith('/email')) {
      saved = (route.request().postDataJSON() as { email: string }).email
      return route.fulfill({ json: { ok: true } })
    }
    page_ = route.request().headers()['x-harbor-page'] ?? ''
    return route.fulfill({
      headers: { 'X-Chat-Mode': 'ai', 'Access-Control-Expose-Headers': 'X-Chat-Mode' },
      json: [
        {
          id: 'm1',
          from: 'visitor',
          senderType: 'contact',
          content: 'Do you ship to Pokhara?',
          attachments: [],
          createdAt: new Date().toISOString(),
        },
      ],
    })
  })
  await page.route('http://localhost:3100/e2e-shop', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><body><h1>A shop</h1><script src="${api}/widget.js" data-key="wk_test"></script></body></html>`,
    }),
  )
  await page.goto('http://localhost:3100/e2e-shop')
  await page.getByRole('button', { name: 'Open chat' }).click()
  const ask = page.getByText('Leave your email and we’ll reply there if you go.')
  await expect(ask).toBeVisible()
  expect(page_).toBe('http://localhost:3100/e2e-shop')
  await page.screenshot({ path: test.info().outputPath('widget-email.png') })
  await page.getByPlaceholder('you@example.com').fill('visitor@example.test')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(ask).toBeHidden()
  expect(saved).toBe('visitor@example.test')

  // Asked once: a reload doesn't ask again.
  await page.reload()
  await page.getByRole('button', { name: 'Open chat' }).click()
  await expect(page.getByText('Do you ship to Pokhara?')).toBeVisible()
  await expect(ask).toBeHidden()
})

test('the email endpoint needs a visitor who has written first', async ({ request }) => {
  const config = await request.get('http://localhost:3100/api/widget/wk_demo7bd9ed5c8449/config')
  test.skip(!config.ok(), 'The sample data has no website chat')
  const { token } = (await request
    .post('http://localhost:3100/api/widget/wk_demo7bd9ed5c8449/session', { data: {} })
    .then((r) => r.json())) as { token: string }
  const res = await request.post('http://localhost:3100/api/widget/wk_demo7bd9ed5c8449/email', {
    headers: { Authorization: `Bearer ${token}` },
    data: { email: 'nobody@example.test' },
  })
  expect(res.status()).toBe(409)
})
