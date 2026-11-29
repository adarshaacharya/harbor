import { expect, test } from '@playwright/test'

/**
 * The Library tab: ready-made agents, skills and routines by section. Adding Returns makes a draft with its tests,
 * which run on the shop straight away (mocked here, so no AI is called); it can't go live until they pass. Removed at
 * the end, and any left by a run that stopped halfway are removed first.
 */
test('an agent from the Library arrives as a draft whose tests gate going live', async ({ page }) => {
  const agents = (await page.request.get('/api/agents').then((r) => r.json())) as { id: string; name: string }[]
  for (const a of agents.filter((a) => a.name === 'Returns')) await page.request.delete(`/api/agents/${a.id}`)
  await page.route('**/api/learning/tests/run?agent=*', (route) =>
    route.fulfill({
      json: {
        total: 2,
        passed: 2,
        results: [1, 2].map((n) => ({
          testId: `t${n}`,
          name: `Test ${n}`,
          passed: true,
          tries: 1,
          was: null,
          reply: '',
        })),
      },
    }),
  )

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/agents?tab=library')
  for (const section of ['Selling', 'Support', 'After the sale', 'Marketing', 'Back office'])
    await expect(page.getByRole('heading', { name: section })).toBeVisible()
  await expect(page.getByRole('link', { name: /Make your own/ })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('library.png') })

  // Search narrows it down; a section narrows it further.
  await page.getByLabel('Search the Library').fill('return')
  await expect(page.getByRole('button', { name: 'Returns', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Size guide', exact: true })).toBeHidden()
  await page.getByLabel('Search the Library').fill('')
  await page.getByRole('button', { name: /^Marketing/, pressed: false }).click()
  await expect(page.getByRole('heading', { name: 'Selling' })).toBeHidden()
  await page.getByRole('button', { name: /^All/ }).click()

  await page.getByRole('button', { name: 'Returns', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Returns' })
  await expect(sheet.getByText('Offer an exchange or another size first.')).toBeVisible()
  await expect(sheet.getByRole('listitem').filter({ hasText: 'Refunds and money' })).toContainText('Always asks you')
  await expect(sheet.getByText('Starts as a draft.')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('sheet.png') })

  await sheet.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(sheet.getByRole('img', { name: '2 of 2 passed' })).toBeVisible()
  await expect(sheet.getByText('All passed. It can go live.')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('tested.png') })
  await sheet.getByRole('button', { name: 'Open' }).click()

  await expect(page).toHaveURL(/\/agents\/returns/)
  // The mocked run saved nothing, so its tests haven't passed on the shop: going live stays shut, here and on the server.
  await page.getByRole('button', { name: 'Go live' }).click()
  const summary = page.getByRole('dialog', { name: 'Put Returns live?' })
  await expect(summary.getByText('Run its tests first. It goes live once they pass.')).toBeVisible()
  await expect(summary.getByRole('button', { name: 'Go live' })).toBeDisabled()
  await page.keyboard.press('Escape')
  const live = await page.request.put('/api/agents/returns', { data: { status: 'live' } })
  expect(live.status()).toBe(409)

  // The Library knows it is in the shop now; the Agents list shows it with its icon as a draft.
  await page.goto('/agents?tab=library')
  await expect(page.getByRole('button', { name: 'Returns', exact: true })).toContainText('Added')
  await page.goto('/agents')
  await expect(page.getByRole('link').filter({ has: page.getByText('Returns', { exact: true }) })).toContainText(
    'Draft',
  )

  await page.request.delete('/api/agents/returns')
})
