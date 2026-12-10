import type { ConversationListItem, RealtimeEvent } from '@harbor/shared'
import { expect, test, type WebSocketRoute } from '@playwright/test'

/**
 * While the AI writes a reply, the inbox shows it live: the chat's row says "… is writing…", the open chat shows a
 * typing bubble, and both go when the stop signal comes. The worker's signals are played into the live socket here
 * (the real socket stays connected behind it), so no AI runs.
 */
test('the inbox shows the AI writing a reply, live', async ({ page }) => {
  let socket: WebSocketRoute | undefined
  await page.routeWebSocket(/\/ws/, (ws) => {
    ws.connectToServer()
    socket = ws
  })
  const chats = (await page.request
    .get('/api/conversations?status=all')
    .then((r) => r.json())) as ConversationListItem[]
  const chat = chats.find((c) => c.aiEnabled && !c.aiPausedUntil)
  if (!chat) throw new Error('The sample data needs a chat the AI answers')
  const signal = (on: boolean) =>
    socket?.send(JSON.stringify({ type: 'replying', shopId: '', conversationId: chat.id, on } satisfies RealtimeEvent))

  await page.goto(`/inbox/${chat.id}`)
  await expect.poll(() => socket).toBeTruthy()
  const row = page.locator(`[data-row-id="${chat.id}"]`)
  const thread = page.getByRole('status').filter({ hasText: 'is writing…' })
  await expect(row).toBeVisible()
  await expect(thread).toHaveCount(0)

  signal(true)
  await expect(row.getByText(/is writing…/)).toBeVisible()
  await expect(thread).toBeVisible()
  await expect(page.getByRole('region', { name: 'Conversation', exact: true }).getByText(/is writing…/)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('writing.png') })

  signal(false)
  await expect(thread).toHaveCount(0)
  await expect(row.getByText(/is writing…/)).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('done.png') })
})
