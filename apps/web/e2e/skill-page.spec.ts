import type { Playbook } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * A skill has its own page (Manifest's skill card): its version and who saved it, how it's doing, its words with
 * optional lines (tone, when to hand over), and its versions. Saving new words makes the next version. The test check
 * before saving is mocked, so no AI is called; the skill is made through the API and removed at the end.
 */
test('a skill opens on its own page, and saving new words makes the next version', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const skills = (await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]
  for (const s of skills.filter((s) => s.name === 'Page check')) await page.request.delete(`/api/playbooks/${s.id}`)
  const made = (await page.request
    .post('/api/playbooks', {
      data: {
        name: 'Page check',
        trigger: 'A customer asks about the page check',
        instructions: 'Say the page check works.',
        enabled: true,
        agents: ['sales'],
      },
    })
    .then((r) => r.json())) as Playbook
  // The tests a save runs first: all pass.
  await page.route('**/api/playbooks/check', (route) =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify({ total: 2, passed: 2, results: [] }) }),
  )
  try {
    // From the Skills tab, the skill opens on its page.
    await page.goto('/agents?tab=skills')
    await page.getByRole('button', { name: 'Page check', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/agents/skills/${made.id}`))
    await expect(page.getByText('v1', { exact: true })).toBeVisible()
    await expect(page.getByRole('region', { name: 'How it’s doing' })).toContainText('Right answers')

    // New words and the optional lines: Save names the next version.
    // "Do" is a rich-text editor: select its words and type new ones.
    await page.getByRole('textbox').filter({ hasText: 'Say the page check works.' }).click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('Say the page check works, and thank them.')
    await page.getByPlaceholder('Sorry first, then the fix. Two short messages.').fill('Warm and short.')
    await page.getByRole('button', { name: 'Add a reason' }).click()
    await page.getByLabel('Hand-over reason 1', { exact: true }).fill('They ask for the owner by name.')
    await page.screenshot({ path: test.info().outputPath('skill-page.png'), fullPage: true })
    await page.getByRole('button', { name: 'Save as v2' }).click()
    await expect(page.getByText('v2', { exact: true })).toBeVisible()

    const saved = ((await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]).find(
      (s) => s.id === made.id,
    )
    expect(saved).toMatchObject({
      version: 2,
      tone: 'Warm and short.',
      handOver: ['They ask for the owner by name.'],
      instructions: 'Say the page check works, and thank them.',
    })

    // Versions lists both, the one in use first.
    await page.getByRole('button', { name: 'Versions' }).click()
    const versions = page.getByRole('dialog', { name: 'Versions' })
    await expect(versions.getByText('v2')).toBeVisible()
    await expect(versions.getByText('v1')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('skill-versions.png') })
  } finally {
    await page.request.delete(`/api/playbooks/${made.id}`)
  }
})
