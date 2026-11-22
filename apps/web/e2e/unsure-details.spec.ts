import { expect, test } from '@playwright/test'

/**
 * Field confidence on an order (Fcomation's): when the AI places an order from details it had to guess, it marks
 * them, and the order shows which to check. The sample data has Ram's order, given a landmark for an address.
 */
test('an order shows the details the AI was unsure of', async ({ page }) => {
  const orders = (await page.request.get('/api/orders?status=confirmed').then((r) => r.json())) as {
    number: number
    customerName: string | null
    unsure: string[]
  }[]
  const ram = orders.find((o) => o.customerName === 'Ram Thapa' && o.unsure.includes('address'))
  if (!ram) throw new Error('The sample data needs Ram Thapa’s order with an unclear address')

  await page.goto(`/orders?order=${ram.number}`)
  await expect(page.getByText('Near the big peepal tree, Lalitpur')).toBeVisible()
  await expect(page.getByText('The AI wasn’t sure of the address. Check with the customer.')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('unsure-details.png') })
})
