import type { AgentSummary, Playbook, ShopSummary, TestChat } from '@harbor/shared'
import { expect, type Page, test } from '@playwright/test'

/**
 * "Copy to…" for owners with several shops: a skill and a customer agent go to another shop without a file, a skill
 * off and an agent a draft there until its tests pass, marked with the shop they came from. The second shop is made
 * once (keeping this session in the first shop) and reused; the copies are removed at the end. No AI.
 */
const SECOND = 'E2E second shop'

async function secondShop(page: Page) {
  const { shops, current } = (await page.request.get('/api/shops').then((r) => r.json())) as {
    shops: ShopSummary[]
    current: string
  }
  const found = shops.find((s) => s.name === SECOND)
  if (found) return { id: found.id, first: shops.find((s) => s.id === current) as ShopSummary }
  // Better Auth checks where a change comes from.
  const headers = { origin: process.env.E2E_BASE_URL ?? 'http://localhost:5173' }
  const made = await page.request.post('/api/auth/organization/create', {
    data: { name: SECOND, slug: `e2e-second-${Date.now()}`, keepCurrentActiveOrganization: true },
    headers,
  })
  expect(made.ok()).toBe(true)
  // A new shop becomes the session's shop; every other test works in the first one, so it goes straight back.
  await page.request.post('/api/auth/organization/set-active', { data: { organizationId: current }, headers })
  return { id: ((await made.json()) as { id: string }).id, first: shops.find((s) => s.id === current) as ShopSummary }
}

test('a skill and an agent are copied to another shop, off or a draft there', async ({ page }) => {
  const { id: second, first } = await secondShop(page)
  const there = { headers: { 'x-shop-id': second } }
  const name = `E2E copied skill ${Date.now().toString().slice(-6)}`
  const skill = (await page.request
    .post('/api/playbooks', {
      data: {
        name,
        trigger: 'A customer asks about gift wrapping',
        instructions: '1. Say gift wrapping is free.\n2. Ask for the message for the card.',
        enabled: true,
        agents: ['sales'],
      },
    })
    .then((r) => r.json())) as Playbook
  const agents = (await page.request.get('/api/agents').then((r) => r.json())) as AgentSummary[]
  const agent = agents.find((a) => a.kind === 'customer' && !a.builtIn)
  let copiedAgent: string | undefined
  try {
    // The skill: copied from its page, off there and marked with this shop.
    await page.goto(`/agents/skills/${skill.id}`)
    await page.getByRole('button', { name: 'Copy to…' }).click()
    await page.getByRole('menuitem', { name: SECOND }).click()
    await expect(page.getByText(`Copied to ${SECOND}`)).toBeVisible()
    await expect(page.getByText('Off there until its tests pass.')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('copied-skill.png') })
    const theirSkills = (await page.request.get('/api/playbooks', there).then((r) => r.json())) as Playbook[]
    const copy = theirSkills.find((p) => p.name === name)
    expect(copy).toMatchObject({ enabled: false, needsTests: true, importedFrom: first.name })
    expect(copy?.instructions).toBe(skill.instructions)

    // An agent: a draft there, with its skills attached to it alone.
    if (agent) {
      await page.goto(`/agents/${agent.id}`)
      await page.getByRole('button', { name: 'Copy to…' }).click()
      await page.getByRole('menuitem', { name: SECOND }).click()
      await expect(page.getByText('A draft there until its tests pass.')).toBeVisible()
      const theirAgents = (await page.request.get('/api/agents', there).then((r) => r.json())) as AgentSummary[]
      const copied = theirAgents.find((a) => a.importedFrom === first.name && a.steps.join() === agent.steps.join())
      expect(copied?.status).toBe('draft')
      copiedAgent = copied?.id
    }
  } finally {
    await page.request.delete(`/api/playbooks/${skill.id}`)
    const theirSkills = (await page.request.get('/api/playbooks', there).then((r) => r.json())) as Playbook[]
    for (const p of theirSkills.filter((p) => p.name === name || (copiedAgent && p.agents.includes(copiedAgent))))
      await page.request.delete(`/api/playbooks/${p.id}`, there)
    if (copiedAgent) {
      const tests = (await page.request.get('/api/learning/tests', there).then((r) => r.json())) as TestChat[]
      for (const t of tests.filter((t) => t.agentKey === copiedAgent))
        await page.request.delete(`/api/learning/tests/${t.id}`, there)
      await page.request.delete(`/api/agents/${copiedAgent}`, there)
    }
  }
})
