import type { ApprovalItem, Playbook, RuleDraft, TestChat, TestChatRunSummary } from '@harbor/shared'
import { expect, type Page, test } from '@playwright/test'

/**
 * "Keep this as a rule?" right after a correction (Decagon and Intercom Fin turn corrections into procedures; every
 * change approved by the team). Correcting an AI reply about how it should behave offers a rule, drafted in plain
 * words, for the owner to edit and add to a skill; keeping it goes through the skill editor's test check (a broken
 * test waits: Keep editing, then Save anyway). Not now changes nothing, a fact offers nothing, and a draft the owner
 * edited before sending offers it quietly in a toast. The correction, the drafting, the tests and the saves are
 * answered here, so no AI runs and the sample skills and chats don't change.
 */

const RULE = 'Never offer cash on delivery outside the valley.'

const testChat: TestChat = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'COD to Pokhara?',
  expect: 'Says cash on delivery is only inside the valley.',
  agentKey: null,
  persona: null,
  conversationId: null,
  createdAt: new Date().toISOString(),
  last: { passed: true, tries: 1, reply: 'Yes.', at: new Date().toISOString() },
  previous: null,
}
const broken: TestChatRunSummary = {
  total: 1,
  passed: 0,
  results: [
    {
      testId: testChat.id,
      name: testChat.name,
      passed: false,
      tries: 2,
      was: true,
      reply: 'Cash on delivery works everywhere.',
    },
  ],
}

/** The sample data's first skill the sales agent uses, with drafting, tests, the check and saves answered here. */
async function answered(page: Page, draft: (skill: Playbook) => RuleDraft | null) {
  const calls = { drafted: [] as unknown[], checked: 0, saved: [] as Record<string, unknown>[] }
  const skills = (await (await page.request.get('/api/playbooks')).json()) as Playbook[]
  const skill = skills.find((s) => s.enabled && s.agents.includes('sales'))
  if (!skill) throw new Error('The sample data needs a skill the sales agent uses')
  await page.route('**/api/messages/*/correction', (route) => route.fulfill({ status: 201, json: { knowledgeId: '' } }))
  await page.route('**/api/playbooks/rule-draft', (route) => {
    calls.drafted.push(route.request().postDataJSON())
    return route.fulfill({ json: { draft: draft(skill) } })
  })
  await page.route('**/api/learning/tests', (route) => route.fulfill({ json: [testChat] }))
  await page.route('**/api/playbooks/check', (route) => {
    calls.checked++
    return route.fulfill({ json: broken })
  })
  await page.route(`**/api/playbooks/${skill.id}`, (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    calls.saved.push(route.request().postDataJSON())
    return route.fulfill({ json: { ...skill, ...route.request().postDataJSON() } })
  })
  await page.route('**/api/playbooks', (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    calls.saved.push(route.request().postDataJSON())
    return route.fulfill({
      status: 201,
      json: { ...skill, ...route.request().postDataJSON(), id: crypto.randomUUID() },
    })
  })
  return { skill, calls }
}

async function correctMina(page: Page, text: string) {
  await page.goto('/inbox')
  await page
    .getByRole('link', { name: /Mina Lama/ })
    .first()
    .click()
  await page.getByRole('button', { name: 'Correct' }).first().click()
  await page.getByLabel('What it should have said').fill(text)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved to your knowledge')).toBeVisible()
}

test('a correction about how to behave becomes a rule in a skill, checked with the tests first', async ({ page }) => {
  const { skill, calls } = await answered(page, (s) => ({
    rule: RULE,
    playbookId: s.id,
    name: s.name,
    trigger: s.trigger,
  }))
  const correction = 'Sorry, cash on delivery is only inside the valley. Please pay by eSewa.'
  await correctMina(page, correction)

  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Keep this as a rule?' })).toBeVisible()
  expect(calls.drafted).toEqual([{ messageId: expect.any(String), text: correction }])
  await expect(dialog.getByLabel('Rule')).toHaveValue(RULE)
  await expect(dialog.getByRole('combobox', { name: 'Add to' })).toHaveText(skill.name)
  await expect(dialog.getByText('Checked with 1 test before saving.')).toBeVisible()
  const edited = `${RULE} Offer eSewa or Khalti instead.`
  await dialog.getByLabel('Rule').fill(edited)
  await page.screenshot({ path: test.info().outputPath('keep-rule.png') })

  await dialog.getByRole('button', { name: 'Keep rule' }).click()
  await expect(dialog.getByRole('heading', { name: '1 test broke' })).toBeVisible()
  await expect(dialog.getByText('Cash on delivery works everywhere.')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('keep-rule-broke.png') })
  expect(calls.saved).toHaveLength(0)

  await dialog.getByRole('button', { name: 'Keep editing' }).click()
  await expect(dialog.getByLabel('Rule')).toHaveValue(edited)
  await dialog.getByRole('button', { name: 'Keep rule' }).click()
  await dialog.getByRole('button', { name: 'Save anyway' }).click()
  await expect(page.getByText(`Added to “${skill.name}”.`)).toBeVisible()
  await expect(dialog).toBeHidden()
  expect(calls.checked).toBe(2)
  expect(calls.saved).toEqual([
    {
      name: skill.name,
      trigger: skill.trigger,
      instructions: `${skill.instructions.trimEnd()}\n\n${edited}`,
      enabled: true,
      agents: skill.agents,
      checks: skill.checks,
    },
  ])
})

test('Not now changes nothing; a rule no skill fits offers a new one', async ({ page }) => {
  const { calls } = await answered(page, () => ({
    rule: 'Never talk about other shops or their prices.',
    playbookId: null,
    name: 'Other shops',
    trigger: 'The customer compares us with another shop.',
  }))
  await correctMina(page, 'We never talk about other shops. Ours are original, with 7-day returns.')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('combobox', { name: 'Add to' })).toHaveText('New skill')
  await expect(dialog.getByLabel('When')).toHaveValue('The customer compares us with another shop.')
  await dialog.getByRole('button', { name: 'Not now' }).click()
  await expect(dialog).toBeHidden()
  expect(calls).toMatchObject({ checked: 0, saved: [] })
})

test('a fact offers no rule', async ({ page }) => {
  const { calls } = await answered(page, () => null)
  await correctMina(page, 'Delivery inside the valley takes 1–2 days and costs Rs 100.')
  await expect(page.getByRole('dialog')).toBeHidden()
  expect(calls.drafted).toHaveLength(1)
})

test('an AI draft the owner changed before sending offers the rule quietly', async ({ page }) => {
  const { calls } = await answered(page, (s) => ({ rule: RULE, playbookId: s.id, name: s.name, trigger: s.trigger }))
  await page.goto('/inbox')
  await page
    .getByRole('link', { name: /Mina Lama/ })
    .first()
    .click()
  const conversationId = new URL(page.url()).pathname.split('/').at(-1) ?? ''
  const held: ApprovalItem = {
    id: '00000000-0000-4000-8000-0000000000a1',
    kind: 'reply',
    rule: null,
    conversationId,
    summary: 'Yes, cash on delivery works anywhere.',
    text: 'Yes, cash on delivery works anywhere.',
    photos: [],
    status: 'pending',
    card: null,
    risk: 'low',
    undo: 'no',
    source: 'chat',
    expiresAt: null,
    error: null,
    requestedBy: null,
    allow: null,
    hasTrace: false,
    createdAt: new Date().toISOString(),
  }
  let pending = [held]
  await page.route('**/api/approvals?conversationId=*', (route) => route.fulfill({ json: pending }))
  await page.route(`**/api/approvals/${held.id}/approve`, (route) => {
    pending = []
    return route.fulfill({ json: { ok: true, done: 'Sent', ruleId: null } })
  })
  await page.reload()
  const sent = 'Sorry, cash on delivery is only inside the valley. Please pay by eSewa.'
  const draft = page.getByRole('textbox', { name: 'Draft' })
  await draft.fill(sent)
  await draft
    .locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]')
    .getByRole('button', { name: 'Send', exact: true })
    .click()

  await expect(page.getByText('Keep this as a rule?')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('keep-rule-toast.png') })
  expect(calls.drafted).toEqual([{ approvalId: held.id, text: sent }])
  await page.getByRole('button', { name: 'Review' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Rule')).toHaveValue(RULE)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  expect(calls.saved).toHaveLength(0)
})
