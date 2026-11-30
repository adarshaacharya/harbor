import { expect, test } from '@playwright/test'

const API = 'http://localhost:3100'

/**
 * Proving who you are with a one-time code on the website (as Intercom Fin and Manifest do): while the chat waits
 * for a code, a box shows where it went; six digits go out as the visitor's message, where the server checks them,
 * and "Send a new code" waits its turn. The widget's API is mocked, so no AI answers and nothing is sent.
 */
test('the website chat shows a box for the one-time code, sends it, and can ask for a new one', async ({ page }) => {
  let waiting = true
  let resendAt = Date.now() + 3_000
  const sent: string[] = []
  let resent = 0
  const history = [
    { id: 'm1', from: 'visitor', senderType: 'contact', content: 'Where are my orders?' },
    {
      id: 'm2',
      from: 'business',
      senderType: 'ai',
      content: 'To keep your orders private, I’ve sent a 6-digit code to your WhatsApp ending 410. Type it here.',
    },
  ].map((m) => ({ ...m, attachments: [], artifact: null, createdAt: new Date().toISOString() }))
  await page.route(`${API}/api/widget/wk_test/**`, async (route) => {
    const url = route.request().url()
    const method = route.request().method()
    if (url.endsWith('/config'))
      return route.fulfill({ json: { name: 'Test shop', greeting: 'Hi!', color: '#8a1c3c', suggestions: [] } })
    if (url.endsWith('/session')) return route.fulfill({ json: { token: 'visitor.sig' } })
    if (url.endsWith('/code/resend')) {
      resent++
      resendAt = Date.now() + 30_000
      return route.fulfill({ json: { to: 'WhatsApp ending 410' } })
    }
    if (url.endsWith('/messages') && method === 'POST') {
      sent.push((route.request().postDataJSON() as { text: string }).text)
      waiting = false
      return route.fulfill({ json: { ok: true } })
    }
    return route.fulfill({
      headers: {
        'X-Chat-Mode': 'ai',
        'Access-Control-Expose-Headers': 'X-Chat-Mode, X-Code-Sent-To, X-Code-Resend-At',
        ...(waiting
          ? {
              'X-Code-Sent-To': encodeURIComponent('WhatsApp ending 410'),
              'X-Code-Resend-At': new Date(resendAt).toISOString(),
            }
          : {}),
      },
      json: history,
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

  const box = page.getByLabel('Enter the 6-digit code sent to WhatsApp ending 410')
  await expect(box).toBeVisible()
  // No email ask while a code is waiting.
  await expect(page.getByText('Leave your email')).toHaveCount(0)
  // "Send a new code" waits its turn, then asks for one.
  await expect(page.getByRole('button', { name: /New code in \d+s/ })).toBeDisabled()
  await page.waitForTimeout(400)
  await page.screenshot({ path: test.info().outputPath('widget-code.png') })
  await expect(page.getByRole('button', { name: 'Send a new code' })).toBeEnabled({ timeout: 6_000 })
  await page.getByRole('button', { name: 'Send a new code' }).click()
  await expect.poll(() => resent).toBe(1)
  await expect(page.getByRole('button', { name: /New code in \d+s/ })).toBeDisabled()

  // Six digits (a space is fine) go out as the visitor's message; the box goes once it's no longer waiting.
  await box.fill('482 913')
  await expect.poll(() => sent).toEqual(['482913'])
  await expect(box).toBeHidden()
})
