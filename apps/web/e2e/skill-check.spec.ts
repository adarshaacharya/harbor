import type { Playbook, TestChat, TestChatRunSummary } from '@harbor/shared'
import { expect, type Page, test } from '@playwright/test'

/**
 * A skill edit is checked against the shop's tests before it goes live (Intercom Fin and Decagon check drafts before
 * publishing): nothing broke saves straight away; a broken test shows what the AI said and waits for the owner
 * (Keep editing saves nothing, Save anyway saves); Save without checking skips the run. The tests, the check and the
 * save are answered by the test, so no AI runs and the sample skills don't change.
 */

const testChat = (i: number, name: string): TestChat => ({
  id: `00000000-0000-4000-8000-00000000000${i}`,
  name,
  expect: 'Answers it.',
  agentKey: null,
  playbookId: null,
  persona: null,
  conversationId: null,
  createdAt: new Date().toISOString(),
  last: { passed: true, tries: 1, reply: 'Yes.', at: new Date().toISOString() },
  previous: null,
})
const pokhara = testChat(0, 'Do you deliver to Pokhara?')
const kurta = testChat(1, 'Is the red kurta in stock?')
const tests = [pokhara, kurta]

const run = (broke: boolean): TestChatRunSummary => ({
  total: 2,
  passed: broke ? 1 : 2,
  results: [
    {
      testId: pokhara.id,
      name: pokhara.name,
      passed: !broke,
      tries: broke ? 2 : 1,
      was: true,
      reply: broke ? 'We only deliver inside Kathmandu.' : 'Yes, NPR 250.',
    },
    { testId: kurta.id, name: kurta.name, passed: true, tries: 1, was: true, reply: 'Yes.' },
  ],
})

/** Opens a sample skill's page with the tests, the check and the save answered here. */
async function openSkill(page: Page, broke: boolean) {
  const calls = { checked: 0, saved: 0 }
  await page.route('**/api/learning/tests', (route) => route.fulfill({ json: tests }))
  await page.route('**/api/playbooks/check', (route) => {
    calls.checked++
    return route.fulfill({ json: run(broke) })
  })
  const skills = (await (await page.request.get('/api/playbooks')).json()) as Playbook[]
  const skill = skills.find((s) => s.enabled && s.agents.includes('sales'))
  if (!skill) throw new Error('The sample data needs a skill the sales agent uses')
  await page.route(`**/api/playbooks/${skill.id}`, (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    calls.saved++
    return route.fulfill({ json: { ...skill, ...route.request().postDataJSON() } })
  })
  await page.goto(`/agents/skills/${skill.id}`)
  // The skill's own page: the editor sits in the page, not a dialog.
  const dialog = page.locator('#content')
  await expect(dialog.getByRole('region', { name: 'How it’s doing' })).toBeVisible()
  const when = dialog.getByLabel('When')
  await when.fill(`${await when.inputValue()} Also for shawls.`)
  return { dialog, calls }
}

test('a skill edit that breaks a test waits for the owner; Keep editing saves nothing', async ({ page }) => {
  const { dialog, calls } = await openSkill(page, true)
  await expect(dialog.getByText('Runs 2 tests first', { exact: false })).toBeVisible()
  await dialog.getByRole('button', { name: 'Save without checking' }).scrollIntoViewIfNeeded()
  await dialog.screenshot({ path: test.info().outputPath('skill-check-form.png') })
  await dialog.getByRole('button', { name: /^Save as v\d+$/ }).click()

  await expect(dialog.getByRole('heading', { name: '1 test broke' })).toBeVisible()
  await expect(dialog.getByText('We only deliver inside Kathmandu.')).toBeVisible()
  await expect(dialog.getByText('Failed twice')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('skill-check-broke.png') })
  expect(calls).toEqual({ checked: 1, saved: 0 })

  await dialog.getByRole('button', { name: 'Keep editing' }).click()
  await expect(dialog.getByLabel('When')).toHaveValue(/Also for shawls\.$/)
  expect(calls.saved).toBe(0)

  await dialog.getByRole('button', { name: /^Save as v\d+$/ }).click()
  await dialog.getByRole('button', { name: 'Save anyway' }).click()
  await expect(page.getByText('Skill saved')).toBeVisible()
  expect(calls).toEqual({ checked: 2, saved: 1 })
})

test('a skill edit that breaks nothing saves straight away', async ({ page }) => {
  const { dialog, calls } = await openSkill(page, false)
  await dialog.getByRole('button', { name: /^Save as v\d+$/ }).click()
  await expect(page.getByText('Saved. 2 of 2 tests pass.')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('skill-check-passed.png') })
  expect(calls).toEqual({ checked: 1, saved: 1 })
})

test('Save without checking skips the tests', async ({ page }) => {
  const { dialog, calls } = await openSkill(page, true)
  await dialog.getByRole('button', { name: 'Save without checking' }).click()
  await expect(page.getByText('Skill saved')).toBeVisible()
  expect(calls).toEqual({ checked: 0, saved: 1 })
})
