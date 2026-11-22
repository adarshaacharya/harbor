import { expect, test } from '@playwright/test'

type Chat = { id: string; status: string; contact: { id: string; name: string | null } }

/** Inbox basics (Chatwoot's, Front's): close many chats at once, and block a spammer. Both put back after. */
test('two chats are resolved together from the list', async ({ page }) => {
  const chats = (await page.request.get('/api/conversations?status=active').then((r) => r.json())) as Chat[]
  const two = chats.filter((c) => c.contact.name).slice(0, 2)
  if (two.length < 2) throw new Error('The sample data needs two open chats')
  try {
    await page.goto('/inbox')
    // The tick box shows on hover, then stays shown while any chat is picked.
    await page.locator(`[data-row-id="${two[0]!.id}"]`).hover()
    for (const c of two) await page.locator(`[data-row-id="${c.id}"]`).getByRole('checkbox').click()
    const bar = page.getByRole('toolbar', { name: 'Selected chats' })
    await expect(bar.getByText('2 selected')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('inbox-bulk.png') })
    await bar.getByRole('button', { name: 'Resolve' }).click()
    await expect(page.getByText('Resolved 2 chats')).toBeVisible()
    await expect(bar).toBeHidden()
    for (const c of two) {
      const after = (await page.request.get(`/api/conversations/${c.id}`).then((r) => r.json())) as { status: string }
      expect(after.status).toBe('resolved')
    }
  } finally {
    for (const c of two) await page.request.patch(`/api/conversations/${c.id}`, { data: { status: 'open' } })
  }
})

test('a blocked customer shows as blocked and their chat closes', async ({ page }) => {
  const chats = (await page.request.get('/api/conversations?status=active').then((r) => r.json())) as Chat[]
  const chat = chats.find((c) => c.contact.name)
  if (!chat) throw new Error('The sample data needs an open chat')
  try {
    await page.goto(`/inbox/${chat.id}`)
    await page.getByRole('button', { name: 'Block', exact: true }).click()
    await expect(page.getByText('Blocked. The AI won’t answer them.')).toBeVisible()
    await expect(page.getByText('Blocked', { exact: true })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('blocked.png') })
    const contact = (await page.request.get(`/api/contacts/${chat.contact.id}`).then((r) => r.json())) as {
      blocked: boolean
    }
    expect(contact.blocked).toBe(true)
    const after = (await page.request.get(`/api/conversations/${chat.id}`).then((r) => r.json())) as { status: string }
    expect(after.status).toBe('resolved')
    await page.getByRole('button', { name: 'Unblock' }).click()
    await expect(page.getByRole('button', { name: 'Block', exact: true })).toBeVisible()
  } finally {
    await page.request.post(`/api/contacts/${chat.contact.id}/block`, { data: { blocked: false } })
    await page.request.patch(`/api/conversations/${chat.id}`, { data: { status: 'open' } })
  }
})
