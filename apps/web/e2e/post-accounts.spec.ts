import { expect, test } from '@playwright/test'

/**
 * Threads, X and Pinterest accounts from pasted keys (Postiz's, Buffer's): the owner pastes the keys, Pinterest asks
 * for a board, and the account shows with the others and can be removed. The apps themselves can't be reached from a
 * test, so the server's answers are given here; the calls to the apps are checked in packages/posts (check:http).
 */
test('a Pinterest account is added with a board, then removed', async ({ page }) => {
  const added = {
    accountId: '00000000-0000-4000-8000-000000000077',
    channel: 'pinterest',
    name: 'Kurta House',
    ownKeys: true,
  }
  let has = false
  const sent: unknown[] = []
  await page.route('**/api/posts', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const res = await route.fetch()
    const body = (await res.json()) as { accounts: unknown[] }
    await route.fulfill({ response: res, json: { ...body, accounts: has ? [...body.accounts, added] : body.accounts } })
  })
  await page.route('**/api/posts/accounts/check', async (route) => {
    sent.push(route.request().postDataJSON())
    await route.fulfill({
      json: {
        name: 'Kurta House',
        boards: [
          { id: 'b1', name: 'New in' },
          { id: 'b2', name: 'Festive' },
        ],
      },
    })
  })
  await page.route('**/api/posts/accounts', async (route) => {
    sent.push(route.request().postDataJSON())
    has = true
    await route.fulfill({ json: { id: added.accountId, name: 'Kurta House' } })
  })
  await page.route(`**/api/posts/accounts/${added.accountId}`, async (route) => {
    has = false
    await route.fulfill({ json: { ok: true } })
  })

  await page.goto('/posts?tab=accounts')
  await page.getByRole('button', { name: 'Add' }).nth(2).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Add a Pinterest account')).toBeVisible()
  await dialog.getByLabel('App ID').fill('1500001')
  await dialog.getByLabel('App secret').fill('pin-secret-for-the-test')
  await dialog.getByRole('button', { name: 'Next' }).click()
  await dialog.getByRole('combobox', { name: 'Board' }).click()
  await page.getByRole('option', { name: 'Festive' }).click()
  await page.screenshot({ path: test.info().outputPath('pinterest-board.png') })
  await dialog.getByRole('button', { name: 'Add account' }).click()
  await expect(page.getByText('Added Kurta House')).toBeVisible()
  expect(sent.at(-1)).toEqual({
    network: 'pinterest',
    appId: '1500001',
    appSecret: 'pin-secret-for-the-test',
    boardId: 'b2',
  })

  const row = page.getByRole('listitem').filter({ hasText: 'Kurta House' }).filter({ hasText: 'Pinterest' })
  await expect(row).toContainText('Ready')
  await page.screenshot({ path: test.info().outputPath('post-accounts.png') })
  await row.getByRole('button', { name: 'Remove Kurta House' }).click()
  await expect(page.getByText('Removed Kurta House')).toBeVisible()
  await expect(row).toBeHidden()
})

test('an X account asks for its four keys, each hidden', async ({ page }) => {
  await page.goto('/posts?tab=accounts')
  await page.getByRole('button', { name: 'Add' }).nth(1).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Add an X account')).toBeVisible()
  for (const label of ['API key', 'API key secret', 'Access token', 'Access token secret'])
    await expect(dialog.getByLabel(label, { exact: true })).toHaveAttribute('type', 'password')
  await dialog.getByRole('button', { name: 'Add account' }).click()
  await expect(dialog.getByText('Paste the API key', { exact: true })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('x-keys.png') })
})
