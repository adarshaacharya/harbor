import type { ConversationListItem, CustomerProfile } from '@harbor/shared'
import { expect, test } from '@playwright/test'

const API = 'http://localhost:3100'

/**
 * What the AI and the team remember about a customer says where and when it was said. A WhatsApp customer's number
 * shows as proven by WhatsApp; what a teammate edits shows as the team's, with the day. The customer's details are
 * put back at the end. (Facts the AI saves from a chat get that chat's channel; a no-AI script checks those.)
 */
test('each remembered fact says where it came from, and a WhatsApp number shows as proven', async ({ page }) => {
  const chats = (await page.request
    .get('/api/conversations?status=all')
    .then((r) => r.json())) as ConversationListItem[]
  // A WhatsApp customer whose saved phone is the number they write from.
  let picked: { chat: ConversationListItem; profile: CustomerProfile } | undefined
  for (const chat of chats.filter((c) => c.channel === 'whatsapp' && c.contact.phone)) {
    const profile = (await page.request
      .get(`/api/contacts/${chat.contact.id}`)
      .then((r) => r.json())) as CustomerProfile
    if (
      profile.identities.some((i) => i.channel === 'whatsapp' && i.externalId.endsWith(profile.phone?.slice(-7) ?? '-'))
    ) {
      picked = { chat, profile }
      break
    }
  }
  test.skip(!picked, 'The sample data has no WhatsApp customer with their number saved')
  if (!picked) return
  const { chat, profile } = picked
  const before = profile.attributes

  try {
    await page.goto(`/inbox/${chat.id}`)
    const show = page.getByRole('button', { name: 'Show details' })
    if (await show.isVisible()) await show.click()
    const details = page.getByRole('complementary', { name: 'Details' })
    await expect(details.getByText('WhatsApp', { exact: true }).last()).toBeVisible()

    // A teammate writes the city and a preference: both are marked as the team's, today.
    await details.getByRole('button', { name: 'Edit customer' }).click()
    await details.getByRole('textbox', { name: 'City' }).fill('Pokhara')
    await details.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Customer saved')).toBeVisible()
    const today = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date())
    await expect(details.getByText(`Team · ${today}`).first()).toBeVisible()

    // A preference shows as a chip with where it came from under it.
    await page.request.patch(`/api/contacts/${profile.id}`, {
      data: { preferences: [...(before.preferences ?? []), 'likes maroon'] },
    })
    await page.reload()
    if (await show.isVisible()) await show.click()
    const chip = details
      .getByRole('list', { name: 'Preferences' })
      .getByRole('listitem')
      .filter({ hasText: 'likes maroon' })
    await expect(chip).toContainText(`Team · ${today}`)
    await page.screenshot({ path: test.info().outputPath('customer-memory-sources.png') })
  } finally {
    await page.request.patch(`/api/contacts/${profile.id}`, {
      data: { city: before.city ?? '', preferences: before.preferences ?? [] },
    })
  }
})

/** On the website, a returning customer is welcomed by first name and not asked again for an email on file. */
test('the website chat welcomes a returning customer back by name', async ({ page }) => {
  const message = {
    id: 'm1',
    from: 'visitor',
    senderType: 'contact',
    content: 'Is the maroon kurta back in stock?',
    attachments: [],
    artifact: null,
    createdAt: new Date().toISOString(),
  }
  let known: { firstName: string | null; hasEmail: boolean } | undefined = { firstName: 'Asha', hasEmail: true }
  await page.route(`${API}/api/widget/wk_test/**`, async (route) => {
    const url = route.request().url()
    if (url.endsWith('/config'))
      return route.fulfill({
        json: { name: 'Test shop', greeting: 'Hi! How can we help?', color: '#8a1c3c', suggestions: [] },
      })
    if (url.endsWith('/session')) return route.fulfill({ json: { token: 'visitor.sig', known } })
    return route.fulfill({ headers: { 'X-Chat-Mode': 'ai' }, json: [message] })
  })
  await page.route(`${API}/e2e-shop`, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><body><h1>A shop</h1><script src="${API}/widget.js" data-key="wk_test"></script></body></html>`,
    }),
  )
  await page.goto(`${API}/e2e-shop`)
  await page.getByRole('button', { name: 'Open chat' }).click()
  await expect(page.getByText('Welcome back, Asha! How can we help?')).toBeVisible()
  await expect(page.getByText('Hi! How can we help?', { exact: true })).toHaveCount(0)
  // Their email is on file, so no ask for it.
  await expect(page.getByText('Leave your email')).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('widget-welcome-back.png') })

  // Someone new gets the shop's own greeting, and the email ask once they've written.
  known = undefined
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page.getByRole('button', { name: 'Open chat' }).click()
  await expect(page.getByText('Hi! How can we help?', { exact: true })).toBeVisible()
  await expect(page.getByText('Leave your email')).toBeVisible()
})
