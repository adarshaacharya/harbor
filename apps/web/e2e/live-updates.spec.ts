import type { ConversationListItem, MessageItem, RealtimeEvent } from '@harbor/shared'
import { expect, type Page, test, type WebSocketRoute } from '@playwright/test'

/**
 * Live changes patch just the rows they touched (no whole-list refetch), and a teammate's send or resolve shows at
 * once and is put back when the server refuses it. Writes are answered here and changes are played into the live
 * socket, so nothing is sent to a customer or saved.
 */

async function openChat(page: Page) {
  let socket: WebSocketRoute | undefined
  await page.routeWebSocket(/\/ws/, (ws) => {
    ws.connectToServer()
    socket = ws
  })
  const chats = (await page.request
    .get('/api/conversations?status=active')
    .then((r) => r.json())) as ConversationListItem[]
  // Not the newest chat, so a new message visibly moves it to the top.
  const chat = chats[1]
  test.skip(!chat, 'The sample data needs two open chats')
  if (!chat) throw new Error('unreachable')
  // Reads mark the chat read; keep that from writing too.
  await page.route(`**/api/conversations/${chat.id}/read`, (route) => route.fulfill({ status: 204 }))
  await page.goto(`/inbox/${chat.id}?status=active`)
  await expect.poll(() => socket).toBeTruthy()
  await expect(page.locator(`[data-row-id="${chat.id}"]`)).toBeVisible()
  return { chat, send: (event: RealtimeEvent) => socket?.send(JSON.stringify(event)) }
}

const message = (id: string, content: string): MessageItem => ({
  id,
  direction: 'inbound',
  senderType: 'contact',
  sender: null,
  agentKey: null,
  content,
  attachments: [],
  template: null,
  subject: null,
  explainable: false,
  translation: null,
  artifact: null,
  status: 'received',
  isPrivate: false,
  forAi: false,
  mentions: [],
  createdAt: new Date().toISOString(),
})

test('a new customer message patches the chat and the list without refetching them', async ({ page }) => {
  const { chat, send } = await openChat(page)
  const id = crypto.randomUUID()
  const text = `Live message ${id.slice(0, 8)}`

  const whole: string[] = []
  page.on('request', (r) => {
    const url = new URL(r.url())
    if (r.method() !== 'GET' || url.searchParams.has('ids')) return
    if (url.pathname === '/api/conversations' || url.pathname === `/api/conversations/${chat.id}/messages`)
      whole.push(url.pathname)
  })
  await page.route(`**/api/conversations/${chat.id}/messages?ids=*`, (route) =>
    route.fulfill({ json: [message(id, text)] }),
  )
  await page.route(/\/api\/conversations\?.*ids=/, (route) =>
    route.fulfill({
      json: [{ ...chat, lastMessage: text, lastMessageSender: 'contact', lastMessageAt: new Date().toISOString() }],
    }),
  )

  send({
    type: 'change',
    table: 'messages',
    op: 'insert',
    id,
    shopId: null,
    conversationId: chat.id,
    senderType: 'contact',
    userId: null,
  })

  await expect(page.getByRole('log').getByText(text, { exact: true })).toBeVisible()
  const rows = page.getByRole('list', { name: 'Conversations' }).getByRole('listitem')
  await expect(rows.first()).toContainText(text)
  expect(whole).toEqual([])
  await page.screenshot({ path: test.info().outputPath('live-message.png') })
})

test('a sent message shows at once, and comes back to the box if it fails', async ({ page }) => {
  const { chat } = await openChat(page)
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(`**/api/conversations/${chat.id}/messages`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    await held
    await route.fulfill({ status: 502, json: { error: 'The channel is down' } })
  })

  // A note, so a real send could never reach the customer even if the mock missed.
  await page.getByRole('tab', { name: 'Note' }).click()
  const box = page.getByRole('textbox').last()
  await box.fill('Optimistic note')
  await box.press('Enter')
  const pending = page.getByRole('log').getByText('Optimistic note', { exact: true })
  await expect(pending).toBeVisible()
  await expect(box).toHaveValue('')
  await page.screenshot({ path: test.info().outputPath('sending.png') })

  release()
  await expect(pending).toHaveCount(0)
  await expect(box).toHaveValue('Optimistic note')
  await expect(page.getByText('Not sent: The channel is down')).toBeVisible()
})

test('resolving shows at once and is undone when the server refuses', async ({ page }) => {
  const { chat } = await openChat(page)
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(`**/api/conversations/${chat.id}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    await held
    await route.fulfill({ status: 403, json: { error: 'Not allowed' } })
  })

  const header = page.getByRole('region', { name: /^Conversation with/ })
  await header.getByRole('button', { name: 'Resolve' }).click()
  await expect(header.getByRole('button', { name: 'Reopen' })).toBeVisible()
  release()
  await expect(header.getByRole('button', { name: 'Resolve' })).toBeVisible()
  await expect(page.getByText('Not allowed')).toBeVisible()
})

test('the server returns just the chats and messages asked for, and leaves out chats a filter excludes', async ({
  page,
}) => {
  const all = (await page.request.get('/api/conversations?status=all').then((r) => r.json())) as ConversationListItem[]
  const first = all[0]
  const other = all.find((c) => c.channel !== first?.channel)
  test.skip(!first || !other, 'The sample data needs chats on two channels')
  if (!first || !other) return

  const ids = `${first.id},${other.id}`
  const get = async (query: string) =>
    ((await page.request.get(`/api/conversations?${query}`).then((r) => r.json())) as { id: string }[]).map((c) => c.id)
  expect((await get(`status=all&ids=${ids}`)).sort()).toEqual([first.id, other.id].sort())
  // Asked with a filter the other chat doesn't match, it's left out: the browser takes it out of that list.
  expect(await get(`status=all&channel=${first.channel}&ids=${ids}`)).toEqual([first.id])

  const thread = (await page.request
    .get(`/api/conversations/${first.id}/messages`)
    .then((r) => r.json())) as MessageItem[]
  const picked = thread.slice(-2).map((m) => m.id)
  test.skip(picked.length === 0, 'The chat has no messages')
  const res = await page.request.get(`/api/conversations/${first.id}/messages?ids=${picked.join(',')}`)
  expect(res.headers()['x-next-before']).toBeUndefined()
  expect(((await res.json()) as MessageItem[]).map((m) => m.id)).toEqual(picked)
})
