import type { Ability, Playbook } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * Prebuilt agents and skills, like an app store: every one the library has, as a card with Add, or Remove once it's
 * in the shop. A skill added is in the shop and on at once (no AI), and Remove (after asking) takes it out again; an
 * agent added runs its tests first (mocked here: it calls the AI) and says why when they fail; one needing setup
 * can't be added. Opening one shows its example chat and what it uses.
 */
test('abilities switch on and off, an agent stays off when its tests fail, and one needing setup says so', async ({
  page,
}) => {
  // Removing the skill removes the tests it brought.
  const remove = async () => {
    const skills = (await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]
    for (const s of skills.filter((s) => s.name === 'Routine builder'))
      await page.request.delete(`/api/playbooks/${s.id}`)
  }
  await remove()
  await page.setViewportSize({ width: 1440, height: 900 })
  try {
    // The old Library link lands on the prebuilt agents.
    await page.goto('/agents?tab=library')
    await expect(page).toHaveURL(/view=browse/)
    const agents = page.getByRole('region', { name: 'Prebuilt agents' })
    await expect(agents.getByRole('button', { name: 'Returns', exact: true })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('prebuilt-agents.png') })

    // A skill: added, it's in the shop and on straight away, among your skills too.
    await page.goto('/agents?tab=skills&view=browse')
    const ready = page.getByRole('region', { name: 'Prebuilt skills' })
    await ready.getByRole('button', { name: 'Add Routine builder' }).click()
    await expect(page.getByText('Routine builder added to your skills')).toBeVisible()
    const routine = ready.getByRole('listitem').filter({ hasText: 'Routine builder' })
    await expect(routine).toContainText('Added')
    const added = ((await page.request.get('/api/abilities').then((r) => r.json())) as Ability[]).find(
      (a) => a.name === 'Routine builder',
    )
    expect(added).toMatchObject({ on: true, kind: 'skill' })
    await page
      .getByRole('navigation', { name: /^Your skills or prebuilt/ })
      .getByRole('link', { name: /^Your skills/ })
      .click()
    await expect(
      page.getByRole('region', { name: 'Your skills' }).getByRole('button', { name: 'Remove Routine builder' }),
    ).toBeVisible()

    // Remove asks first, then takes it out of the shop; it can be added again.
    await page.goto('/agents?tab=skills&view=browse')
    await ready.getByRole('button', { name: 'Remove Routine builder' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
    await expect(ready.getByRole('button', { name: 'Add Routine builder' })).toBeVisible()
    const skills = (await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]
    expect(skills.some((s) => s.name === 'Routine builder')).toBe(false)

    // One needing setup can't be added, and says what it needs.
    await expect(ready.getByRole('button', { name: 'Add Store finder' })).toBeDisabled()
    await expect(ready.getByRole('listitem').filter({ hasText: 'Store finder' })).toContainText(
      'Needs a page with your shops’ addresses',
    )
    await page.screenshot({ path: test.info().outputPath('prebuilt-skills.png') })

    // An agent: its tests run first; when they fail it says why (the run is mocked).
    await page.goto('/agents?view=browse')
    await page.route('**/api/abilities/library%3Areturns', (route) =>
      route.fulfill({ json: { on: false, ref: 'returns', error: 'Only 1 of 3 tests pass. Open it to fix them.' } }),
    )
    const returns = agents
      .getByRole('listitem')
      .filter({ has: page.getByRole('button', { name: 'Returns', exact: true }) })
    await returns.getByRole('button', { name: 'Add Returns' }).click()
    await expect(returns).toContainText('Only 1 of 3 tests pass. Open it to fix them.')
    await page.screenshot({ path: test.info().outputPath('ready-agents.png') })

    // Product finder links to its searches (Review › Results).
    await agents.getByRole('button', { name: 'Product finder', exact: true }).click()
    await page.getByRole('dialog', { name: 'Product finder' }).getByRole('link', { name: 'See its searches' }).click()
    await expect(page).toHaveURL(/review\?tab=results/)
    await expect(page.getByRole('link', { name: 'Results' })).toHaveAttribute('aria-current', 'page')
    await page.goto('/agents?view=browse')

    // Opening one: its example chat with what it did, and what it uses.
    await agents.getByRole('button', { name: 'Returns', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Returns' })
    await expect(sheet.getByRole('region', { name: 'What it uses' })).toContainText('Changes things')
    await expect(sheet.getByRole('region', { name: 'What it does' })).toBeVisible()
    // The sheet slides in; the picture waits for it to settle.
    await expect
      .poll(() => sheet.evaluate((d) => Math.round(d.getBoundingClientRect().right)))
      .toBe(page.viewportSize()?.width)
    await page.screenshot({ path: test.info().outputPath('ability-sheet.png') })
  } finally {
    await remove()
  }
})
