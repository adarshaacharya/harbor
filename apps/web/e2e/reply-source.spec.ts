import type { AiRunExplanation, ConversationListItem } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * "Why this answer" shows where a reply came from (Manifest's message source): the agent, the skill and its
 * version, the line it followed, the tools with their time, and the cost. The explanation is mocked here (dev
 * traces expire, and matching the line calls the AI); the chat is a real one from the sample data.
 */
test('why this answer shows the agent, skill, the line it followed, tools and cost', async ({ page }) => {
  const explained: AiRunExplanation = {
    model: 'gpt-test',
    startedAt: new Date().toISOString(),
    durationMs: 2400,
    inputTokens: 1200,
    outputTokens: 80,
    cachedTokens: 0,
    reply: 'Sorry about that! Could you send a photo of the damage?',
    instructions: 'Shop settings…',
    steps: [
      {
        kind: 'tool',
        tool: 'skill',
        label: 'Followed a skill',
        input: { name: 'Complaint' },
        output: null,
        ok: true,
        error: null,
        ms: 4,
      },
      {
        kind: 'tool',
        tool: 'checkOrdersTool',
        label: "Checked the customer's orders",
        input: {},
        output: null,
        ok: true,
        error: null,
        ms: 120,
      },
    ],
    source: {
      agent: 'Sales agent',
      skills: [{ name: 'Complaint or damaged item', version: 3 }],
      steps: ['Say sorry first, then ask for a photo'],
      handOver: null,
      costUsd: 0.0061,
    },
  }
  await page.route('**/api/messages/*/explain', (route) => route.fulfill({ json: explained }))
  const chats = (await page.request.get('/api/conversations?status=all').then((r) => r.json())) as ConversationListItem[]
  // A chat with an AI reply that kept its trace (only those have "Why?").
  let found = false
  for (const chat of chats.filter((c) => c.lastMessageSender === 'ai').slice(0, 8)) {
    await page.goto(`/inbox/${chat.id}`)
    await expect(page.getByRole('region', { name: 'Conversation' }).first()).toBeVisible()
    await page.waitForTimeout(500)
    const why = page.getByRole('button', { name: 'Why?' })
    if (await why.count()) {
      await why.last().click({ force: true })
      found = true
      break
    }
  }
  test.skip(!found, 'The sample data has no AI reply with "Why?"')
  const source = page.getByRole('region', { name: 'Where it came from' })
  await expect(source.getByText('Sales agent')).toBeVisible()
  await expect(source.getByText('Complaint or damaged item · v3')).toBeVisible()
  await expect(source.getByText('“Say sorry first, then ask for a photo”')).toBeVisible()
  await expect(source.getByText("Checked the customer's orders")).toBeVisible()
  await expect(source.getByText('120 ms')).toBeVisible()
  // The skill call itself isn't listed as a tool: it's the Skill row.
  await expect(source.getByText('Followed a skill')).toHaveCount(0)
  await expect(source.getByText('$0.0061')).toBeVisible()
  await page.waitForTimeout(400)
  await page.screenshot({ path: test.info().outputPath('reply-source.png') })
})
