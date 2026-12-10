import type { KnowledgeSource, Playbook } from '@harbor/shared'
import { expect, type Page, test } from '@playwright/test'
import { format, parseISO } from 'date-fns'

/**
 * End dates on knowledge and skills (Intercom Fin's scheduled content): an entry or skill past its "until" day shows
 * as Ended, not deleted, and the AI stops reading it, which the server enforces (the public help page, read the same
 * way, drops it). Extending the day in the editor brings it back; clearing it makes it always apply. Days are the
 * shop's own (its timezone). Made-up entries, removed afterwards; nothing here asks the AI, and the skill tests are
 * answered here so no check runs.
 */

/** The shop's day `offset` days from now, as YYYY-MM-DD in its timezone. */
async function shopDay(page: Page, offset: number) {
  const { timezone } = (await page.request.get('/api/workspace').then((r) => r.json())) as { timezone: string }
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date(Date.now() + offset * 86_400_000))
}
const shown = (day: string) => format(parseISO(day), 'd MMM')
const run = Date.now().toString().slice(-6)

test('an ended entry shows as Ended, leaves the help page, and comes back when extended', async ({ page }) => {
  const [yesterday, tomorrow] = [await shopDay(page, -1), await shopDay(page, 1)]
  const { slug } = (await page.request.get('/api/workspace').then((r) => r.json())) as { slug: string }
  const title = `Dashain sale ${run}`
  const made = (await page.request
    .post('/api/knowledge', { data: { title, content: 'Dashain sale: 20% off everything.', endsOn: yesterday } })
    .then((r) => r.json())) as KnowledgeSource
  const others = ((await page.request.get('/api/knowledge').then((r) => r.json())) as KnowledgeSource[]).filter(
    (s) => s.public && s.id !== made.id,
  )
  for (const s of others) await page.request.patch(`/api/knowledge/${s.id}`, { data: { public: false } })
  const get = async () =>
    ((await page.request.get('/api/knowledge').then((r) => r.json())) as KnowledgeSource[]).find(
      (s) => s.id === made.id,
    )
  try {
    expect(made).toMatchObject({ endsOn: yesterday, ended: true })
    // Shown on the help page, but ended: the server leaves it out like the AI's reads.
    await page.request.patch(`/api/knowledge/${made.id}`, { data: { public: true } })
    expect((await page.request.get(`/s/${slug}/help`)).status()).toBe(404)

    await page.goto('/agents?tab=knowledge')
    const row = page.getByRole('listitem').filter({ has: page.getByRole('switch', { name: `Use ${title}` }) })
    await expect(row.getByText('Ended', { exact: true })).toBeVisible()
    await expect(row.getByText(`ended ${shown(yesterday)}`)).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('knowledge-ended.png') })

    // Extend: a later day in the editor.
    await row.getByRole('button', { name: new RegExp(`^${title}`) }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByLabel('Until')).toHaveValue(yesterday)
    await dialog.getByLabel('Until').fill(tomorrow)
    await page.screenshot({ path: test.info().outputPath('knowledge-until.png') })
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toBeHidden()
    await expect(row.getByText('Ended', { exact: true })).toBeHidden()
    await expect(row.getByText(`until ${shown(tomorrow)}`)).toBeVisible()
    expect(await get()).toMatchObject({ endsOn: tomorrow, ended: false })
    await expect(page.request.get(`/s/${slug}/help`).then((r) => r.text())).resolves.toContain(title)

    // Cleared: always applies.
    await row.getByRole('button', { name: new RegExp(`^${title}`) }).click()
    await dialog.getByLabel('Until').fill('')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toBeHidden()
    expect(await get()).toMatchObject({ endsOn: null, ended: false })

    // Removed, from the same menu as before.
    await row.getByRole('button', { name: `Actions for ${title}` }).click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
    await expect(row).toBeHidden()
    expect(await get()).toBeUndefined()
  } finally {
    await page.request.delete(`/api/knowledge/${made.id}`)
    for (const s of others) await page.request.patch(`/api/knowledge/${s.id}`, { data: { public: true } })
  }
})

test('an ended skill shows as Ended and comes back when extended; turning it off and on keeps its day', async ({
  page,
}) => {
  const [yesterday, tomorrow] = [await shopDay(page, -1), await shopDay(page, 1)]
  // No skill tests: saving never runs a check.
  await page.route('**/api/learning/tests', (route) => route.fulfill({ json: [] }))
  const name = `Tihar delivery ${run}`
  const made = (await page.request
    .post('/api/playbooks', {
      data: {
        name,
        trigger: 'The customer asks about delivery during Tihar.',
        instructions: 'Say delivery is free inside the valley during Tihar.',
        enabled: true,
        agents: ['sales'],
        endsOn: yesterday,
      },
    })
    .then((r) => r.json())) as Playbook
  const get = async () =>
    ((await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]).find((p) => p.id === made.id)
  try {
    expect(made).toMatchObject({ endsOn: yesterday, ended: true })
    await page.goto('/agents?tab=skills')
    const row = page
      .getByRole('region', { name: 'Your skills' })
      .getByRole('listitem')
      .filter({ has: page.getByRole('button', { name, exact: true }) })
    await expect(row.getByText('Ended', { exact: true })).toBeVisible()
    await expect(row.getByText(`ended ${shown(yesterday)}`)).toBeVisible()
    await row.scrollIntoViewIfNeeded()
    await page.screenshot({ path: test.info().outputPath('skill-ended.png') })

    // The skill opens on its own page; a new last day is saved there.
    await row.getByRole('button', { name, exact: true }).click()
    await expect(page.getByLabel('Until')).toHaveValue(yesterday)
    await page.getByLabel('Until').fill(tomorrow)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('Skill saved')).toBeVisible()
    await page.goto('/agents?tab=skills')
    await expect(row.getByText('Ended', { exact: true })).toBeHidden()
    await expect(row.getByText(`until ${shown(tomorrow)}`)).toBeVisible()
    expect(await get()).toMatchObject({ endsOn: tomorrow, ended: false })

    // Off and on again, on its page.
    await page.goto(`/agents/skills/${made.id}`)
    await page.getByRole('switch', { name: `Use ${name}` }).click()
    await expect.poll(async () => (await get())?.enabled).toBe(false)
    await page.getByRole('switch', { name: `Use ${name}` }).click()
    await expect.poll(async () => (await get())?.enabled).toBe(true)
    expect(await get()).toMatchObject({ endsOn: tomorrow })
  } finally {
    await page.request.delete(`/api/playbooks/${made.id}`)
  }
})
