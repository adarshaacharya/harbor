import type { AgentTrial, AgentTrials } from '@harbor/shared'
import { expect, type Page, test } from '@playwright/test'

/**
 * Trying a change on some chats first (Intercom Fin's gradual rollout): the owner changes the Sales agent's rules,
 * picks a share of chats, and starting is refused until the tests pass. While it runs, the rules are locked and a
 * card compares the new version with the current one; Raise and Use for all act on it. A trial that stopped by itself
 * shows why with the chats, and Versions lists every trial. The trial API is mocked, so no AI is called and the
 * agent's saved rules don't change.
 */

const side = (chats: number, checked: number, right: number, handedOver: number, ordered: number) => ({
  chats,
  checked,
  right,
  handedOver,
  ordered,
})
const trial = (over: Partial<AgentTrial>): AgentTrial => ({
  id: 'trial-1',
  agentKey: 'sales',
  changes: { steps: ['Offer to swap the size before handing a return to the team.'] },
  before: { steps: ['Hand every return to the team.'], handOver: [] },
  audience: { kind: 'share', share: 25 },
  customers: [],
  status: 'running',
  stopReason: null,
  stopChats: [],
  startedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  endedAt: null,
  startedBy: null,
  trial: side(31, 30, 29, 2, 6),
  current: side(94, 90, 83, 9, 17),
  verdict: 'better',
  verdictLine: 'More right answers',
  ...over,
})

async function mockTrials(page: Page) {
  let state: AgentTrials = { running: null, past: [], chatsPerDay: 20 }
  const starts: unknown[] = []
  const reply = (body: unknown, status = 200) => ({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  })
  await page.route('**/api/agents/sales/trials**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (req.method() === 'GET') return route.fulfill(reply(state))
    if (path.endsWith('/trials')) {
      starts.push(req.postDataJSON())
      // The first try fails the go-live rule; the second starts.
      if (starts.length === 1)
        return route.fulfill(reply({ error: 'Only 17 of 20 tests pass with these changes' }, 409))
      state = { ...state, running: trial({}) }
      return route.fulfill(reply(state))
    }
    if (path.endsWith('/share')) {
      state = { ...state, running: trial({ audience: { kind: 'share', share: 50 } }) }
      return route.fulfill(reply(state))
    }
    if (path.endsWith('/use')) {
      state = {
        ...state,
        running: null,
        past: [trial({ status: 'used', endedAt: new Date().toISOString() })],
      }
      return route.fulfill(reply(state))
    }
    return route.fallback()
  })
  return { starts, set: (next: AgentTrials) => (state = next) }
}

test('a change is tried on some chats, compared, then used for all', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const mock = await mockTrials(page)
  await page.goto('/agents/sales')

  // A new rule: Save for all, or Try on some chats.
  const works = page.getByRole('heading', { name: 'How it works' })
  await works.scrollIntoViewIfNeeded()
  await page.getByRole('button', { name: 'Add a rule' }).click()
  await page
    .getByLabel(/^Rule \d+$/)
    .last()
    .fill('Offer to swap the size before handing a return to the team.')
  await page.getByRole('button', { name: 'Try on some chats' }).click()

  const sheet = page.getByRole('dialog', { name: 'Try on some chats' })
  await expect(sheet.getByText('About 5 a day')).toBeVisible()
  await sheet.getByText('25% of chats').click()
  await expect(sheet.getByText('A fair answer in about 4 days')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('start.png') })

  // Its tests must pass first.
  await sheet.getByRole('button', { name: 'Start trying' }).click()
  await expect(sheet.getByRole('alert')).toContainText('Only 17 of 20 tests pass with these changes')
  await sheet.getByRole('button', { name: 'Start trying' }).click()
  await expect(sheet).toBeHidden()
  expect(mock.starts[1]).toMatchObject({
    audience: { kind: 'share', share: 25 },
    changes: { steps: expect.arrayContaining(['Offer to swap the size before handing a return to the team.']) },
  })

  // The card compares the two versions; the rules are locked meanwhile.
  const card = page.getByRole('region', { name: 'Trying a new version' })
  await expect(card.getByRole('heading', { name: 'New version on 25% of chats' })).toBeVisible()
  await expect(card.getByText('Doing better')).toBeVisible()
  await expect(card.getByRole('row', { name: /Right answers 97%\s*\+5 92%/ })).toBeVisible()
  await expect(card.getByText('Offer to swap the size before handing a return to the team.')).toBeVisible()
  await expect(page.getByText('Finish trying the new version to change these.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add a rule' })).toHaveCount(0)

  await card.getByRole('button', { name: 'Raise to 50%' }).click()
  await expect(card.getByRole('heading', { name: 'New version on 50% of chats' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('trying.png') })
  await card.getByRole('button', { name: 'Use for all' }).click()
  await expect(page.getByText('The new version answers every chat now')).toBeVisible()
  await expect(card).toBeHidden()

  // Versions lists it with how it ended.
  await page.getByRole('button', { name: 'Versions' }).click()
  const versions = page.getByRole('dialog', { name: 'Versions' })
  await expect(versions.getByRole('region', { name: 'Tried on chats' })).toContainText('Used for all')
  await expect(versions).toContainText('31 chats')
})

test('a trial that stopped by itself says why, with the chats', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const mock = await mockTrials(page)
  const chats = (await page.request.get('/api/conversations').then((r) => r.json())) as { id: string }[]
  mock.set({
    running: null,
    past: [
      trial({
        status: 'stopped',
        stopReason: 'It got facts wrong in 3 chats',
        endedAt: new Date().toISOString(),
        stopChats: [
          { conversationId: chats[0]?.id ?? '', customer: 'Anjali', problem: 'Said delivery to Pokhara is free' },
        ],
        verdict: 'worse',
      }),
    ],
    chatsPerDay: 20,
  })
  await page.goto('/agents/sales')
  const notice = page.getByRole('region', { name: 'Stopped the new version' })
  await expect(notice).toContainText('It got facts wrong in 3 chats. Every chat is back on the current version.')
  await expect(notice.getByRole('link', { name: /Anjali/ })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('stopped.png') })
  await notice.getByRole('button', { name: 'Dismiss' }).click()
  await expect(notice).toBeHidden()
})
