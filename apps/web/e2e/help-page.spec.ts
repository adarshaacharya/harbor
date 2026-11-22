import { expect, test } from '@playwright/test'

/**
 * The shop's public help page (Boom's, Bik's and Delyt's help centre): nothing in the AI's knowledge is public until
 * the owner shows it. Showing one answer puts it on /s/<shop>/help with a Help link from the shop page; hiding it
 * takes the page down again.
 */
test('an answer the owner shows goes on the public help page, and only then', async ({ page }) => {
  const { slug } = (await page.request.get('/api/workspace').then((r) => r.json())) as { slug: string }
  const help = `/s/${slug}/help`
  const sources = (await page.request.get('/api/knowledge').then((r) => r.json())) as {
    id: string
    title: string
    public: boolean
  }[]
  const shown = sources.filter((s) => s.public)
  for (const s of shown) await page.request.patch(`/api/knowledge/${s.id}`, { data: { public: false } })
  const answer = sources[0]
  if (!answer) throw new Error('The sample data needs a knowledge entry')
  try {
    expect((await page.request.get(help)).status()).toBe(404)

    await page.goto('/agents?tab=knowledge')
    await page.getByRole('button', { name: `Actions for ${answer.title}` }).click()
    await page.getByRole('menuitem', { name: 'Show on help page' }).click()
    await expect(page.getByText('Shown on your help page')).toBeVisible()

    await page.goto(`/s/${slug}`)
    await page.getByRole('link', { name: 'Help', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`${help}$`))
    await expect(page.getByText(answer.title)).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('help-page.png'), fullPage: true })

    await page.request.patch(`/api/knowledge/${answer.id}`, { data: { public: false } })
    expect((await page.request.get(help)).status()).toBe(404)
  } finally {
    await page.request.patch(`/api/knowledge/${answer.id}`, { data: { public: false } })
    for (const s of shown) await page.request.patch(`/api/knowledge/${s.id}`, { data: { public: true } })
  }
})
