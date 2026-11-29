import type { ArtifactCard, ArtifactItem, ConversationListItem } from '@omni/shared'
import { expect, test } from '@playwright/test'

const API = 'http://localhost:3100'

/**
 * Artifacts in the chat. A teammate sends the Returns card into a website chat from the inbox, and the inbox shows it
 * waiting for the customer; only that customer can tap it (another visitor's tap is refused). On the website, the
 * customer taps through the card and it fills in step by step (the widget's API is mocked there, so no AI runs).
 */
test('a teammate sends a card into a website chat, and only that customer can tap it', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  // The Returns artifact, on.
  const list = (await page.request.get('/api/artifacts').then((r) => r.json())) as { artifacts: ArtifactItem[] }
  for (const a of list.artifacts.filter((a) => a.key === 'returns_and_exchanges'))
    await page.request.delete(`/api/artifacts/${a.id}`)
  const made = (await page.request
    .post('/api/artifacts', { data: { template: 'returns_and_exchanges' } })
    .then((r) => r.json())) as ArtifactItem
  await page.request.post(`/api/artifacts/${made.id}/approve`)
  try {
    // A website chat whose customer has a sent order (the sample data's #1003).
    const chats = (await page.request
      .get('/api/conversations?status=all')
      .then((r) => r.json())) as ConversationListItem[]
    let chat: ConversationListItem | undefined
    let order: { number: number; status: string } | undefined
    for (const c of chats.filter((c) => c.channel === 'widget')) {
      const orders = (await page.request.get(`/api/orders?contactId=${c.contact.id}`).then((r) => r.json())) as {
        number: number
        status: string
      }[]
      order = orders.find((o) => ['shipped', 'fulfilled', 'delivered'].includes(o.status))
      if (order) {
        chat = c
        break
      }
    }
    test.skip(!chat || !order, 'The sample data has no website chat whose customer has a sent order')
    if (!chat || !order) return

    await page.goto(`/inbox/${chat.id}`)
    await page.getByRole('button', { name: 'Send a card' }).click()
    const dialog = page.getByRole('dialog', { name: 'Send a card' })
    await dialog.getByText('Return or exchange').click()
    await dialog.getByLabel('Their order').selectOption(String(order.number))
    await dialog.getByRole('button', { name: 'Send' }).click()
    await expect(page.getByText('Card sent')).toBeVisible()
    const card = page.getByRole('region', { name: 'Return or exchange' }).last()
    await expect(card.getByText('Which item?')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('inbox-card.png') })

    // Another visitor of the same website can't tap it.
    const runs = (await page.request.get(`/api/conversations/${chat.id}/messages`).then((r) => r.json())) as {
      artifact: ArtifactCard | null
    }[]
    const runId = runs.findLast((m) => m.artifact)?.artifact?.runId
    expect(runId).toBeTruthy()
    const config = await request.get(`${API}/api/widget/wk_demo7bd9ed5c8449/config`)
    if (config.ok()) {
      const { token } = (await request
        .post(`${API}/api/widget/wk_demo7bd9ed5c8449/session`, { data: {} })
        .then((r) => r.json())) as { token: string }
      const stranger = await request.post(`${API}/api/widget/wk_demo7bd9ed5c8449/artifacts/${runId}/answer`, {
        headers: { Authorization: `Bearer ${token}` },
        data: { answer: 'too_small' },
      })
      expect(stranger.status()).toBe(404)
    }
  } finally {
    await page.request.delete(`/api/artifacts/${made.id}`)
  }
})

test('on the website, the customer taps through the card and it fills in', async ({ page }) => {
  const step = (over: Partial<ArtifactCard['steps'][number]>) =>
    ({ done: false, ...over }) as ArtifactCard['steps'][number]
  const item = step({
    id: 'item',
    kind: 'ask',
    text: 'Which item?',
    choices: [{ id: 'l1', label: 'Maroon kurta · M' }],
  })
  const reason = step({
    id: 'reason',
    kind: 'ask',
    text: 'What’s wrong with it?',
    choices: [
      { id: 'too_small', label: 'Too small' },
      { id: 'damaged', label: 'Damaged' },
    ],
  })
  const cards: ArtifactCard[] = [
    {
      runId: 'run1',
      artifact: 'returns',
      title: 'Return or exchange',
      orderNumber: 1042,
      status: 'open',
      steps: [item],
      done: null,
    },
    {
      runId: 'run1',
      artifact: 'returns',
      title: 'Return or exchange',
      orderNumber: 1042,
      status: 'open',
      steps: [{ ...item, done: true, answer: 'Maroon kurta · M' }, reason],
      done: null,
    },
    {
      runId: 'run1',
      artifact: 'returns',
      title: 'Return or exchange',
      orderNumber: 1042,
      status: 'done',
      steps: [
        { ...item, done: true, answer: 'Maroon kurta · M' },
        { ...reason, done: true, answer: 'Too small' },
        step({ id: 'window', kind: 'check', text: 'Sent 4 days ago · inside the 7-day window', ok: true, done: true }),
        step({ id: 'book', kind: 'do', text: 'Exchange accepted', ok: true, done: true }),
      ],
      done: 'Sorted in a few taps',
    },
  ]
  let at = 0
  const taps: string[] = []
  await page.route(`${API}/api/widget/wk_test/**`, async (route) => {
    const url = route.request().url()
    if (url.endsWith('/config'))
      return route.fulfill({ json: { name: 'Test shop', greeting: 'Hi!', color: '#8a1c3c', suggestions: [] } })
    if (url.endsWith('/session')) return route.fulfill({ json: { token: 'visitor.sig' } })
    if (url.includes('/artifacts/run1/answer')) {
      taps.push((route.request().postDataJSON() as { answer: string }).answer)
      at++
      return route.fulfill({ json: cards[at] })
    }
    return route.fulfill({
      headers: { 'X-Chat-Mode': 'ai', 'Access-Control-Expose-Headers': 'X-Chat-Mode' },
      json: [
        {
          id: 'm1',
          from: 'visitor',
          senderType: 'contact',
          content: 'The kurta is too small',
          attachments: [],
          artifact: null,
          createdAt: new Date().toISOString(),
        },
        {
          id: 'm2',
          from: 'business',
          senderType: 'ai',
          content: 'Sorry! You can sort it right here.',
          attachments: [],
          artifact: cards[at],
          createdAt: new Date().toISOString(),
        },
      ],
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
  const card = page.getByRole('region', { name: 'Return or exchange' })
  await expect(card.getByText('Which item?')).toBeVisible()
  await card.getByRole('button', { name: 'Maroon kurta · M' }).click()
  await card.getByRole('button', { name: 'Too small' }).click()
  await expect(card.getByText('Exchange accepted ✓')).toBeVisible()
  await expect(card.getByText('Sorted in a few taps ✓')).toBeVisible()
  expect(taps).toEqual(['l1', 'too_small'])
  await page.screenshot({ path: test.info().outputPath('widget-card.png') })
})
