import type { ConnectedAppItem, TelegramStatus } from '@harbor/shared'
import { expect, type Page, test } from '@playwright/test'

/**
 * Settings › MCP & message apps: AI apps over MCP and message apps (Telegram), each a card that opens its own setup. Telegram's three
 * states and a signed-in Claude Code are answered by the test, so no bot or AI app is needed. Captured wide and on a
 * phone.
 */

const bot = { username: 'linden_shop_bot' }
const states: Record<string, TelegramStatus> = {
  none: { bot: null, me: { linked: false, telegramName: null }, linked: [] },
  unlinked: { bot, me: { linked: false, telegramName: null }, linked: [] },
  linked: {
    bot,
    me: { linked: true, telegramName: 'Asha' },
    linked: [
      {
        userId: 'u1',
        name: 'Asha Rai',
        telegramName: 'Asha',
        linkedAt: new Date(Date.now() - 86_400_000).toISOString(),
      },
      { userId: 'u2', name: 'Bikash', telegramName: null, linkedAt: new Date(Date.now() - 3_600_000).toISOString() },
    ],
  },
}
const claudeCode: ConnectedAppItem = {
  id: 'consent-1',
  name: 'Claude Code (linden-thread)',
  icon: null,
  uri: null,
  scope: 'write',
  createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
}

async function open(page: Page, telegram: TelegramStatus) {
  await page.route('**/api/telegram', (route) => route.fulfill({ json: telegram }))
  await page.route('**/api/agent-tokens/apps', (route) => route.fulfill({ json: [claudeCode] }))
  await page.goto('/settings/other-apps')
}

/** Waits for the dialog's open animation, so its screenshot isn't half faded in. */
const shot = async (page: Page, name: string) => {
  await page
    .getByRole('dialog')
    .evaluate((el) => Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished)))
  await page.screenshot({ path: test.info().outputPath(name) })
}

/** A card by the app's name as written on it. */
const card = (page: Page, list: string, name: string) =>
  page
    .getByRole('list', { name: list })
    .getByRole('listitem')
    .filter({ has: page.getByText(name, { exact: true }) })
    .getByRole('button')

test('MCP and message apps, each app with its own setup', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, states.none)

  // Two groups, and the settings menu names them both.
  await expect(page.getByRole('link', { name: 'MCP & message apps' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Message apps' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'MCP' })).toBeVisible()
  const ai = page.getByRole('list', { name: 'MCP' }).getByRole('button')
  await expect(ai).toHaveCount(9)
  for (const name of ['ChatGPT', 'Claude', 'Claude Code', 'Codex', 'Gemini', 'Cursor', 'GitHub Copilot', 'Windsurf']) {
    await expect(card(page, 'MCP', name)).toBeVisible()
  }
  await expect(page.getByRole('list', { name: 'Message apps' }).getByRole('button')).toHaveCount(1)

  // A signed-in Claude Code shows on its own card, not on Claude's.
  await expect(card(page, 'MCP', 'Claude Code')).toContainText('Connected 2 days ago')
  await expect(card(page, 'MCP', 'Claude')).toContainText('Not connected')
  await page.screenshot({ path: test.info().outputPath('other-apps-wide.png'), fullPage: true })

  // Claude Code: the exact command with this shop's address, and the sign-in it made.
  await card(page, 'MCP', 'Claude Code').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Use your shop in Claude Code' })).toBeVisible()
  await expect(dialog).toContainText(/claude mcp add --transport http --scope user \S+ https?:\/\/\S+\/mcp/)
  await expect(dialog.getByText('Claude Code (linden-thread)')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Disconnect' })).toBeVisible()
  await shot(page, 'claude-code-dialog.png')
  await page.keyboard.press('Escape')

  // Cursor and VS Code install in one click; Claude opens its form filled in.
  await card(page, 'MCP', 'Cursor').click()
  const cursorLink = dialog.getByRole('link', { name: 'Add to Cursor' })
  await expect(cursorLink).toHaveAttribute(
    'href',
    /^cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install\?name=.+&config=/,
  )
  const config = new URL((await cursorLink.getAttribute('href')) ?? '').searchParams.get('config') ?? ''
  expect(JSON.parse(atob(config))).toEqual({ url: expect.stringMatching(/\/mcp$/) })
  await page.keyboard.press('Escape')
  await card(page, 'MCP', 'GitHub Copilot').click()
  await expect(dialog.getByRole('link', { name: 'Add to VS Code' })).toHaveAttribute(
    'href',
    /^https:\/\/vscode\.dev\/redirect\?url=vscode%3Amcp%2Finstall/,
  )
  await page.keyboard.press('Escape')
  await card(page, 'MCP', 'Claude').click()
  await expect(dialog.getByRole('link', { name: 'Add to Claude' })).toHaveAttribute(
    'href',
    /^https:\/\/claude\.ai\/customize\/connectors\?modal=add-custom-connector/,
  )
  await page.keyboard.press('Escape')

  // Any other app: the address, and personal tokens for apps that can't sign in.
  await card(page, 'MCP', 'Any MCP app').click()
  await expect(dialog.getByRole('heading', { name: 'Personal tokens' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Copy address' })).toBeVisible()
  await page.keyboard.press('Escape')

  // Telegram, not connected: what it does, BotFather steps and a hidden token field.
  const telegram = card(page, 'Message apps', 'Telegram')
  await expect(telegram).toContainText('Not connected')
  await telegram.click()
  await expect(dialog.getByText(/morning summary/)).toBeVisible()
  await expect(dialog.getByRole('link', { name: '@BotFather' })).toHaveAttribute('href', 'https://t.me/BotFather')
  await expect(dialog.getByLabel('Bot token')).toHaveAttribute('type', 'password')
  await expect(dialog.getByRole('button', { name: 'Connect bot' })).toBeVisible()
  await shot(page, 'telegram-connect.png')
})

test('telegram: link yourself, then test, chat and manage the bot', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, states.unlinked)
  const telegram = card(page, 'Message apps', 'Telegram')
  await expect(telegram).toContainText('@linden_shop_bot · link your Telegram')
  await telegram.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Link my Telegram' })).toBeVisible()
  await page.keyboard.press('Escape')

  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await open(page, states.linked)
  await expect(telegram).toContainText('On · @linden_shop_bot · 2 teammates')
  await telegram.click()
  await expect(dialog.getByText('Linked as Asha')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Send a test' })).toBeVisible()
  await expect(dialog.getByRole('link', { name: 'Open chat' })).toHaveAttribute('href', 'https://t.me/linden_shop_bot')
  await expect(dialog.getByRole('heading', { name: 'Linked teammates · 2' })).toBeVisible()
  await expect(dialog.getByText('Bikash')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Disconnect' })).toBeVisible()
  await shot(page, 'telegram-linked.png')
  await page.keyboard.press('Escape')

  // On a phone the cards stack in one column.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(page.getByRole('heading', { name: 'MCP' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('other-apps-phone.png'), fullPage: true })
  await telegram.click()
  await expect(dialog.getByRole('button', { name: 'Send a test' })).toBeVisible()
  await shot(page, 'telegram-phone.png')
})
