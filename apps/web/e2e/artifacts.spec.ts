import type { ArtifactCard, ArtifactItem } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * Artifacts on the owner's side (Manifest's Artifacts): a ready one is added from the Artifacts tab as a draft, its
 * steps show what the customer taps and what code checks, Try it runs it on a real order as a customer would (nothing
 * booked, no AI), the JSON is edited by hand with live checks, a change asked in words redrafts it (the AI is mocked),
 * and Approve turns it on. Made through the app and removed at the end.
 */
test('a ready artifact is added, tried on a real order, edited as JSON and approved', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const list = (await page.request.get('/api/artifacts').then((r) => r.json())) as { artifacts: ArtifactItem[] }
  for (const a of list.artifacts.filter((a) => a.key === 'returns_and_exchanges'))
    await page.request.delete(`/api/artifacts/${a.id}`)

  await page.goto('/agents?tab=artifacts&view=browse')
  const ready = page.getByRole('list', { name: 'Prebuilt artifacts' })
  await ready.getByRole('button', { name: /^Add / }).first().click()
  await expect(page).toHaveURL(/\/agents\/artifacts\//)
  const id = page.url().split('/').pop() ?? ''
  try {
    await expect(page.getByText('Draft', { exact: true })).toBeVisible()
    const steps = page.getByRole('list', { name: 'Steps' })
    await expect(steps.getByText('Items from their order')).toBeVisible()
    await expect(steps.getByText('Sent within 7 days?')).toBeVisible()
    await expect(steps.getByText('Book the return or exchange')).toBeVisible()

    // An order it can run on (sent, with something still returnable), found the way Try it reads it.
    const orders = (await page.request.get(`/api/artifacts/${id}/orders`).then((r) => r.json())) as { number: number }[]
    let order: number | null = null
    for (const o of orders) {
      const res = await page.request.post(`/api/artifacts/${id}/try`, { data: { orderNumber: o.number } })
      // A sent order: its window check reads "Sent N days ago".
      if (!res.ok()) continue
      let card = (await res.json()) as ArtifactCard
      const first = card.steps.at(-1)?.choices?.[0]
      if (!first) continue
      card = await page.request
        .post(`/api/artifacts/runs/${card.runId}/answer`, { data: { answer: first.id } })
        .then(() => page.request.post(`/api/artifacts/runs/${card.runId}/answer`, { data: { answer: 'too_small' } }))
        .then((r) => r.json())
      if (card.steps.some((s) => s.id === 'window' && s.text.startsWith('Sent'))) {
        order = o.number
        break
      }
    }
    if (!order) throw new Error('The sample data needs a sent order with a chat')

    // Try it: tap through as a customer.
    const tryIt = page.getByRole('complementary', { name: 'Try it' })
    await tryIt.getByLabel('Order to try it on').selectOption(String(order))
    await tryIt.getByRole('button', { name: 'Start' }).click()
    const card = tryIt.getByRole('region', { name: 'Return or exchange' })
    await expect(card.getByText('Which item?')).toBeVisible()
    await card.getByRole('listitem').first().getByRole('button').first().click()
    await card.getByRole('button', { name: 'Too small' }).click()
    await expect(card.getByText(/inside|outside the 7-day window/)).toBeVisible()
    await card.getByRole('button', { name: 'Swap for another size' }).click()
    await expect(card.getByText('Exchange would be booked (a preview: nothing is booked)')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('artifact-try.png') })

    // The JSON, edited by hand: a broken edit is caught as it's typed; a good one saves.
    await page.getByRole('tab', { name: 'JSON' }).click()
    const json = page.getByLabel('Artifact JSON')
    const text = await json.inputValue()
    await json.fill(text.replace('"wants": "resolution"', '"wants": "nowhere"'))
    await expect(page.getByRole('alert')).toContainText('“nowhere” must be a step before this one')
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
    await json.fill(text.replace('"sent_within_days": 7', '"sent_within_days": 10'))
    await page.screenshot({ path: test.info().outputPath('artifact-json.png') })
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('Saved as the waiting version')).toBeVisible()
    await page.getByRole('tab', { name: 'Steps' }).click()
    await expect(steps.getByText('Sent within 10 days?')).toBeVisible()

    // A change asked in words: the AI redrafts it (mocked here) and the steps show the new one.
    const now = (await page.request.get(`/api/artifacts/${id}`).then((r) => r.json())) as ArtifactItem
    await page.route(`**/api/artifacts/${id}/redraft`, (route) => {
      const draft = now.draft ?? now.definition
      if (!draft) return route.abort()
      return route.fulfill({
        json: {
          ...now,
          draft: {
            ...draft,
            steps: [
              ...draft.steps.slice(0, 2),
              { id: 'photo', input: 'A photo of the damage', kind: 'text', when: { reason: 'damaged' } },
              ...draft.steps.slice(2),
            ],
          },
        } satisfies ArtifactItem,
      })
    })
    await page.getByLabel('Ask for a change').fill('ask for a photo when it’s damaged')
    await page.getByRole('button', { name: 'Change', exact: true }).click()
    await expect(steps.getByText('A photo of the damage')).toBeVisible()
    await expect(steps.getByText('Only when reason is damaged')).toBeVisible()
    await page.unroute(`**/api/artifacts/${id}/redraft`)
    await page.reload()

    // Approve: the waiting version becomes v1 and it's on.
    await page.getByRole('button', { name: 'Approve and turn on' }).click()
    await expect(page.getByText('v1 is on')).toBeVisible()
    await page.goto('/agents?tab=artifacts')
    await expect(
      page.getByRole('list', { name: 'Your artifacts' }).getByRole('link', { name: /Return or exchange/ }),
    ).toContainText('On · v1')
    await page.screenshot({ path: test.info().outputPath('artifacts-tab.png') })
  } finally {
    await page.request.delete(`/api/artifacts/${id}`)
  }
})

test('the ready "Track an order" shows where an order is, on a real order', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const list = (await page.request.get('/api/artifacts').then((r) => r.json())) as { artifacts: ArtifactItem[] }
  for (const a of list.artifacts.filter((a) => a.key === 'track_order'))
    await page.request.delete(`/api/artifacts/${a.id}`)
  await page.goto('/agents?tab=artifacts&view=browse')
  const ready = page.getByRole('list', { name: 'Prebuilt artifacts' })
  await expect(ready.getByText('Cancel an order', { exact: true })).toBeVisible()
  await expect(ready.getByText('Size guide', { exact: true })).toBeVisible()
  await ready.getByRole('button', { name: 'Add Track an order' }).click()
  await expect(page).toHaveURL(/\/agents\/artifacts\//)
  const id = page.url().split('/').pop() ?? ''
  try {
    await expect(page.getByRole('list', { name: 'Steps' }).getByText('Where the order is')).toBeVisible()
    const orders = (await page.request.get(`/api/artifacts/${id}/orders`).then((r) => r.json())) as {
      number: number
      status: string
    }[]
    const sent = orders.find((o) => o.status === 'fulfilled')
    test.skip(!sent, 'The sample data has no sent order with a chat')
    if (!sent) return
    const tryIt = page.getByRole('complementary', { name: 'Try it' })
    await tryIt.getByLabel('Order to try it on').selectOption(String(sent.number))
    await tryIt.getByRole('button', { name: 'Start' }).click()
    const card = tryIt.getByRole('region', { name: 'Where’s my order' })
    await expect(card.getByText(/^Sent|Delivered|On the way|Out for delivery/)).toBeVisible()
    await card.getByRole('button', { name: 'All good, thanks' }).click()
    await expect(card.getByText('Glad to help!')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('track-try.png') })
  } finally {
    await page.request.delete(`/api/artifacts/${id}`)
  }
})
