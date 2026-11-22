import { expect, test } from '@playwright/test'

/**
 * Building an agent by describing it (the Agent Architect): the start screen takes the owner's words, sending makes
 * a draft and opens the builder, the Architect's changes show as lines in its chat, and the agent's own editors sit
 * beside it. The Architect's answer is given by the test (a real one calls the shop's AI); the draft is removed.
 */
const sse = (chunks: object[]) => `${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('')}data: [DONE]\n\n`

test('an agent is described, then built by chatting', async ({ page }) => {
  let asked: string | undefined
  await page.route('**/api/ai/architect/*/stream', async (route) => {
    const body = route.request().postDataJSON() as { messages: { parts: { type: string; text?: string }[] }[] }
    asked = body.messages.at(-1)?.parts.find((p) => p.type === 'text')?.text
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
      body: sse([
        { type: 'start' },
        { type: 'start-step' },
        { type: 'tool-input-available', toolCallId: 't1', toolName: 'setDetails', input: { name: 'Returns helper' } },
        {
          type: 'tool-output-available',
          toolCallId: 't1',
          output: { ok: true, did: 'Set', value: 'name “Returns helper”' },
        },
        { type: 'tool-input-available', toolCallId: 't2', toolName: 'setTools', input: { groups: ['returns'] } },
        {
          type: 'tool-output-available',
          toolCallId: 't2',
          output: { ok: true, did: 'Turned on tools', value: 'Look up orders, Returns' },
        },
        { type: 'finish-step' },
        { type: 'start-step' },
        { type: 'text-start', id: 'x' },
        {
          type: 'text-delta',
          id: 'x',
          delta: 'Your agent Returns helper is ready as a draft. Try it before it goes live.',
        },
        { type: 'text-end', id: 'x' },
        { type: 'finish-step' },
        { type: 'finish' },
      ]),
    })
  })

  await page.goto('/agents')
  await page.getByRole('link', { name: 'New agent' }).click()
  await expect(page.getByRole('heading', { name: 'What should this agent do?' })).toBeVisible()
  await page.getByRole('button', { name: /^Returns/ }).click()
  await expect(page.getByLabel('Describe the agent')).toHaveValue(/Handle returns and exchanges/)
  await page.getByRole('button', { name: 'Start building' }).click()

  await expect(page).toHaveURL(/\/agents\/[^/]+\/build/)
  const chat = page.getByRole('region', { name: 'Agent Architect' })
  await expect(chat.getByText('Turned on tools:')).toBeVisible()
  await expect(chat.getByText('Look up orders, Returns')).toBeVisible()
  await expect(chat.getByText(/Returns helper is ready as a draft/)).toBeVisible()
  expect(asked).toMatch(/Handle returns and exchanges/)
  // The agent's own editors, beside the chat.
  const agent = page.getByRole('region', { name: 'The agent' })
  await agent.getByRole('tab', { name: 'Instructions' }).click()
  await expect(agent.getByText('When it steps in')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('agent-builder.png') })

  const key = new URL(page.url()).pathname.split('/')[2]
  await page.request.delete(`/api/agents/${key}`)
})
