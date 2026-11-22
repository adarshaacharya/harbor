import { expect, test } from '@playwright/test'

/**
 * Turning a connector off until a day (Wassist's pause): its page offers "Turn off until…", sends the day, and then
 * reads "Off until" that day. The connector is made up by the test (a real one needs its server).
 */
test('a connector can be turned off until a day', async ({ page }) => {
  const id = crypto.randomUUID()
  let connector = {
    id,
    name: 'Stock sheet',
    url: 'https://tools.example.com/mcp',
    auth: 'none',
    authHeader: null,
    hasSecret: false,
    enabled: true,
    offUntil: null as string | null,
    agents: ['assistant'],
    tools: [],
    lastError: null,
    checkedAt: null,
    stats: { calls7d: 0, failed7d: 0, lastAt: null },
  }
  let sent: { offUntil?: string } | undefined
  await page.route('**/api/connectors', (route) => route.fulfill({ json: [connector] }))
  await page.route(`**/api/connectors/${id}/calls`, (route) => route.fulfill({ json: [] }))
  await page.route(`**/api/connectors/${id}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    sent = route.request().postDataJSON()
    connector = { ...connector, offUntil: sent?.offUntil ?? null }
    await route.fulfill({ json: connector })
  })

  await page.goto(`/settings/connectors/${id}`)
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Turn off until…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Turn off Stock sheet until' })
  await dialog.getByLabel('Back on').fill('2099-01-15')
  await dialog.getByRole('button', { name: 'Turn off' }).click()
  await expect.poll(() => sent?.offUntil?.slice(0, 4)).toBe('2099')
  await expect(page.getByText('Off until 15 Jan', { exact: true })).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Stock sheet on or off' })).not.toBeChecked()
})
