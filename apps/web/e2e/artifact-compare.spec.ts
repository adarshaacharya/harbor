import type { ArtifactCard, ArtifactItem, ConversationListItem, ProductItem } from '@harbor/shared'
import { expect, test } from '@playwright/test'

const API = 'http://localhost:3100'

/**
 * The ready "Compare products" artifact: products side by side, a tap picks one, then its size, and the chat carries
 * on with the AI. The owner tries it on two of the shop's products (nothing booked, no AI) and a teammate sends it
 * into a website chat; on the website the customer taps through it (the widget's API is mocked there, so no AI runs).
 */
test('the owner tries Compare products on two products, then a teammate sends it into a chat', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const list = (await page.request.get('/api/artifacts').then((r) => r.json())) as { artifacts: ArtifactItem[] }
  for (const a of list.artifacts.filter((a) => a.key === 'compare_products'))
    await page.request.delete(`/api/artifacts/${a.id}`)
  // Two products for sale with something in stock, with photos when there are.
  const catalogue = (await page.request.get('/api/products').then((r) => r.json())) as ProductItem[]
  const two = catalogue
    .filter((p) => p.active && p.variants.some((v) => v.stock > 0))
    .sort((a, b) => b.images.length - a.images.length)
    .slice(0, 2)
  test.skip(two.length < 2, 'The sample data needs two products in stock')
  const [first, second] = two
  if (!first || !second) return

  await page.goto('/agents?tab=artifacts')
  await page
    .getByRole('region', { name: 'Ready to add' })
    .locator('div')
    .filter({ hasText: /^Compare products/ })
    .getByRole('button', { name: 'Add' })
    .click()
  await expect(page).toHaveURL(/\/agents\/artifacts\//)
  const id = page.url().split('/').pop() ?? ''
  try {
    const steps = page.getByRole('list', { name: 'Steps' })
    await expect(steps.getByText('2 or 3 products side by side')).toBeVisible()
    await expect(steps.getByText('Sizes of the one they picked, in stock')).toBeVisible()
    await expect(steps.getByText('The AI carries on in the chat')).toBeVisible()

    // Try it: pick the two products, tap through as a customer.
    const tryIt = page.getByRole('complementary', { name: 'Try it' })
    await expect(tryIt.getByRole('button', { name: 'Start' })).toBeDisabled()
    await tryIt.getByRole('button', { name: 'Pick 2 or 3 products' }).click()
    await page.getByRole('option', { name: first.name, exact: true }).click()
    await page.getByRole('option', { name: second.name, exact: true }).click()
    await page.keyboard.press('Escape')
    await tryIt.getByRole('button', { name: 'Start' }).click()
    const card = tryIt.getByRole('region', { name: 'Compare' })
    await expect(card.getByText('Price', { exact: true })).toBeVisible()
    await expect(card.getByText('In stock', { exact: true }).first()).toBeVisible()
    // No AI picked them here, so there's no "Good for" line to show.
    await expect(card.getByText('Good for')).toHaveCount(0)
    await expect(card.getByText(first.name, { exact: true })).toBeVisible()
    await expect(card.getByText(second.name, { exact: true })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('compare-try.png') })
    await card.getByRole('button', { name: `Pick this: ${first.name}` }).click()
    await expect(card.getByRole('button', { name: `Pick this: ${first.name}` })).toHaveText('✓')
    // Its sizes in stock, unless it has only one (then it's that one).
    const sizes = first.variants.filter((v) => v.stock > 0)
    if (sizes.length > 1) {
      await expect(card.getByText('Which one?')).toBeVisible()
      await card.getByRole('listitem').last().getByRole('button').first().click()
    }
    await expect(card.getByText('✓ Done').last()).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('compare-picked.png') })

    // Approved, a teammate sends it into a website chat with two products.
    await page.request.post(`/api/artifacts/${id}/approve`)
    const chats = (await page.request
      .get('/api/conversations?status=all')
      .then((r) => r.json())) as ConversationListItem[]
    const chat = chats.find((c) => c.channel === 'widget')
    test.skip(!chat, 'The sample data has no website chat')
    if (!chat) return
    await page.goto(`/inbox/${chat.id}`)
    await page.getByRole('button', { name: 'Send a card' }).click()
    const dialog = page.getByRole('dialog', { name: 'Send a card' })
    await dialog.getByText('Compare', { exact: true }).click()
    await expect(dialog.getByRole('button', { name: 'Send' })).toBeDisabled()
    await dialog.getByRole('button', { name: 'Pick 2 or 3 products' }).click()
    await page.getByRole('option', { name: first.name, exact: true }).click()
    await page.getByRole('option', { name: second.name, exact: true }).click()
    await page.keyboard.press('Escape')
    await dialog.getByRole('button', { name: 'Send' }).click()
    await expect(page.getByText('Card sent')).toBeVisible()
    const sent = page.getByRole('region', { name: 'Compare' }).last()
    await expect(sent.getByText(second.name, { exact: true })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('compare-inbox.png') })
  } finally {
    await page.request.delete(`/api/artifacts/${id}`)
  }
})

test('on the website, the customer picks one side by side and the chat carries on', async ({ page }) => {
  const compare = {
    rows: ['Price', 'In stock', 'Good for'],
    pick: 'Pick this',
    products: [
      { id: 'p1', name: 'Maroon silk kurta', cells: ['NPR 3,200', 'M, L', 'Weddings, evenings'] },
      { id: 'p2', name: 'Maroon cotton kurta', cells: ['NPR 2,500', 'S, M, L, XL', 'Everyday, summer'] },
    ],
  }
  const pick = {
    id: 'pick',
    kind: 'compare',
    text: 'Pick this',
    choices: compare.products.map((p) => ({ id: p.id, label: p.name })),
    compare,
    done: false,
  } satisfies ArtifactCard['steps'][number]
  const size = {
    id: 'size',
    kind: 'ask',
    text: 'Which one?',
    choices: [
      { id: 'v1', label: 'M' },
      { id: 'v2', label: 'L' },
    ],
    done: false,
  } satisfies ArtifactCard['steps'][number]
  const base = { runId: 'run1', artifact: 'compare_products', title: 'Compare', orderNumber: null, done: null }
  const cards: ArtifactCard[] = [
    { ...base, status: 'open', steps: [pick], continues: null },
    { ...base, status: 'open', steps: [{ ...pick, done: true, answer: 'Maroon silk kurta' }, size], continues: null },
    {
      ...base,
      status: 'done',
      steps: [
        { ...pick, done: true, answer: 'Maroon silk kurta' },
        { ...size, done: true, answer: 'M' },
        { id: 'order', kind: 'do', text: '', done: true },
      ],
      continues: 'Maroon silk kurta · M',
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
          content: 'Silk or cotton, which kurta is better?',
          attachments: [],
          artifact: null,
          createdAt: new Date().toISOString(),
        },
        {
          id: 'm2',
          from: 'business',
          senderType: 'ai',
          content: 'Here they are side by side.',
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
  const card = page.getByRole('region', { name: 'Compare' })
  await expect(card.getByText('Weddings, evenings')).toBeVisible()
  await expect(card.getByText('Good for')).toBeVisible()
  await card.screenshot({ path: test.info().outputPath('widget-compare.png') })
  await card.getByRole('button', { name: 'Pick this: Maroon silk kurta' }).click()
  await expect(card.getByRole('button', { name: 'Pick this: Maroon silk kurta' })).toHaveText('✓')
  await card.getByRole('button', { name: 'M', exact: true }).click()
  await expect(card.getByRole('button', { name: 'M', exact: true })).toBeDisabled()
  // Handed back to the AI: no done line on the card; its reply carries on in the chat.
  await expect(card.locator('.artifact-done')).toHaveCount(0)
  expect(taps).toEqual(['p1', 'v1'])
  await page.screenshot({ path: test.info().outputPath('widget-compare-picked.png') })
})
