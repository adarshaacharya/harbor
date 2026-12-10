import { crc32 } from 'node:zlib'
import type { Playbook } from '@harbor/shared'
import { expect, type Locator, type Page, test } from '@playwright/test'

/**
 * Adding skills from a file: the file is dropped on the dialog's drop box (a real drag and drop), nothing is added on
 * drop, the owner ticks which of the file's skills to add and changes their words, and Cancel adds nothing. No AI is
 * called: the look for risky lines is answered here. Everything made is removed; screenshots at 1440×900 and phone
 * width are the artifact.
 */
const stamp = Date.now().toString().slice(-6)
const gift = `Gift note (e2e ${stamp})`
const giftRenamed = `Gift card note (e2e ${stamp})`
const swap = `Size swap (e2e ${stamp})`

const skillMd = (slug: string, title: string, description: string | null, steps: string) => `---
name: ${slug}
${description === null ? '' : `description: ${JSON.stringify(description)}\n`}metadata:
  title: ${JSON.stringify(title)}
---

${steps}
`

/** A .zip with its files stored as they are: all a test file needs. */
function zip(files: Record<string, string>) {
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text)
    const path = Buffer.from(name)
    const crc = crc32(data)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0)
    head.writeUInt16LE(20, 4)
    head.writeUInt16LE(0x0800, 6)
    head.writeUInt16LE(0x21, 12)
    head.writeUInt32LE(crc, 14)
    head.writeUInt32LE(data.length, 18)
    head.writeUInt32LE(data.length, 22)
    head.writeUInt16LE(path.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(20, 4)
    entry.writeUInt16LE(20, 6)
    entry.writeUInt16LE(0x0800, 8)
    entry.writeUInt16LE(0x21, 14)
    entry.writeUInt32LE(crc, 16)
    entry.writeUInt32LE(data.length, 20)
    entry.writeUInt32LE(data.length, 24)
    entry.writeUInt16LE(path.length, 28)
    entry.writeUInt32LE(offset, 42)
    local.push(head, path, data)
    central.push(entry, path)
    offset += head.length + path.length + data.length
  }
  const dir = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(central.length / 2, 8)
  end.writeUInt16LE(central.length / 2, 10)
  end.writeUInt32LE(dir.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, dir, end])
}

const skillsZip = {
  name: 'shop-skills.zip',
  mimeType: 'application/zip',
  buffer: zip({
    'shop-skills/gift-note/SKILL.md': skillMd(
      'gift-note',
      gift,
      'The customer wants a note in a gift',
      '1. Ask what the note should say.\n2. Add it to the order as a note.',
    ),
    'shop-skills/size-swap/SKILL.md': skillMd(
      'size-swap',
      swap,
      'The customer wants another size',
      '1. Ask the order number and the size they want.\n2. Check the new size is in stock.',
    ),
    'shop-skills/broken/SKILL.md': skillMd('broken', 'Broken', null, '1. Nothing to read.'),
  }),
}

/** Drops a file on `target` as a browser would: drag enter, drag over, drop. */
async function dropFile(page: Page, target: Locator, file: { name: string; mimeType: string; buffer: Buffer }) {
  const transfer = await page.evaluateHandle(
    ({ name, mimeType, data }) => {
      const dt = new DataTransfer()
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
      dt.items.add(new File([bytes], name, { type: mimeType }))
      return dt
    },
    { name: file.name, mimeType: file.mimeType, data: file.buffer.toString('base64') },
  )
  await target.dispatchEvent('dragenter', { dataTransfer: transfer })
  await target.dispatchEvent('dragover', { dataTransfer: transfer })
  await target.dispatchEvent('drop', { dataTransfer: transfer })
}

const openSkillFile = async (page: Page) => {
  await page.getByRole('button', { name: 'New' }).click()
  await page.getByRole('menuitem', { name: 'Skill from a file' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Skill from a file' })).toBeVisible()
  // The drop box: the element around the file input.
  return { dialog, box: dialog.getByLabel('Skill file').locator('..') }
}

/** Replaces everything in a Markdown box with `text`, as an owner would: select all, type. */
async function rewrite(page: Page, editor: Locator, text: string) {
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(text)
  await expect(editor).toHaveText(text)
}

const named = async (page: Page, ...names: string[]) =>
  ((await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]).filter((p) => names.includes(p.name))

const inView = async (page: Page, button: Locator) => {
  const box = await button.boundingBox()
  return !!box && box.y >= 0 && box.y + box.height <= (page.viewportSize()?.height ?? 0)
}

test.beforeEach(async ({ page }) => {
  // The AI's look for risky lines, answered here: the size swap has one.
  await page.route('**/api/playbooks/file/flags', async (route) => {
    const body = route.request().postDataJSON() as { name: string }
    await route.fulfill({
      json: {
        flags:
          body.name === swap ? [{ quote: 'Check the new size', why: 'Says it checks stock; make sure it can.' }] : [],
      },
    })
  })
})

test('skills dropped from a file are ticked, changed and added; Cancel adds nothing', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  try {
    await page.goto('/agents?tab=skills')
    let { dialog, box } = await openSkillFile(page)
    await expect(dialog.getByText('A SKILL.md, or a .zip with one or more skills. Up to 1 MB.')).toBeVisible()
    await page.waitForTimeout(250)
    await page.screenshot({ path: test.info().outputPath('1-drop-box.png') })

    // A wrong kind of file is turned away in plain words.
    await dropFile(page, box, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') })
    await expect(dialog.getByRole('alert')).toHaveText('That’s not a .zip file')

    // Dropping the file only reads it: the review lists its skills, all ticked; nothing is added yet.
    await dropFile(page, box, skillsZip)
    await expect(dialog.getByRole('heading', { name: 'Add skills from this file?' })).toBeVisible()
    const list = dialog.getByRole('list', { name: 'Skills in the file' })
    await expect(list.getByRole('listitem')).toHaveCount(2)
    await expect(dialog.getByText(/Left out: the skill “broken”/)).toBeVisible()
    await expect(list.getByText('1 to check')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Add 2 skills' })).toBeVisible()
    expect(await named(page, gift, swap)).toHaveLength(0)

    // Untick one, open the other and change its words.
    await dialog.getByRole('checkbox', { name: `Add ${swap}` }).click()
    await expect(dialog.getByRole('button', { name: 'Add 1 skill' })).toBeVisible()
    await list.getByRole('button', { name: new RegExp(gift.replace(/[()]/g, '\\$&')) }).click()
    await dialog.getByLabel('Name').fill(giftRenamed)
    await rewrite(
      page,
      dialog.locator('[id="skills[0].instructions"]'),
      'Ask what the note should say, and who it is from.',
    )
    await expect(list.getByRole('listitem').first()).toContainText(giftRenamed)
    await page.waitForTimeout(250)
    await page.screenshot({ path: test.info().outputPath('2-review-edited.png') })

    // Cancel adds nothing.
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
    expect(await named(page, gift, giftRenamed, swap)).toHaveLength(0)

    // Again, and this time Add: only the ticked skill, with the changed words.
    ;({ dialog, box } = await openSkillFile(page))
    await dropFile(page, box, skillsZip)
    await dialog.getByRole('checkbox', { name: `Add ${swap}` }).click()
    await list.getByRole('button', { name: new RegExp(gift.replace(/[()]/g, '\\$&')) }).click()
    await dialog.getByLabel('Name').fill(giftRenamed)
    await rewrite(
      page,
      dialog.locator('[id="skills[0].instructions"]'),
      'Ask what the note should say, and who it is from.',
    )
    await dialog.getByRole('button', { name: 'Add 1 skill' }).click()
    await expect(page).toHaveURL(/\/agents\/skills\/[0-9a-f-]{36}/)
    await expect(page.getByText('Off until its tests pass.')).toBeVisible()
    const [made] = await named(page, giftRenamed)
    expect(made?.instructions).toBe('1. Ask what the note should say, and who it is from.')
    expect(made?.enabled).toBe(false)
    expect(await named(page, gift, swap)).toHaveLength(0)
    await page.screenshot({ path: test.info().outputPath('3-added.png') })

    // Both at once land on the skills list.
    await page.goto('/agents?tab=skills')
    ;({ dialog, box } = await openSkillFile(page))
    await dropFile(page, box, skillsZip)
    await dialog.getByRole('button', { name: 'Add 2 skills' }).click()
    await expect(page).toHaveURL(/\/agents\?tab=skills/)
    expect(await named(page, gift, swap)).toHaveLength(2)
  } finally {
    for (const s of await named(page, gift, giftRenamed, swap)) await page.request.delete(`/api/playbooks/${s.id}`)
  }
})

test('the file dialog fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/agents?tab=skills')
  const { dialog, box } = await openSkillFile(page)
  await page.waitForTimeout(250)
  await page.screenshot({ path: test.info().outputPath('phone-1-drop-box.png') })
  await dropFile(page, box, skillsZip)
  const list = dialog.getByRole('list', { name: 'Skills in the file' })
  await list.getByRole('button', { name: new RegExp(swap.replace(/[()]/g, '\\$&')) }).click()
  await expect(dialog.getByRole('region', { name: 'Check before adding' })).toContainText('Check the new size')
  expect(await inView(page, dialog.getByRole('button', { name: 'Add 2 skills' }))).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.waitForTimeout(250)
  await page.screenshot({ path: test.info().outputPath('phone-2-review.png') })
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  expect(await named(page, gift, swap)).toHaveLength(0)
})
