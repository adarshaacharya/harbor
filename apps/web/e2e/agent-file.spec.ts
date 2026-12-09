import type { AgentFileRead, AgentSummary, Playbook, TestChat } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * Sharing a customer agent as a file (Mastra's agent folder, words only): Download gives a zip that reads back as the
 * same agent with its skills and tests, and Add from file shows its words, the tools it asks for, its skills and the
 * lines worth a look, then adds it as a draft with its skills attached to it alone. The AI's look for risky lines is
 * mocked; everything added is removed at the end.
 */
test('an agent downloads as a file and is added back as a draft with its skills and tests', async ({ page }) => {
  const agents = (await page.request.get('/api/agents').then((r) => r.json())) as AgentSummary[]
  const source = agents.find((a) => a.kind === 'customer' && !a.builtIn && a.steps.length > 0)
  test.skip(!source, 'The dev shop has no customer agent of its own')
  if (!source) return
  const skillsBefore = ((await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]).filter((p) =>
    p.agents.includes(source.id),
  )
  await page.route('**/api/agents/file/flags', (route) =>
    route.fulfill({ json: { flags: [{ quote: source.steps[0]?.slice(0, 30) ?? '', why: 'A line worth a look.' }] } }),
  )
  let added: string | undefined
  try {
    // Download from its page: a zip named after it.
    await page.goto(`/agents/${source.id}`)
    const download = page.waitForEvent('download')
    await page.getByRole('link', { name: 'Download' }).click()
    const file = await download
    expect(file.suggestedFilename()).toMatch(/\.zip$/)
    const zip = await page.request.get(`/api/agents/${source.id}/file`).then((r) => r.body())

    // It reads back as the same agent (no AI).
    const read = (await page.request
      .post('/api/agents/file/read', {
        multipart: { file: { name: file.suggestedFilename(), mimeType: 'application/zip', buffer: zip } },
      })
      .then((r) => r.json())) as AgentFileRead
    expect(read.agent.steps).toEqual(source.steps)
    expect(read.agent.neverRules).toEqual(source.neverRules)
    expect(read.agent.toolGroups).toEqual(source.toolGroups)
    expect(read.agent.skills.map((s) => s.name).sort()).toEqual(skillsBefore.map((s) => s.name).sort())
    expect(read.name).not.toBe(source.name)

    // Added from the Agents page: its words, tools and skills are shown first.
    await page.goto('/agents')
    await page.getByLabel('Agent file').setInputFiles({
      name: file.suggestedFilename(),
      mimeType: 'application/zip',
      buffer: zip,
    })
    const sheet = page.getByRole('dialog', { name: `Add “${read.name}”?` })
    await expect(sheet).toBeVisible()
    await expect(sheet.getByRole('region', { name: 'Tools it can use' })).toBeVisible()
    if (skillsBefore.length)
      await expect(sheet.getByRole('region', { name: 'Skills' })).toContainText(skillsBefore[0]?.name ?? '')
    await expect(sheet.getByRole('region', { name: 'Check before adding' })).toContainText('A line worth a look.')
    // The sheet slides in; the picture waits for it to settle.
    await expect
      .poll(() => sheet.evaluate((d) => Math.round(d.getBoundingClientRect().right)))
      .toBe(page.viewportSize()?.width)
    await page.screenshot({ path: test.info().outputPath('check-agent.png') })
    await sheet.getByRole('button', { name: 'Add agent' }).click()

    await expect(page).toHaveURL(/\/agents\/[a-z0-9-]+$/)
    added = page.url().split('/').pop()
    expect(added).not.toBe(source.id)
    await expect(page.getByText('A draft until its tests pass.')).toBeVisible()
    await expect(page.getByText(`Added from ${file.suggestedFilename()}.`)).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('added-agent.png') })

    // Its skills came along, attached to it alone.
    const skillsAfter = ((await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]).filter((p) =>
      p.agents.includes(added ?? ''),
    )
    expect(skillsAfter).toHaveLength(skillsBefore.length)
    expect(skillsAfter.every((s) => s.agents.length === 1 && s.importedFrom === file.suggestedFilename())).toBe(true)
  } finally {
    if (added) {
      const key = added
      const tests = (await page.request.get('/api/learning/tests').then((r) => r.json())) as TestChat[]
      for (const t of tests.filter((t) => t.agentKey === key)) await page.request.delete(`/api/learning/tests/${t.id}`)
      const skills = (await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]
      for (const s of skills.filter((s) => s.agents.includes(key))) await page.request.delete(`/api/playbooks/${s.id}`)
      await page.request.delete(`/api/agents/${key}`)
    }
  }
})
