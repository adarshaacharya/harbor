import type { Attachment } from '@harbor/shared'
import { expect, test } from '@playwright/test'

type Message = { id: string; direction: string; content: string; senderType: string; attachments: Attachment[] }

/**
 * A post the customer shared (Instagram's share button) shows in the chat as the post: its picture, caption, and the
 * products the shop posted it for. The post is added to a sample customer message's answer here, so no channel runs.
 */
test('a shared post shows as the shop’s post with its products', async ({ page }) => {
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
  const picture =
    'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="%23c0392b"/></svg>'
  const post: Attachment = {
    type: 'post',
    url: picture,
    mimeType: 'image/svg+xml',
    post: {
      ours: true,
      caption: 'New kurtas for Dashain, all sizes',
      mediaId: '1799',
      products: [{ id: 'p1', name: 'Red Dashain Kurta' }],
    },
  }
  await page.route(`**/api/conversations/${found.chat}/messages*`, async (route) => {
    const res = await route.fetch()
    const list = (await res.json()) as Message[]
    return route.fulfill({
      json: list.map((m) => (m.id === message.id ? { ...m, attachments: [...m.attachments, post] } : m)),
    })
  })
  await page.goto(`/inbox/${found.chat}`)
  await expect(page.getByText('Your post · Red Dashain Kurta')).toBeVisible()
  await expect(page.getByText('New kurtas for Dashain, all sizes')).toBeVisible()
  await page.getByText('Your post · Red Dashain Kurta').scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('shared-post.png') })
})
