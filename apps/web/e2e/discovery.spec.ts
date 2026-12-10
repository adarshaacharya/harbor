import { expect, test } from '@playwright/test'

const at = new Date(Date.now() - 2 * 3600_000).toISOString()
const SEARCHES = {
  items: [
    {
      id: 's1',
      at,
      query: 'festive kurta for a wedding',
      mustHaves: { maxPrice: 5000, options: { Size: 'M' } },
      funnel: { active: 412, matched: 61, fit: 12, shown: 3 },
      missed: null,
      agentKey: 'sales',
      chat: { id: '00000000-0000-0000-0000-000000000001', customer: 'Priya', channel: 'whatsapp' },
      shown: [
        {
          id: 'p1',
          name: 'Silk Banarasi Kurta',
          price: 4800,
          currency: 'NPR',
          image: null,
          why: 'Maroon silk with gold zari: made for weddings',
        },
        {
          id: 'p2',
          name: 'Gold Chanderi Set',
          price: 4200,
          currency: 'NPR',
          image: null,
          why: 'Light and shiny; comes with a dupatta',
        },
      ],
      order: { id: 'o1', number: 1042, total: 5400, currency: 'NPR' },
    },
    {
      id: 's2',
      at,
      query: 'kids kurta',
      mustHaves: { options: { Size: '6' } },
      funnel: { active: 412, matched: 9, fit: 0, shown: 0 },
      missed: 'none in 6; 9 in other options',
      agentKey: 'sales',
      chat: null,
      shown: [],
      order: null,
    },
  ],
  next: null,
}

/**
 * Discovery on Agents: every product search with its must-haves, the funnel, what was shown and why, and the order
 * that followed (mocked, since searches come from AI chats); the shop's picking rules, saved for real and removed;
 * and what customers asked for that nothing fit.
 */
test('Discovery shows each product search step by step, the picking rules and what was not found', async ({ page }) => {
  await page.route('**/api/discovery/searches', (route) => route.fulfill({ json: SEARCHES }))
  await page.route('**/api/discovery/stats', (route) =>
    route.fulfill({
      json: { searches: 146, chats: 118, found: 133, ordered: 27, orderedTotal: 118400, currency: 'NPR' },
    }),
  )
  await page.route('**/api/discovery/not-found', (route) =>
    route.fulfill({ json: [{ query: 'kids kurta', times: 4, why: 'none in 6; 9 in other options', last: at }] }),
  )
  await page.request.put('/api/discovery/rules', { data: { rules: [] } })

  await page.setViewportSize({ width: 1440, height: 900 })
  // The old Product search tab lands on Results, where it is a section.
  await page.goto('/review?tab=search')
  await expect(page).toHaveURL(/\/review\?tab=results/)
  await expect(page.getByRole('region', { name: 'Product search' })).toContainText('91% found a fit')
  const funnel = page.getByLabel('Funnel')
  await expect(funnel).toContainText('412')
  await expect(funnel).toContainText('Fit all they need')
  await expect(page.getByText('Maroon silk with gold zari: made for weddings')).toBeVisible()
  await expect(page.getByText('Ordered NPR 5,400 · order #1042')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('searches.png') })

  await page.getByRole('button', { name: /kids kurta/ }).click()
  await expect(page.getByText('none in 6; 9 in other options').first()).toBeVisible()
  await expect(page.getByText('Nothing fit, so nothing was shown.')).toBeVisible()

  // How it picks: rules written here, kept as a skill the Sales agent follows.
  await page.getByRole('button', { name: 'How it picks' }).click()
  await page.getByRole('button', { name: 'Add a rule' }).click()
  await page.getByLabel('Rule 1', { exact: true }).fill('Show new arrivals first when they fit.')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved. The AI uses them from the next search.')).toBeVisible()
  const skills = (await page.request.get('/api/playbooks').then((r) => r.json())) as {
    name: string
    instructions: string
    agents: string[]
  }[]
  const picking = skills.find((s) => s.name === 'Picking products')
  expect(picking?.instructions).toContain('Show new arrivals first when they fit.')
  expect(picking?.agents).toContain('sales')
  await page.screenshot({ path: test.info().outputPath('rules.png') })

  await page.getByRole('button', { name: /^Not found/ }).click()
  await expect(page.getByText('kids kurta')).toBeVisible()
  await expect(page.getByText('4 times')).toBeVisible()

  await page.request.put('/api/discovery/rules', { data: { rules: [] } })
})
