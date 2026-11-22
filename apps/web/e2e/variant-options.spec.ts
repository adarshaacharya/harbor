import { expect, test } from '@playwright/test'

/** Named options (Shopify's Size × Colour): labels like "Red / L" read as options the AI can match. */
test('a product’s option names are kept and shown for editing', async ({ page }) => {
  const run = Date.now().toString().slice(-6)
  const made = (await page.request
    .post('/api/products', {
      data: {
        name: `E2E options ${run}`,
        currency: 'NPR',
        optionNames: ['Colour', 'Size'],
        variants: [
          { label: 'Red / L', price: 1500, stock: 3 },
          { label: 'Blue / XL', price: 1500, stock: 2 },
        ],
      },
    })
    .then((r) => r.json())) as { id: string; optionNames: string[] }
  try {
    expect(made.optionNames).toEqual(['Colour', 'Size'])
    await page.goto(`/products/${made.id}`)
    await expect(page.getByLabel('Options')).toHaveValue('Colour, Size')
  } finally {
    await page.request.delete(`/api/products/${made.id}`)
  }
})
