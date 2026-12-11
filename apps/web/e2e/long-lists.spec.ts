import type { ConversationListItem, MessageItem } from '@harbor/shared'
import { expect, type Page, test } from '@playwright/test'

/**
 * Long inbox lists and long chats load a page at a time. The API pages chain without gaps or overlap (checked on the
 * sample data with small pages); the screens are checked with long made-up pages served in place of the API, so
 * nothing is written to the shop.
 */

const NEXT = 'x-next-before'

async function allPages<T extends { id: string }>(page: Page, path: (before?: string) => string) {
  const pages: T[][] = []
  let before: string | undefined
  do {
    const res = await page.request.get(path(before))
    expect(res.ok()).toBe(true)
    pages.push((await res.json()) as T[])
    before = res.headers()[NEXT]
  } while (before && pages.length < 50)
  return pages
}

test('the inbox list and a chat page through the API without gaps or repeats', async ({ page }) => {
  const all = (await page.request.get('/api/conversations?status=all').then((r) => r.json())) as ConversationListItem[]
  test.skip(all.length < 4, 'The sample data needs a few chats')

  const chats = await allPages<ConversationListItem>(page, (before) =>
    before ? `/api/conversations?status=all&limit=3&before=${before}` : '/api/conversations?status=all&limit=3',
  )
  expect(chats.length).toBeGreaterThan(1)
  expect(chats.flat().map((c) => c.id)).toEqual(all.map((c) => c.id))

  // The chat with the most messages, paged three at a time, reads the same as all of it at once.
  let longest = { id: '', count: 0 }
  for (const c of all.slice(0, 10)) {
    const list = (await page.request.get(`/api/conversations/${c.id}/messages`).then((r) => r.json())) as MessageItem[]
    if (list.length > longest.count) longest = { id: c.id, count: list.length }
  }
  test.skip(longest.count < 4, 'The sample chats are too short to page')
  const whole = (await page.request
    .get(`/api/conversations/${longest.id}/messages`)
    .then((r) => r.json())) as MessageItem[]
  const pages = await allPages<MessageItem>(page, (before) =>
    before
      ? `/api/conversations/${longest.id}/messages?limit=3&before=${before}`
      : `/api/conversations/${longest.id}/messages?limit=3`,
  )
  // Newest page first; each page reads oldest to newest.
  const joined = pages.toReversed().flat()
  expect(joined.map((m) => m.id)).toEqual(whole.map((m) => m.id))
})

/** A made-up message, `minutesAgo` before now. */
const message = (i: number, minutesAgo: number): MessageItem => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  direction: i % 2 ? 'inbound' : 'outbound',
  senderType: i % 2 ? 'contact' : 'ai',
  sender: null,
  agentKey: null,
  content: `Long chat message ${i}`,
  attachments: [],
  template: null,
  subject: null,
  explainable: false,
  translation: null,
  artifact: null,
  status: 'sent',
  isPrivate: false,
  forAi: false,
  mentions: [],
  createdAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
})

test('a long chat opens at the newest message and loads older ones in place when scrolled up', async ({ page }) => {
  const [chat] = (await page.request
    .get('/api/conversations?status=all&limit=1')
    .then((r) => r.json())) as ConversationListItem[]
  test.skip(!chat, 'The sample data needs a chat')
  if (!chat) return

  // 160 messages, a minute apart: the newest 100 first, then the 60 before them.
  const all = Array.from({ length: 160 }, (_, i) => message(i + 1, 160 - i))
  const older: string[] = []
  await page.route(`**/api/conversations/${chat.id}/messages?**`, (route) => {
    const before = new URL(route.request().url()).searchParams.get('before')
    if (!before) return route.fulfill({ json: all.slice(60), headers: { [NEXT]: all[60]?.id ?? '' } })
    older.push(before)
    return route.fulfill({ json: all.slice(0, 60) })
  })

  await page.goto(`/inbox/${chat.id}`)
  await expect(page.getByText('Long chat message 160', { exact: true })).toBeInViewport()
  expect(older).toHaveLength(0)

  // Scroll to the top of what's loaded: the 60 older messages come in above, and the one that was on top stays put.
  const viewport = page.getByRole('region', { name: 'Messages' })
  const wasTop = page.getByText('Long chat message 61', { exact: true })
  await viewport.hover()
  for (let i = 0; i < 40 && older.length === 0; i++) await page.mouse.wheel(0, -2000)
  await expect.poll(() => older.length).toBe(1)
  await expect(page.getByText('Long chat message 1', { exact: true })).toBeAttached()
  await expect(wasTop).toBeInViewport()
  await page.screenshot({ path: test.info().outputPath('long-chat-older-loaded.png') })
})

test('a long inbox list draws only the rows in view and loads the next page near the end', async ({ page }) => {
  const [sample] = (await page.request
    .get('/api/conversations?status=all&limit=1')
    .then((r) => r.json())) as ConversationListItem[]
  test.skip(!sample, 'The sample data needs a chat')
  if (!sample) return

  // 80 made-up chats from one real row: a page of 50, then 30.
  const rows = Array.from({ length: 80 }, (_, i) => ({
    ...sample,
    id: `00000000-0000-4000-9000-${String(i).padStart(12, '0')}`,
    contact: { ...sample.contact, name: `Long list customer ${i + 1}` },
    unreadCount: 0,
    review: null,
  }))
  const pages: (string | null)[] = []
  await page.route('**/api/conversations?**', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname !== '/api/conversations') return route.fallback()
    const before = url.searchParams.get('before')
    pages.push(before)
    if (!before) return route.fulfill({ json: rows.slice(0, 50), headers: { [NEXT]: rows[49]?.id ?? '' } })
    return route.fulfill({ json: rows.slice(50) })
  })

  await page.goto('/inbox?status=all')
  const list = page.getByRole('list', { name: 'Conversations' })
  await expect(list.getByText('Long list customer 1', { exact: true })).toBeVisible()
  // Far fewer rows drawn than loaded.
  expect(await list.getByRole('listitem').count()).toBeLessThan(40)

  await list.hover()
  for (let i = 0; i < 40 && pages.length < 2; i++) await page.mouse.wheel(0, 2000)
  await expect.poll(() => pages).toEqual([null, rows[49]?.id])
  for (let i = 0; i < 10; i++) await page.mouse.wheel(0, 4000)
  await expect(list.getByText('Long list customer 80', { exact: true })).toBeVisible()
  await expect(list.getByText('Long list customer 1', { exact: true })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('long-inbox-list.png') })
})
