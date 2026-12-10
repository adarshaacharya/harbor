import { expect, type Page, test } from '@playwright/test'

/**
 * Work lives where it started: there's no Tasks page. The menu has Assistant (not Tasks), old /tasks links land in
 * the chat or routine run they meant, a chat with a job working or something waiting on the owner says so in the
 * chat list (and its filter finds it), Home's "needs you" links to that chat, and a routine lists its own runs.
 * Chats, jobs and runs are mocked, so nothing runs and no AI is called.
 */

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const working = uuid(0xe2e101)
const waiting = uuid(0xe2e102)
const asking = uuid(0xe2e103)
const quiet = uuid(0xe2e104)
const minutes = (m: number) => new Date(Date.now() - m * 60_000).toISOString()

const chats = [
  { id: working, title: 'Count stock in every shelf', updatedAt: minutes(2), pinned: false },
  { id: waiting, title: 'Plan next week’s posts', updatedAt: minutes(5), pinned: false },
  { id: asking, title: 'Raise prices on tea', updatedAt: minutes(9), pinned: false },
  { id: quiet, title: 'What sold yesterday', updatedAt: minutes(20), pinned: false },
]

const task = (over: Record<string, unknown>) => ({
  kind: 'job',
  agentKey: 'assistant',
  line: null,
  problem: false,
  startedAt: minutes(3),
  endedAt: null,
  report: null,
  files: [],
  steps: 0,
  ...over,
})

const tasks = [
  task({
    id: 'job:e2e-job-1',
    title: 'Count stock',
    status: 'running',
    from: { label: 'Your chat', href: `/assistant/${working}` },
    chatId: working,
    jobId: 'e2e-job-1',
    toolCallId: 'call-e2e-1',
  }),
  task({
    id: 'job:e2e-job-2',
    kind: 'team',
    agentKey: 'marketing',
    title: 'Plan posts',
    status: 'needs',
    line: 'Waiting for your OK on a change',
    from: { label: 'Your chat', href: `/assistant/${waiting}` },
    chatId: waiting,
    jobId: 'e2e-job-2',
    toolCallId: 'call-e2e-2',
  }),
]

/** One ask from a chat on Home's list: it links to that chat. */
const ask = {
  id: 'ask:e2e-ask',
  kind: 'change',
  askKind: 'change',
  title: 'Raise the tea price to 450',
  detail: null,
  rule: null,
  amount: null,
  currency: null,
  risk: 'low',
  dueAt: null,
  since: minutes(8),
  action: { do: 'open', href: `/assistant/${asking}`, label: 'Open chat' },
  more: [],
  heldFromGroup: null,
  href: `/assistant/${asking}`,
}

async function mockWork(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/ai/assistant/chats',
    (route) => (route.request().method() === 'GET' ? route.fulfill({ json: chats }) : route.fallback()),
  )
  await page.route(
    (url) => url.pathname === '/api/ai/tasks',
    (route) => route.fulfill({ json: tasks }),
  )
  await page.route(
    (url) => url.pathname === '/api/today/needs',
    async (route) => {
      const real = (await route
        .fetch()
        .then((r) => r.json())
        .catch(() => [])) as unknown[]
      await route.fulfill({ json: [ask, ...real] })
    },
  )
}

test('the menu has Assistant, not Tasks, and old Tasks links land where the work lives', async ({ page }) => {
  await mockWork(page)
  await page.goto('/home')
  const menu = page.getByRole('navigation', { name: 'Main' })
  await expect(menu.getByRole('link', { name: 'Assistant' })).toBeVisible()
  await expect(menu.getByRole('link', { name: 'Routines' })).toBeVisible()
  await expect(menu.getByRole('link', { name: /^Tasks/ })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('menu.png') })

  // /tasks opens a new chat; a job's old link opens the chat it ran in.
  await page.goto('/tasks')
  await expect(page).toHaveURL(/\/assistant\/[0-9a-f-]{36}$/)
  await page.goto('/tasks?task=job%3Ae2e-job-1')
  await expect(page).toHaveURL(new RegExp(`/assistant/${working}$`))

  // A routine run's old link opens the run's page.
  const runId = uuid(0xe2e1ff)
  const routineId = uuid(0xe2e1fe)
  await page.route(
    (url) => url.pathname === `/api/routines/runs/${runId}`,
    (route) =>
      route.fulfill({
        json: {
          routineId,
          run: {
            id: runId,
            source: 'schedule',
            status: 'done',
            report: 'All calm today.',
            actions: [],
            error: null,
            hasTrace: false,
            cost: null,
            startedAt: minutes(60),
            finishedAt: minutes(59),
            stopping: false,
            outcome: 'nothing',
            seen: true,
          },
        },
      }),
  )
  await page.goto(`/tasks?task=run%3A${runId}`)
  await expect(page).toHaveURL(new RegExp(`/routines/${routineId}/runs/${runId}$`))
})

test('a chat with a job working or waiting on you is marked, and the filter finds it', async ({ page }) => {
  await mockWork(page)
  await page.goto(`/assistant/${quiet}`)
  const list = page.getByRole('navigation', { name: 'Your chats' })
  const row = (title: string) => list.getByRole('button', { name: new RegExp(title) })
  await expect(row('Count stock in every shelf')).toContainText('Working')
  await expect(row('Plan next week’s posts')).toContainText('Needs you')
  // An ask from a chat on Home's list marks it too, so the two agree.
  await expect(row('Raise prices on tea')).toContainText('Needs you')
  await expect(row('What sold yesterday')).not.toContainText(/Needs you|Working/)
  await page.screenshot({ path: test.info().outputPath('chat-list.png') })

  const filter = list.getByRole('group', { name: 'Show' })
  await filter.getByRole('button', { name: /Needs you/ }).click()
  await expect(row('Plan next week’s posts')).toBeVisible()
  await expect(row('Raise prices on tea')).toBeVisible()
  await expect(row('Count stock in every shelf')).toHaveCount(0)
  await expect(row('What sold yesterday')).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('filter-needs.png') })

  await filter.getByRole('button', { name: /Working/ }).click()
  await expect(row('Count stock in every shelf')).toBeVisible()
  await expect(row('Plan next week’s posts')).toHaveCount(0)

  await filter.getByRole('button', { name: 'All' }).click()
  await expect(row('What sold yesterday')).toBeVisible()

  // Home's "needs you" opens the chat the ask came from.
  await page.goto('/home')
  await page.getByRole('link', { name: 'Raise the tea price to 450' }).click()
  await expect(page).toHaveURL(new RegExp(`/assistant/${asking}$`))
})

test('on a phone, the chat history shows the same marks', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await mockWork(page)
  await page.goto(`/assistant/${quiet}`)
  await page.getByRole('button', { name: 'History' }).click()
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem', { name: /Count stock in every shelf/ })).toContainText('Working')
  await expect(menu.getByRole('menuitem', { name: /Plan next week’s posts/ })).toContainText('Needs you')
  await page.screenshot({ path: test.info().outputPath('phone-history.png') })
})

test('a routine lists its runs, and one waiting on you says so', async ({ page }) => {
  type Routine = { id: string; followUp: unknown; builtIn: unknown; trigger: { type: string } }
  const real = (await page.request.get('/api/routines').then((r) => r.json())) as Routine[]
  const base = real.find((r) => !r.followUp && !r.builtIn && r.trigger.type !== 'event')
  if (!base) throw new Error('The sample data needs a scheduled routine')
  const id = uuid(0xe2e201)
  const run = (n: number, over: Record<string, unknown>) => ({
    id: uuid(0xe2e210 + n),
    source: 'schedule',
    status: 'done',
    report: '',
    actions: [],
    error: null,
    hasTrace: false,
    cost: null,
    startedAt: minutes(60 * n),
    finishedAt: minutes(60 * n - 1),
    stopping: false,
    outcome: 'found',
    seen: true,
    ...over,
  })
  const runs = [
    run(1, { outcome: 'needs_you', seen: false, report: 'Order #1042: the customer stopped answering' }),
    run(2, { report: 'Two chats waited over an hour' }),
    run(3, { status: 'failed', outcome: 'failed', error: 'The model timed out' }),
  ]
  await page.route(
    (url) => url.pathname === '/api/routines',
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      const all = (await (await route.fetch()).json()) as Routine[]
      await route.fulfill({
        json: [{ ...base, id, name: 'Runs check', enabled: true, pausedReason: null, lastRun: runs[0] }, ...all],
      })
    },
  )
  await page.route(
    (url) => url.pathname === `/api/routines/${id}/runs`,
    (route) => route.fulfill({ json: runs }),
  )
  await page.route(
    (url) => url.pathname === `/api/routines/${id}/health`,
    (route) => route.fulfill({ json: { needs: null, waitingFor: null, skipped: { total: 0, reasons: [] } } }),
  )

  await page.goto(`/routines/${id}`)
  const history = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Run history' }) })
  await expect(history.getByRole('link')).toHaveCount(3)
  await expect(history.getByRole('link').first()).toContainText('Needs you')
  await expect(history.getByRole('link').first()).toContainText('Order #1042: the customer stopped answering')
  await expect(history.getByText('Failed', { exact: true })).toHaveClass(/text-destructive/)
  await page.screenshot({ path: test.info().outputPath('routine-runs.png'), fullPage: true })
})
