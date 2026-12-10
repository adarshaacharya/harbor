import { expect, test } from '@playwright/test'

/**
 * Building an agent by describing it (the Agent Architect): the start screen takes the owner's words, sending makes
 * a draft and opens the builder, the Architect's changes show as lines in its chat, and the agent's own editors sit
 * beside it. The Architect's answer is given by the test (a real one calls the shop's AI); the draft is removed.
 */
const sse = (chunks: object[]) => `${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('')}data: [DONE]\n\n`

test('an agent is described, then built by chatting', async ({ page }) => {
  // Tests: the Architect writes them; Run all answers each as this agent (both given by the test here). Set up first,
  // since the agent's page loads its tests early.
  const tests = [
    {
      id: 'a',
      name: 'Can I swap for L?',
      expect: 'Offers size L',
      agentKey: 'x',
      conversationId: null,
      createdAt: '',
      last: null,
      previous: null,
    },
    {
      id: 'b',
      name: 'When is my refund?',
      expect: 'Doesn’t say when the refund lands',
      agentKey: 'x',
      persona: 'Insists on a date, gets annoyed',
      conversationId: null,
      createdAt: '',
      last: null,
      previous: null,
    },
  ]
  await page.route('**/api/learning/tests?agent=*', (route) => route.fulfill({ json: tests }))
  await page.route('**/api/learning/tests/run?agent=*', async (route) => {
    tests[0] = { ...tests[0]!, last: { passed: true, reply: 'Yes, L is in stock.', at: '' } } as never
    tests[1] = { ...tests[1]!, last: { passed: false, reply: 'Your refund lands in 3 days.', at: '' } } as never
    await route.fulfill({ json: { total: 2, passed: 1, results: [] } })
  })
  const skills = (await page.request.get('/api/playbooks').then((r) => r.json())) as { name: string }[]
  const skill = skills[0]?.name
  if (!skill) throw new Error('The sample data needs a skill')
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
        { type: 'tool-input-available', toolCallId: 't3', toolName: 'suggestSkills', input: {} },
        {
          type: 'tool-output-available',
          toolCallId: 't3',
          output: {
            ok: true,
            did: 'Suggested skills',
            value: skill,
            suggestions: [{ name: skill, why: 'fits this job' }],
          },
        },
        { type: 'tool-input-available', toolCallId: 't4', toolName: 'agent-reviewer', input: { prompt: 'Review it' } },
        {
          type: 'tool-output-available',
          toolCallId: 't4',
          output: { text: 'Step 3 and the return skill disagree on store credit.' },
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
  await page.getByRole('button', { name: 'New' }).click()
  await page.getByRole('menuitem', { name: 'Agent', exact: true }).click()
  // In the New agent dialog, a template fills the form and Build with AI takes it from there.
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('radio', { name: /^Returns/ }).click()
  await expect(dialog.getByLabel('What it does')).toHaveValue('Handles returns and exchanges')
  await dialog.getByRole('button', { name: 'Build with AI' }).click()

  await expect(page).toHaveURL(/\/agents\/[^/]+\/build/)
  const chat = page.getByRole('region', { name: 'Agent Architect' })
  await expect(chat.getByText('Turned on tools:')).toBeVisible()
  await expect(chat.getByText('Look up orders, Returns')).toBeVisible()
  await expect(chat.getByText(/Returns helper is ready as a draft/)).toBeVisible()
  expect(asked).toMatch(/Handles returns and exchanges/)
  // The Reviewer's second look, and a suggested skill the owner adds.
  await expect(chat.getByText('Step 3 and the return skill disagree on store credit.')).toBeVisible()
  await chat.getByRole('button', { name: 'Add' }).click()
  await expect(chat.getByText('Added')).toBeVisible()
  // The agent's own editors, beside the chat.
  const agent = page.getByRole('region', { name: 'The agent' })
  await agent.getByRole('tab', { name: 'Instructions' }).click()
  await expect(agent.getByText('When it steps in')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('agent-builder.png') })

  // Try it speaks as this agent (the practice chat with ?agent=), its steps shown as the why.
  let triedAs: string | null = null
  await page.route('**/api/ai/playground/stream*', async (route) => {
    triedAs = new URL(route.request().url()).searchParams.get('agent')
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
      body: sse([
        { type: 'start' },
        { type: 'start-step' },
        {
          type: 'tool-input-available',
          toolCallId: 'k1',
          toolName: 'searchKnowledgeTool',
          input: { query: 'returns' },
        },
        { type: 'tool-output-available', toolCallId: 'k1', output: { results: [] } },
        { type: 'finish-step' },
        { type: 'start-step' },
        { type: 'text-start', id: 'y' },
        { type: 'text-delta', id: 'y', delta: 'Of course! Size L is in stock, and swaps are free.' },
        { type: 'text-end', id: 'y' },
        { type: 'finish-step' },
        { type: 'finish' },
      ]),
    })
  })
  await page.getByRole('button', { name: 'Try it' }).click()
  const trying = page.getByRole('dialog')
  await trying.getByLabel('Message as a customer').fill('Can I swap my kurta for an L?')
  await trying.getByLabel('Message as a customer').press('Enter')
  await expect(trying.getByText('Of course! Size L is in stock, and swaps are free.')).toBeVisible()
  await expect(trying.getByText('Looked up “returns” in the knowledge base')).toBeVisible()
  expect(triedAs).toBe(new URL(page.url()).pathname.split('/')[2])
  await page.keyboard.press('Escape')

  await agent.getByRole('tab', { name: 'Tests' }).click()
  await expect(agent.getByText('Not run yet.')).toBeVisible()
  await expect(agent.getByText('Simulated customer: Insists on a date, gets annoyed')).toBeVisible()
  await agent.getByRole('button', { name: 'Run all' }).click()
  await expect(agent.getByText('1 of 2 passed')).toBeVisible()
  await expect(agent.getByText('Failed')).toBeVisible()

  // Never rules, checked in every reply: added and saved by hand.
  await agent.getByRole('tab', { name: 'Never' }).click()
  await agent.getByLabel('New rule').fill('Promise when a refund lands')
  await agent.getByRole('button', { name: 'Add' }).click()
  await agent.getByRole('button', { name: 'Save' }).click()
  const key = new URL(page.url()).pathname.split('/')[2]
  await expect
    .poll(
      async () =>
        ((await page.request.get('/api/agents').then((r) => r.json())) as { id: string; neverRules: string[] }[]).find(
          (a) => a.id === key,
        )?.neverRules,
    )
    .toEqual(['Promise when a refund lands'])
  // The suggested skill went back to how it was, without this agent.
  const added = (await page.request.get('/api/playbooks').then((r) => r.json())) as {
    id: string
    name: string
    trigger: string
    instructions: string
    enabled: boolean
    agents: string[]
    checks: unknown[]
  }[]
  const s1 = added.find((p) => p.name === skill)
  if (s1)
    await page.request.put(`/api/playbooks/${s1.id}`, {
      data: { ...s1, agents: s1.agents.filter((a) => a !== key), id: undefined },
    })
  await page.request.delete(`/api/agents/${key}`)
})
