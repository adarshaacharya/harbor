import { expect, test } from '@playwright/test'

type Message = { id: string; direction: string; content: string; senderType: string }

/**
 * Incoming messages in English for the team (Wati's, Chatwoot's): Translate under a customer's message shows it.
 * The translation call is mocked here, so no AI runs; the real endpoint refuses anything but a customer's words.
 */
test('a customer’s message can be read in English', async ({ page }) => {
  const chats = (await page.request.get('/api/conversations?status=all').then((r) => r.json())) as { id: string }[]
  let found: { chat: string; message: Message; reply?: Message } | undefined
  for (const chat of chats) {
    const list = (await page.request.get(`/api/conversations/${chat.id}/messages`).then((r) => r.json())) as Message[]
    const message = list.find((m) => m.direction === 'inbound' && m.content.trim())
    if (message) {
      found = {
        chat: chat.id,
        message,
        reply: list.find((m) => m.direction === 'outbound' && m.senderType !== 'system'),
      }
      break
    }
  }
  if (!found) throw new Error('The sample data needs a chat with a customer message')

  await page.route(`**/api/messages/${found.message.id}/translate`, (route) =>
    route.fulfill({ json: { text: 'Do you have this in red?' } }),
  )
  await page.goto(`/inbox/${found.chat}`)
  const bubble = page.getByText(found.message.content, { exact: true }).first()
  await bubble.hover()
  await page.getByRole('button', { name: 'Translate' }).first().click()
  await expect(page.getByText('Do you have this in red?')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('translate.png') })

  if (found.reply) {
    const refused = await page.request.post(`/api/messages/${found.reply.id}/translate`)
    expect(refused.status()).toBe(400)
  }
})
