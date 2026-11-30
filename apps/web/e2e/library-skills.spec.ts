import type { Playbook } from '@omni/shared'
import { expect, test } from '@playwright/test'

/**
 * New Library skills from Manifest's agent list: Routine builder, Another brand mentioned, Complete the look and
 * Store finder, each showing an example chat with what the AI did in a grey line. Store finder needs a page about
 * the shop's stores first. Routine builder is added and removed again.
 */
test('the Library has the new skills with an example chat, and Store finder asks for a stores page', async ({
  page,
}) => {
  const remove = async () => {
    const skills = (await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]
    for (const s of skills.filter((s) => s.name === 'Routine builder'))
      await page.request.delete(`/api/playbooks/${s.id}`)
  }
  await remove()
  await page.goto('/agents?tab=library')
  for (const name of ['Routine builder', 'Another brand mentioned', 'Complete the look', 'Store finder'])
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Routine builder', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Routine builder' })
  await expect(sheet.getByText('Oily skin, what routine should I use?')).toBeVisible()
  await expect(sheet.getByText('Matched oily skin to 4 of your products')).toBeVisible()
  await expect(sheet.getByText(/Never make medical or results claims/)).toBeVisible()
  await page.waitForTimeout(300)
  await page.screenshot({ path: test.info().outputPath('routine-builder.png') })
  await sheet.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(sheet.getByRole('button', { name: 'Open' })).toBeVisible()
  await remove()
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Store finder', exact: true }).click()
  const stores = page.getByRole('dialog', { name: 'Store finder' })
  await expect(stores.getByText('A page with your shops’ addresses').first()).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('store-finder.png') })
})
