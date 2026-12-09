import type { Attachment } from '@harbor/shared'
import { expect, test } from '@playwright/test'

type Message = {
  id: string
  direction: string
  content: string
  senderType: string
  createdAt: string
  attachments: Attachment[]
}

/**
 * A customer's reaction shows in the chat as its emoji and the message it is on; one they took back is faded and
 * says so; a sticker the channel gave an emoji for but couldn't download shows the emoji. The messages are added to a
 * sample chat's answer here (as the worker stores them, see apps/worker/checks/reactions.ts), so no channel or AI runs.
 */
test('reactions show their emoji and what they were on', async ({ page }) => {
  const chats = (await page.request.get('/api/conversations?status=all').then((r) => r.json())) as { id: string }[]
  let found: { chat: string; message: Message } | undefined
  for (const chat of chats) {
    const list = (await page.request.get(`/api/conversations/${chat.id}/messages`).then((r) => r.json())) as Message[]
    const message = list.findLast((m) => m.direction === 'inbound' && m.content.trim())
    if (message) {
      found = { chat: chat.id, message }
      break
    }
  }
  if (!found) throw new Error('The sample data needs a chat with a customer message')
  const { message } = found
  const recap = 'Your order: 1 × Red kurta (M), NPR 2,500, cash on delivery. Shall I place it?'
  const later = (s: number) => new Date(Date.now() + s * 1000).toISOString()
  const added: Message[] = [
    {
      ...message,
      id: 'e2e-reaction-up',
      content: '',
      createdAt: later(1),
      attachments: [{ type: 'reaction', emoji: '👍', reaction: { to: 'wamid.e2e', text: recap } }],
    },
    {
      ...message,
      id: 'e2e-reaction-heart',
      content: '',
      createdAt: later(2),
      attachments: [{ type: 'reaction', emoji: '❤️', reaction: { to: 'wamid.e2e2', text: 'Thanks!', removed: true } }],
    },
    {
      ...message,
      id: 'e2e-sticker',
      content: '',
      createdAt: later(3),
      attachments: [{ type: 'sticker', emoji: '👍', mediaId: 'e2e' }],
    },
  ]
  await page.route(`**/api/conversations/${found.chat}/messages*`, async (route) => {
    const res = await route.fetch()
    const list = (await res.json()) as Message[]
    return route.fulfill({ json: [...list, ...added] })
  })
  await page.goto(`/inbox/${found.chat}`)
  const onRecap = page.getByText(`on “${recap}”`)
  await expect(onRecap).toBeVisible()
  await expect(page.getByText('on “Thanks!”')).toBeVisible()
  await expect(page.getByText('· Taken back')).toBeVisible()
  // The sticker that couldn't be downloaded shows its emoji, not a "could not be downloaded" note.
  await expect(page.getByText('Sticker could not be downloaded')).toBeHidden()
  await onRecap.scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('reactions.png') })
})
