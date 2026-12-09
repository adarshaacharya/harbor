import type { ConversationListItem, Playbook, TestChat } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * A skill's own tests belong to it: removing the skill removes them, so they don't stay behind as the shop
 * assistant's tests and fill the shop's cap of 30. The test is kept from a real chat with its expectation typed in,
 * so no AI writes it.
 */
test('removing a skill removes its tests', async ({ page }) => {
  const skill = (await page.request
    .post('/api/playbooks', {
      data: {
        name: `E2E skill with a test ${Date.now().toString().slice(-6)}`,
        trigger: 'A customer asks if a parcel can be left with a neighbour',
        instructions: '1. Say yes, if they name the neighbour.',
        enabled: false,
        agents: ['sales'],
      },
    })
    .then((r) => r.json())) as Playbook
  const [chat] = (await page.request
    .get('/api/conversations?status=all')
    .then((r) => r.json())) as ConversationListItem[]
  if (!chat) throw new Error('The sample data needs a chat')
  const kept = await page.request.post('/api/learning/tests', {
    data: { conversationId: chat.id, playbookId: skill.id, expect: 'Says the parcel can be left with the neighbour' },
  })
  expect(kept.ok()).toBe(true)
  const tests = async () =>
    ((await page.request.get('/api/learning/tests').then((r) => r.json())) as TestChat[]).filter(
      (t) => t.playbookId === skill.id || t.expect === 'Says the parcel can be left with the neighbour',
    )
  expect(await tests()).toHaveLength(1)

  // Removed from its page, as an owner would.
  await page.goto(`/agents/skills/${skill.id}`)
  await expect(page.getByRole('region', { name: 'Tests' })).toContainText(
    'Says the parcel can be left with the neighbour',
  )
  await page.request.delete(`/api/playbooks/${skill.id}`)
  expect(await tests()).toHaveLength(0)
})
