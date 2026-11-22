import { expect, test } from '@playwright/test'

/** Website chat in the visitor's language (Tawk.to's): the widget's own words follow the browser; API mocked. */
const api = 'http://localhost:3100'
const mockWidget = async (page: import('@playwright/test').Page) => {
  await page.route(`${api}/api/widget/wk_lang/**`, (route) => {
    const url = route.request().url()
    if (url.endsWith('/config'))
      return route.fulfill({ json: { name: 'Pasal', greeting: 'Namaste!', color: '#D4441F', suggestions: [] } })
    if (url.endsWith('/session')) return route.fulfill({ json: { token: 'visitor.sig' } })
    return route.fulfill({ headers: { 'X-Chat-Mode': 'ai' }, json: [] })
  })
  await page.route(`${api}/e2e-lang`, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><body><script src="${api}/widget.js" data-key="wk_lang"></script></body></html>`,
    }),
  )
  await page.goto(`${api}/e2e-lang`)
}

test.describe('Nepali visitor', () => {
  test.use({ locale: 'ne-NP' })
  test('the widget speaks Nepali, and the shop’s greeting stays as written', async ({ page }) => {
    await mockWidget(page)
    await page.getByRole('button', { name: 'च्याट खोल्नुहोस्' }).click()
    await expect(page.getByPlaceholder('सन्देश लेख्नुहोस्…')).toBeVisible()
    await expect(page.getByText('केही सेकेन्डमै जवाफ')).toBeVisible()
    await expect(page.getByText('Namaste!')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('widget-nepali.png') })
  })
})

test.describe('Arabic visitor', () => {
  test.use({ locale: 'ar-EG' })
  test('the widget reads right to left', async ({ page }) => {
    await mockWidget(page)
    await page.getByRole('button', { name: 'فتح المحادثة' }).click()
    await expect(page.getByRole('dialog', { name: 'محادثة' })).toHaveAttribute('dir', 'rtl')
  })
})
