import type { InspectorFixes, Learning, Playbook } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * Suggested fixes in Review › To fix (Manifest's suggested improvements): the weekly suggestions, hand-overs grouped by
 * the AI's reason and skills with flagged chats, ranked by how many chats each touched; where each came from is in its
 * detail. The list is mocked (the sample data may have none); "Teach" really adds a skill, removed after.
 */
test('Review ranks suggested fixes with their source, and a hand-over can be taught as a skill', async ({ page }) => {
  // The real endpoint answers (the page's calls below are mocked).
  const real = await page.request.get('/api/quality/fixes?days=30')
  expect(real.ok()).toBe(true)
  const dismissed: string[] = []
  const gap: Learning = {
    id: '00000000-0000-4000-8000-000000000001',
    kind: 'gap',
    status: 'proposed',
    title: 'Is the silk washable?',
    trigger: null,
    content: 'Is the silk washable?',
    reason: 'Asked in 5 chats; the AI didn’t know',
    conversationIds: [],
    count: 5,
    playbookId: null,
    knowledgeSourceId: null,
    outcome: null,
    outcomeNote: null,
    createdAt: new Date().toISOString(),
  }
  const fixes: InspectorFixes = {
    days: 7,
    handovers: [
      {
        key: 'handover:delivery charge outside the valley',
        reason: 'Delivery charge outside the valley',
        chats: 12,
        conversationIds: [],
      },
    ],
    wrong: [
      {
        key: 'wrong:x',
        skillId: '00000000-0000-4000-8000-000000000002',
        skill: 'Returns',
        chats: 2,
        conversationIds: [],
      },
    ],
  }
  await page.route('**/api/learning?status=proposed', (route) => route.fulfill({ json: [gap] }))
  await page.route('**/api/quality/fixes?**', (route) => route.fulfill({ json: fixes }))
  await page.route('**/api/quality/fixes/dismiss', (route) => {
    dismissed.push((route.request().postDataJSON() as { key: string }).key)
    return route.fulfill({ json: { ok: true } })
  })
  await page.goto('/review')
  const list = page.getByRole('list', { name: 'To fix' })
  const rows = list.getByRole('listitem')
  // Ranked by chats: 12 hand-overs, then 5 questions, then 2 flagged chats.
  await expect(rows.nth(0)).toContainText('Delivery charge outside the valley')
  await expect(rows.nth(1)).toContainText('Is the silk washable?')
  await expect(rows.nth(1).getByText('Question', { exact: true })).toBeVisible()
  await expect(rows.nth(2)).toContainText('Check “Returns”')
  await expect(rows.nth(2).getByRole('link', { name: 'Open skill' })).toBeVisible()
  // Where each came from is in its detail.
  await expect(page.getByRole('region', { name: 'Delivery charge outside the valley' })).toContainText(
    'From 12 hand-overs',
  )
  await page.screenshot({ path: test.info().outputPath('suggested-fixes.png') })

  await rows.nth(2).getByRole('button', { name: 'Dismiss' }).click()
  await expect.poll(() => dismissed).toEqual(['wrong:x'])

  // Teach: what to do in these chats becomes a skill, and the line goes.
  await rows.nth(0).getByRole('button', { name: 'Teach' }).click()
  const detail = page.getByRole('region', { name: 'Delivery charge outside the valley' })
  await expect(detail.getByLabel('What should the AI do?')).toBeFocused()
  await detail.getByLabel('What should the AI do?').fill('Outside the valley delivery is NPR 150, 3 to 5 days.')
  await detail.getByRole('button', { name: 'Save as a skill' }).click()
  await expect(page.getByText('Skill added')).toBeVisible()
  await expect.poll(() => dismissed).toContain('handover:delivery charge outside the valley')
  const skills = (await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]
  const made = skills.find((s) => s.name === 'Delivery charge outside the valley')
  expect(made?.instructions).toBe('Outside the valley delivery is NPR 150, 3 to 5 days.')
  if (made) await page.request.delete(`/api/playbooks/${made.id}`)
})
