import { expect, test } from '@playwright/test'

type Routine = { id: string; name: string; followUp: unknown; builtIn: unknown; trigger: { type: string } }

/**
 * A routine as the owner reads it: the runbook names tools in plain words (not `remind-teammate`), a failed last run
 * is red in the list, a run left "running" for days shows as stuck, and the page offers "Delete routine". The routine
 * and its runs are mocked onto a real one's shape, so nothing runs and no AI is called.
 */
test('a routine reads in plain words, with failed and stuck runs standing out', async ({ page }) => {
  const real = (await page.request.get('/api/routines').then((r) => r.json())) as Routine[]
  const base = real.find((r) => !r.followUp && !r.builtIn && r.trigger.type !== 'event')
  if (!base) throw new Error('The sample data needs a scheduled routine')
  const id = '00000000-0000-4000-8000-00000000e2e1'
  const hour = 3_600_000
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
  const run = (over: Record<string, unknown>) => ({
    id: '00000000-0000-4000-8000-00000000e2e2',
    source: 'schedule',
    status: 'done',
    report: '',
    actions: [],
    error: null,
    hasTrace: false,
    cost: null,
    startedAt: ago(hour),
    finishedAt: ago(hour),
    stopping: false,
    outcome: null,
    seen: true,
    ...over,
  })
  const stuck = run({ id: '00000000-0000-4000-8000-00000000e2e3', status: 'running', startedAt: ago(72 * hour) })
  const failed = run({ id: '00000000-0000-4000-8000-00000000e2e4', status: 'failed', error: 'The model timed out' })
  const routine = {
    ...base,
    id,
    name: 'Words check',
    enabled: true,
    pausedReason: null,
    instructions:
      'Check waiting-chats and orders-awaiting-approval.\n- A chat waiting over 2 hours: if unassigned, assign-waiting-chat; if assigned, remind-teammate the assignee once.\n- Save it as out/weekly-report.pdf.',
    lastRun: failed,
  }
  await page.route('**/api/routines', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const all = (await (await route.fetch()).json()) as Routine[]
    await route.fulfill({ json: [routine, ...all] })
  })
  await page.route(`**/api/routines/${id}/runs?*`, (route) => route.fulfill({ json: [stuck, failed] }))
  await page.route(`**/api/routines/${id}/health`, (route) =>
    route.fulfill({ json: { needs: null, waitingFor: null, skipped: { total: 0, reasons: [] } } }),
  )
  await page.route(`**/api/routines/runs/${stuck.id}`, (route) =>
    route.fulfill({ json: { routineId: id, run: stuck } }),
  )

  // The list: the failed last run is red, not one more grey line.
  await page.goto('/routines')
  const row = page.getByRole('listitem').filter({ hasText: 'Words check' })
  await expect(row.getByText(/Failed .* ago/)).toHaveClass(/text-destructive/)
  await page.screenshot({ path: test.info().outputPath('list.png') })

  // Its page: tools by name, a file name left alone, the stuck run, and Delete routine.
  await row.getByRole('button', { name: /Words check/ }).click()
  await expect(page.getByRole('heading', { name: 'Words check', level: 1 })).toBeVisible()
  const runbook = page.locator('section').filter({ has: page.getByRole('heading', { name: /Runbook/ }) })
  await expect(runbook).toContainText('Remind a teammate')
  await expect(runbook).toContainText('Assign a waiting chat')
  await expect(runbook).toContainText('Orders awaiting approval')
  await expect(runbook).toContainText('out/weekly-report.pdf')
  await expect(runbook).not.toContainText('remind-teammate')
  await expect(runbook).not.toContainText('assign-waiting-chat')
  const history = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Run history' }) })
  await expect(history.getByText('Stuck')).toHaveClass(/text-destructive/)
  await expect(history.getByText('Failed', { exact: true })).toHaveClass(/text-destructive/)
  await expect(page.getByRole('button', { name: 'Delete routine' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('routine.png'), fullPage: true })

  // The stuck run's page says so, with no spinner or Stop.
  await history.getByRole('link', { name: /Stuck/ }).click()
  await expect(page.getByText('Stuck', { exact: true })).toBeVisible()
  await expect(page.getByText('It stopped before finishing. The next run starts as usual.')).toBeVisible()
  await expect(page.getByText('Working…')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('stuck-run.png') })
})
