import type { Playbook } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * A teammate's change to a skill waits for an owner or admin (Manifest's governance). The change is sent through
 * the route a teammate's "Ask the owner" uses; the owner sees the words before and after on the skill's page,
 * approves one (the skill's next version) and sends another back. The skill's words are put back after.
 */
test('an owner approves or sends back a teammate’s change to a skill', async ({ page }) => {
  const skills = (await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]
  const skill = skills.find((s) => s.instructions.length > 20)
  test.skip(!skill, 'The sample data has no skill')
  if (!skill) return
  const before = { trigger: skill.trigger, instructions: skill.instructions }
  const wanted = `${skill.instructions}\nAlways say the exchange window is 7 days.`
  try {
    expect(
      (
        await page.request.post(`/api/playbooks/${skill.id}/changes`, { data: { ...before, instructions: wanted } })
      ).ok(),
    ).toBe(true)
    await page.goto(`/agents/skills/${skill.id}`)
    const waiting = page.getByRole('region', { name: 'Changes waiting for you' })
    await expect(waiting.getByText('Always say the exchange window is 7 days.')).toBeVisible()
    await expect(waiting.getByText(/Asked by/)).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('change-waiting.png') })
    await waiting.getByRole('button', { name: 'Approve' }).click()
    await expect(page.getByText('Approved. It’s the skill’s new version.')).toBeVisible()
    await expect(waiting).toHaveCount(0)
    const after = ((await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]).find(
      (s) => s.id === skill.id,
    )
    expect(after?.instructions).toBe(wanted)
    expect(after?.version).toBe(skill.version + 1)

    // Another one, sent back: nothing changes.
    await page.request.post(`/api/playbooks/${skill.id}/changes`, { data: { ...before, instructions: 'Nothing.' } })
    await page.reload()
    await page
      .getByRole('region', { name: 'Changes waiting for you' })
      .getByRole('button', { name: 'Send back' })
      .click()
    await expect(page.getByText('Sent back')).toBeVisible()
    const still = ((await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]).find(
      (s) => s.id === skill.id,
    )
    expect(still?.instructions).toBe(wanted)
  } finally {
    await page.request.put(`/api/playbooks/${skill.id}`, {
      data: { ...skill, ...before, endsOn: undefined, checks: skill.checks },
    })
  }
})
