import { expect, test } from '@playwright/test'

/**
 * A shop can ask who the visitor is before the chat (Intercom's, Chatwoot's pre-chat form): a name and a phone number
 * or email in one form, sent with their first message so the shop can reach them after they leave, and no second
 * ask for an email. The widget's API is answered here, so no AI replies.
 */
test('the website chat asks name and phone or email first, then sends them with the first message', async ({
  page,
}) => {
  const api = 'http://localhost:3100'
  const sent: { text: string; visitor?: { name: string; reach: string } }[] = []
  await page.route(`${api}/api/widget/wk_ask/**`, async (route) => {
    const url = route.request().url()
    if (url.endsWith('/config'))
      return route.fulfill({
        json: { name: 'Test shop', greeting: 'Hi!', color: '#D4441F', suggestions: [], askFirst: true },
      })
    if (url.endsWith('/session')) return route.fulfill({ json: { token: 'visitor.sig' } })
    // Messages only: the widget also counts the page it's on (/visit).
    if (route.request().method() === 'POST' && url.endsWith('/messages')) {
      sent.push(route.request().postDataJSON())
      return route.fulfill({ status: 202, json: { ok: true } })
    }
    if (route.request().method() === 'POST') return route.fulfill({ json: { ok: true } })
    return route.fulfill({ json: [] })
  })
  await page.route(`${api}/e2e-ask`, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><body><h1>A shop</h1><script src="${api}/widget.js" data-key="wk_ask"></script></body></html>`,
    }),
  )
  await page.goto(`${api}/e2e-ask`)
  await page.getByRole('button', { name: 'Open chat' }).click()
  await expect(page.getByText('Before we start, how can we reach you?')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeHidden()
  await page.screenshot({ path: test.info().outputPath('widget-ask-first.png') })

  await page.getByRole('textbox', { name: 'Your name' }).fill('Maya')
  await page.getByRole('textbox', { name: 'Phone or email' }).fill('abc')
  await page.getByRole('button', { name: 'Start chat' }).click()
  await expect(page.getByText('Enter a phone number or email.')).toBeVisible()

  await page.getByRole('textbox', { name: 'Phone or email' }).fill('9841234567')
  await page.getByRole('button', { name: 'Start chat' }).click()
  const message = page.getByRole('textbox', { name: 'Message' })
  await expect(message).toBeVisible()
  await message.fill('Do you ship to Pokhara?')
  await message.press('Enter')
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ text: 'Do you ship to Pokhara?', visitor: { name: 'Maya', reach: '9841234567' } })
  await expect(page.getByText('Leave your email and we’ll reply there if you go.')).toBeHidden()

  // Given once: a reload goes straight to the chat.
  await page.reload()
  await page.getByRole('button', { name: 'Open chat' }).click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
})
