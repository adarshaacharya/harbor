import type { AgentSummary, Playbook } from '@harbor/shared'
import { expect, type Page, test } from '@playwright/test'

/**
 * Everything new on the Agents page is made in one kind of dialog: a header and buttons that stay put while the body
 * scrolls. A skill picks the agents that use it from a list; a new agent is a dialog, not a page; a new artifact says
 * what one is; and a skill from a file is reviewed (and can be changed) before it's added. No AI is called: the risky
 * line check is answered by the test and nothing runs the skill's tests. Everything made here is removed.
 */
const stamp = Date.now().toString().slice(-6)

const openNew = async (page: Page, item: string) => {
  await page.getByRole('button', { name: 'New' }).click()
  await page.getByRole('menuitem', { name: item, exact: true }).click()
  return page.getByRole('dialog')
}

const inView = async (page: Page, name: string) => {
  const box = await page.getByRole('dialog').getByRole('button', { name, exact: true }).boundingBox()
  return !!box && box.y >= 0 && box.y + box.height <= (page.viewportSize()?.height ?? 0)
}

test('a new skill scrolls inside its dialog and picks its agents from a list', async ({ page }) => {
  const name = `Dialog skill (e2e ${stamp})`
  // Saving checks with the shop's tests, which calls the AI; this run skips them.
  await page.route('**/api/playbooks/check*', (route) => route.abort())
  const agents = (await page.request.get('/api/agents').then((r) => r.json())) as AgentSummary[]
  const other = agents.find((a) => a.id !== 'sales')
  if (!other) throw new Error('The sample data needs a second agent')
  try {
    await page.goto('/agents')
    const dialog = await openNew(page, 'Skill')
    await expect(dialog.getByRole('heading', { name: 'New skill' })).toBeVisible()
    await dialog.getByLabel('Name').fill(name)
    await dialog.getByLabel('When').fill('The customer asks to gift wrap an order.')
    await dialog.locator('#instructions').fill('Say yes, add the label gift wrap, and leave a note.')
    // Every optional part open: the body grows past the screen, the buttons stay in view.
    for (const part of ['Check first', 'Knowledge', 'Hand over', 'Tone'])
      await dialog.getByRole('button', { name: part, exact: true }).click()
    const body = dialog.locator('[data-slot=form-dialog-body]')
    expect(await body.evaluate((b) => b.scrollHeight > b.clientHeight)).toBe(true)
    expect(await inView(page, 'Add skill')).toBe(true)
    await page.waitForTimeout(250)
    await page.screenshot({ path: test.info().outputPath('skill-dialog-top.png') })

    // Used by: a list with ticks; the trigger shows the first and how many more.
    const usedBy = dialog.getByRole('combobox', { name: 'Used by' })
    await usedBy.scrollIntoViewIfNeeded()
    await expect(usedBy).toContainText('Shop assistant')
    await usedBy.click()
    await page.getByPlaceholder('Search agents').fill(other.name.slice(0, 4))
    await page.getByRole('option', { name: other.name }).click()
    await expect(page.getByRole('option', { name: other.name })).toHaveAttribute('data-checked', 'true')
    await page.keyboard.press('Escape')
    await expect(usedBy).toContainText('+1')
    expect(await inView(page, 'Add skill')).toBe(true)
    await page.waitForTimeout(250)
    await page.screenshot({ path: test.info().outputPath('skill-dialog-scrolled.png') })

    // Optional parts left empty go away again before saving.
    for (const part of ['Before it acts', 'Knowledge it reads', 'Hand over when', 'Tone'])
      await dialog.getByRole('button', { name: `Remove ${part}` }).click()
    const save = dialog.getByRole('button', { name: 'Save without checking' })
    await ((await save.isVisible()) ? save : dialog.getByRole('button', { name: 'Add skill' })).click()
    await expect(dialog).toBeHidden()
    const made = ((await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]).find(
      (p) => p.name === name,
    )
    expect(made?.agents.sort()).toEqual(['sales', other.id].sort())
  } finally {
    const skills = (await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]
    for (const s of skills.filter((s) => s.name === name)) await page.request.delete(`/api/playbooks/${s.id}`)
  }
})

test('a new agent is made in a dialog and lands on its page', async ({ page }) => {
  const name = `Wrapper ${stamp}`
  let key: string | undefined
  try {
    // Old links to the New agent page open the dialog.
    await page.goto('/agents/new')
    await expect(page).toHaveURL(/\/agents\?new=agent/)
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: 'New agent' })).toBeVisible()
    await expect(dialog.getByRole('link', { name: 'Bring your rules' })).toBeVisible()
    // A template fills the form; picking it again clears the pick, not the words.
    await dialog.getByRole('radio', { name: /^Returns/ }).click()
    await expect(dialog.getByRole('radio', { name: /^Returns/ })).toHaveAttribute('aria-checked', 'true')
    await expect(dialog.getByLabel('Name')).toHaveValue('Returns')
    await expect(dialog.locator('#how')).toContainText('Ask for a photo')
    await page.waitForTimeout(250)
    await page.screenshot({ path: test.info().outputPath('agent-dialog.png') })

    await dialog.getByRole('radio', { name: /Works for you/ }).click()
    await expect(dialog.getByRole('radio', { name: /Works for you/ })).toHaveAttribute('aria-checked', 'true')
    // Customer-only parts go away for an agent that works for you.
    await expect(dialog.getByLabel('When it steps in')).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Never', exact: true })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Icon' }).click()
    await page.getByRole('option', { name: 'gift', exact: true }).click()
    await dialog.getByLabel('Name').fill(name)
    await dialog.getByLabel('What it does').fill('Checks gift orders are wrapped before they ship')
    // How it works is Markdown: each line becomes a step.
    const how = dialog.locator('#how')
    await how.fill('Look for orders labelled gift wrap.')
    await how.press('End')
    await how.press('Enter')
    await how.pressSequentially('Tell me which ones are missing a note.')
    await page.waitForTimeout(250)
    await page.screenshot({ path: test.info().outputPath('agent-dialog-filled.png') })
    await dialog.getByRole('button', { name: 'Create agent' }).click()

    await expect(page).toHaveURL(/\/agents\/wrapper-\d+$/)
    key = page.url().split('/').pop()
    const made = ((await page.request.get('/api/agents').then((r) => r.json())) as AgentSummary[]).find(
      (a) => a.id === key,
    )
    expect(made).toMatchObject({
      name,
      icon: 'gift',
      kind: 'owner',
      steps: ['Look for orders labelled gift wrap.', 'Tell me which ones are missing a note.'],
    })
  } finally {
    const agents = (await page.request.get('/api/agents').then((r) => r.json())) as AgentSummary[]
    for (const a of agents.filter((a) => a.name === name)) await page.request.delete(`/api/agents/${a.id}`)
  }
})

test('a new artifact opens in the same dialog and says what one is', async ({ page }) => {
  await page.goto('/agents')
  const dialog = await openNew(page, 'Artifact')
  await expect(dialog.getByRole('heading', { name: 'New artifact' })).toBeVisible()
  await expect(
    dialog.getByText('Steps a customer taps through in a chat, like a return form or a booking.'),
  ).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Draft artifact' })).toBeDisabled()
  await dialog.locator('#artifact-words').fill('Let customers book a fitting: the day and their size.')
  await expect(dialog.getByRole('button', { name: 'Draft artifact' })).toBeEnabled()
  await page.waitForTimeout(250)
  await page.screenshot({ path: test.info().outputPath('artifact-dialog.png') })
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  await expect(page).not.toHaveURL(/new=/)
})

test('a skill from a file is reviewed, and can be changed, before it is added', async ({ page }) => {
  const title = `Gift note (e2e ${stamp})`
  const renamed = `Gift card note (e2e ${stamp})`
  const md = `---
name: gift-note
description: "The customer wants a note in a gift"
metadata:
  title: ${JSON.stringify(title)}
---

1. Ask what the note should say.
2. Add it to the order as a note.
`
  // The AI's look for risky lines, answered here.
  await page.route('**/api/playbooks/file/flags', (route) => route.fulfill({ json: { flags: [] } }))
  const named = async (n: string) =>
    ((await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]).filter((p) => p.name === n)
  const file = { name: 'gift-note.md', mimeType: 'text/markdown', buffer: Buffer.from(md) }
  try {
    await page.goto('/agents?tab=skills')
    let dialog = await openNew(page, 'Skill from a file')
    await expect(dialog.getByText('Drop a file here, or click to choose')).toBeVisible()
    await page.waitForTimeout(250)
    await page.screenshot({ path: test.info().outputPath('file-drop.png') })
    await dialog.getByLabel('Skill file').setInputFiles(file)
    // Picking a file only reads it: the review shows, nothing is added yet.
    await expect(dialog.getByRole('heading', { name: `Add “${title}”?` })).toBeVisible()
    await expect(dialog.getByLabel('Name')).toHaveValue(title)
    await expect(dialog.locator('[id="skills[0].instructions"]')).toContainText('Ask what the note should say.')
    await page.waitForTimeout(250)
    await page.screenshot({ path: test.info().outputPath('file-review.png') })
    expect(await named(title)).toHaveLength(0)
    // Cancel adds nothing.
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
    expect(await named(title)).toHaveLength(0)

    // Choose another goes back to the drop box; then the reviewed words are what's added.
    dialog = await openNew(page, 'Skill from a file')
    await dialog.getByLabel('Skill file').setInputFiles(file)
    await dialog.getByRole('button', { name: 'Choose another' }).click()
    await expect(dialog.getByText('Drop a file here, or click to choose')).toBeVisible()
    await dialog.getByLabel('Skill file').setInputFiles(file)
    await dialog.getByLabel('Name').fill(renamed)
    await dialog.getByRole('button', { name: 'Add skill' }).click()
    await expect(page).toHaveURL(/\/agents\/skills\/[0-9a-f-]{36}/)
    expect(await named(renamed)).toHaveLength(1)
  } finally {
    for (const n of [title, renamed])
      for (const s of await named(n)) await page.request.delete(`/api/playbooks/${s.id}`)
  }
})

test('the skill dialog fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/agents?new=skill')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'New skill' })).toBeVisible()
  for (const part of ['Knowledge', 'Hand over', 'Tone'])
    await dialog.getByRole('button', { name: part, exact: true }).click()
  expect(await inView(page, 'Add skill')).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.waitForTimeout(250)
  await page.screenshot({ path: test.info().outputPath('skill-dialog-phone.png') })
  await page.goto('/agents?new=agent')
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'New agent' })).toBeVisible()
  expect(await inView(page, 'Create agent')).toBe(true)
  await page.waitForTimeout(250)
  await page.screenshot({ path: test.info().outputPath('agent-dialog-phone.png') })
})
