import { expect, test } from '@playwright/test'

/**
 * Chat links (Spur's, Kosmc's): a WhatsApp link with a ready message and a ref, listed in Settings›Links and counted
 * per link in Reports›Links, with a QR code. Removed after.
 */
test('a chat link is made with its ref in the message, and can be removed', async ({ page }) => {
  // A run that stopped half-way leaves its link: start clean.
  const before = (await page.request.get('/api/chat-links').then((r) => r.json())) as {
    links: { id: string; name: string }[]
  }
  for (const l of before.links.filter((l) => l.name === 'E2E story link'))
    await page.request.delete(`/api/chat-links/${l.id}`)
  await page.goto('/settings/links')
  await page.getByRole('button', { name: 'New link' }).click()
  await page.getByLabel('Name').fill('E2E story link')
  await page.getByLabel('First message').fill('Hi! I saw the red saree in your story')
  await page.getByRole('button', { name: 'Add link' }).click()
  await expect(page.getByText('E2E story link', { exact: true })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('chat-links.png') })
  // Its numbers are in Reports only.
  await page.goto('/reports')
  await expect(page.getByRole('row', { name: /E2E story link/ })).toContainText('0')
  await page.goBack()

  const { whatsapp, links } = (await page.request.get('/api/chat-links').then((r) => r.json())) as {
    whatsapp: string | null
    links: { id: string; name: string; ref: string; url: string | null }[]
  }
  const link = links.find((l) => l.name === 'E2E story link')
  expect(link?.ref).toMatch(/^[A-HJ-NP-Z2-9]{5}$/)
  if (whatsapp) {
    expect(link?.url).toBe(
      `https://wa.me/${whatsapp}?text=${encodeURIComponent(`Hi! I saw the red saree in your story (ref ${link?.ref})`)}`,
    )
  }
  // The QR code for a flyer, shown and saved as a PNG. The test shop may have no WhatsApp, so the list says it has one.
  await page.route('**/api/chat-links', async (route) => {
    const res = await route.fetch()
    const body = (await res.json()) as { links: { url: string | null }[] }
    await route.fulfill({
      response: res,
      json: {
        ...body,
        whatsapp: '9779800000000',
        links: body.links.map((l) => ({ ...l, url: l.url ?? 'https://wa.me/9779800000000' })),
      },
    })
  })
  await page.reload()
  await page.getByRole('button', { name: 'QR code for E2E story link' }).click()
  await expect(page.getByRole('img', { name: 'QR code for E2E story link' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('chat-link-qr.png') })
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download' }).click()
  expect((await download).suggestedFilename()).toBe('e2e-story-link-qr.png')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Delete E2E story link' }).click()
  await expect(page.getByText('E2E story link', { exact: true })).toBeHidden()
})
