import { execFileSync } from 'node:child_process'
import { expect, test } from '@playwright/test'

/**
 * The website chat without pasting code (Tawk.to's and Crisp's plugins): Channels offers a WordPress plugin, for
 * WooCommerce shops too, with this shop's chat key and this install's address already in it. The zip is opened to
 * check it holds one plugin file that loads the chat with the right key.
 */
test('the website chat downloads as a WordPress plugin with the key in it', async ({ page }) => {
  const inboxes = (await page.request.get('/api/inboxes').then((r) => r.json())) as {
    channel: string
    externalAccountId: string
  }[]
  const keys = inboxes.filter((i) => i.channel === 'widget').map((i) => i.externalAccountId)
  if (!keys.length) throw new Error('The sample data needs a website chat')

  await page.goto('/settings/channels')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'download the plugin' }).first().click(),
  ])
  expect(download.suggestedFilename()).toBe('shop-chat.zip')
  const zip = test.info().outputPath('shop-chat.zip')
  await download.saveAs(zip)

  const files = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).trim().split('\n')
  expect(files).toEqual(['shop-chat/shop-chat.php'])
  execFileSync('unzip', ['-tq', zip])
  const php = execFileSync('unzip', ['-p', zip, 'shop-chat/shop-chat.php'], { encoding: 'utf8' })
  expect(php).toContain('Plugin Name: Shop chat')
  expect(php).toMatch(/'https?:\/\/[^']+\/widget\.js'/)
  const key = php.match(/data-key="([\w-]+)"/)?.[1]
  expect(keys).toContain(key)
})
