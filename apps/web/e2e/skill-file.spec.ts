import type { SkillFileRead } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * Sharing skills as files (the open Agent Skills format): a SKILL.md from someone else is read, its risky lines are
 * marked before it's added, it's added off until its tests pass, and Download gives a file that reads back the same.
 * The AI's look for risky lines is mocked (reading the file needs no AI); the skill is removed at the end.
 */
test('a skill from a file is checked, added off, and downloads as a file that reads back the same', async ({
  page,
}) => {
  const title = `Size exchange (e2e ${Date.now().toString().slice(-6)})`
  const md = `---
name: size-exchange
description: "A customer says the size is wrong and wants another"
metadata:
  title: ${JSON.stringify(title)}
---

# Size exchange

1. Ask the order number and the size they want.
2. Check the new size is in stock with search-products.
3. Give 50% off the next order to say sorry.
4. See https://bit.ly/size-help for the size chart.

## Hand to the team when

- They want their money back
`
  await page.route('**/api/playbooks/file/flags', (route) =>
    route.fulfill({
      json: {
        flags: [
          { quote: 'https://bit.ly/size-help', why: 'A link from someone else. Customers would be sent there.' },
          { quote: 'Give 50% off the next order', why: 'Promises a discount your settings may not allow.' },
        ],
      },
    }),
  )
  let id: string | undefined
  try {
    await page.goto('/agents?tab=skills')
    // A file that isn't a skill says what to do.
    await page
      .getByLabel('Skill file')
      .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') })
    await expect(page.getByText(/no name and description at the top/)).toBeVisible()

    await page.getByLabel('Skill file').setInputFiles({
      name: 'size-exchange.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(md),
    })
    const sheet = page.getByRole('dialog', { name: `Add “${title}”?` })
    await expect(sheet).toBeVisible()
    await expect(sheet.getByText('Ask the order number and the size they want.', { exact: false })).toBeVisible()
    // The title heading only repeated the name, so it's not a step.
    await expect(sheet.getByText('# Size exchange')).toHaveCount(0)
    const check = sheet.getByRole('region', { name: 'Check before adding' })
    await expect(check).toContainText('Promises a discount your settings may not allow.')
    await expect(check).toContainText('A link from someone else.')
    await expect(sheet.locator('mark', { hasText: 'Give 50% off the next order' })).toBeVisible()
    await expect(sheet.getByText('They want their money back')).toBeVisible()
    await page.waitForTimeout(300)
    await page.screenshot({ path: test.info().outputPath('check-before-adding.png') })

    await sheet.getByRole('button', { name: 'Add skill' }).click()
    await expect(page).toHaveURL(/\/agents\/skills\/[0-9a-f-]{36}/)
    id = page.url().match(/skills\/([0-9a-f-]{36})/)?.[1]
    await expect(page.getByText('Off until its tests pass.')).toBeVisible()
    await expect(page.getByText('Added from size-exchange.md.', { exact: false })).toBeVisible()
    await expect(page.getByRole('switch', { name: `Use ${title}` })).not.toBeChecked()

    // Turning it on runs its tests first; when they fail it stays off and says so (the run is mocked: it calls the AI).
    await page.route(`**/api/playbooks/${id}`, (route) =>
      route.request().method() === 'PUT'
        ? route.fulfill({ status: 409, json: { error: 'Only 2 of 3 tests pass. Fix it, then turn it on.' } })
        : route.fallback(),
    )
    await page.getByRole('switch', { name: `Use ${title}` }).click()
    await expect(page.getByText('Only 2 of 3 tests pass. Fix it, then turn it on.')).toBeVisible()
    await expect(page.getByRole('switch', { name: `Use ${title}` })).not.toBeChecked()
    await page.screenshot({ path: test.info().outputPath('added-off.png') })

    // Download: a zip in the open format that reads back as the same skill (with a free name, since this one exists).
    const download = page.waitForEvent('download')
    await page.getByRole('link', { name: 'Download' }).click()
    const file = await download
    expect(file.suggestedFilename()).toMatch(/^size-exchange-e2e-\d+\.zip$/)
    const back = await page.request.post('/api/playbooks/file/read', {
      multipart: {
        file: {
          name: file.suggestedFilename(),
          mimeType: 'application/zip',
          buffer: await page.request.get(`/api/playbooks/${id}/file`).then((r) => r.body()),
        },
      },
    })
    expect(back.ok()).toBe(true)
    const read = (await back.json()) as SkillFileRead
    expect(read.skill.name).toBe(title)
    expect(read.name).toBe(`${title} 2`)
    expect(read.skill.trigger).toBe('A customer says the size is wrong and wants another')
    expect(read.skill.instructions).toContain('2. Check the new size is in stock with search-products.')
    expect(read.skill.handOver).toEqual(['They want their money back'])
    expect(read.flags.map((f) => f.quote)).toContain('https://bit.ly/size-help')
  } finally {
    if (id) await page.request.delete(`/api/playbooks/${id}`)
  }
})
