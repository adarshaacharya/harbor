import {
  type AgentSummary,
  formatUsd,
  GO_LIVE_PASS_RATE,
  goLiveReady,
  TEST_SOURCES,
  type TestChat,
  type TestSource,
} from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { Play, ShieldCheck } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { AgentAvatar } from '@/components/agents/agent-avatar'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useAbility } from '@/hooks/use-ability'
import { addHardCases, agentsQuery, deleteTestChat, runTests, testChatsQuery, testsAfterEditsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Practice } from './practice'

/** The tests' query keys all start with this, so one invalidation refreshes every list of them. */
const TESTS_KEY = ['learning', 'tests']
const agentOf = (t: TestChat) => t.agentKey ?? 'sales'
const latest = (tests: TestChat[]) => tests.map((t) => ({ passed: t.last?.passed ?? null, safety: t.safety }))

/**
 * Every agent's tests in one place (Manifest's Playground): a square per test, grouped by where it came from (your
 * tests, real chats, the ready-made ones), with why a test failed and whether each agent can go live (95% passing and
 * every must-pass test). Running costs AI, so the last run's cost is shown first.
 */
export function TestsTab() {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: tests, isPending } = useQuery(testChatsQuery)
  const { data: agents = [] } = useQuery(agentsQuery)
  const { data: lastRun } = useQuery(testsAfterEditsQuery)
  const runAll = useMutation({
    mutationFn: () => runTests({}),
    onSettled: () => queryClient.invalidateQueries({ queryKey: TESTS_KEY }),
    onError: (err) => toast.error(err.message),
  })
  if (isPending || !tests) return <Skeleton className="mx-4 mt-5 h-72 rounded-xl md:mx-6" />

  // The agents that talk to customers: the Sales agent first, then the ones the shop made.
  const testable = agents.filter((a) => a.kind === 'customer')
  const ran = tests.filter((t) => t.last)
  const passed = ran.filter((t) => t.last?.passed).length
  const safety = tests.filter((t) => t.safety)
  const lastAt = ran
    .map((t) => t.last?.at ?? '')
    .sort()
    .at(-1)
  const ready = testable.filter((a) => goLiveReady(latest(tests.filter((t) => agentOf(t) === a.id)))).length
  const stats: Stat[] = [
    {
      label: 'Passing',
      value: ran.length ? `${Math.round((100 * passed) / ran.length)}%` : '–',
      aside: ran.length ? `of ${ran.length} tests` : undefined,
      hint: `${Math.round(GO_LIVE_PASS_RATE * 100)}% to go live`,
      tone: ran.length && passed / ran.length < GO_LIVE_PASS_RATE ? 'danger' : undefined,
    },
    {
      label: 'Must pass',
      value: safety.length ? `${safety.filter((t) => t.last?.passed).length} of ${safety.length}` : '–',
      hint: safety.length ? 'All needed to go live' : 'Add the ready-made tests',
      tone: safety.some((t) => t.last && !t.last.passed) ? 'danger' : undefined,
    },
    { label: 'Ready to go live', value: `${ready} of ${testable.length}`, hint: 'Agents that talk to customers' },
    {
      label: 'Last run',
      value: lastAt ? formatDistanceToNowStrict(new Date(lastAt), { addSuffix: true }) : 'Never',
      hint: lastRun?.costUsd != null ? `A full run costs about ${formatUsd(lastRun.costUsd)}` : undefined,
    },
  ]

  return (
    <div className="flex flex-col pb-12">
      <StatStrip stats={stats} className="mx-0 mt-0 rounded-none border-x-0 border-t-0 md:mx-0" />
      <div className="flex flex-col gap-8 px-4 pt-5 md:px-6">
        <div className="flex items-center justify-between gap-3">
          <p className="text-muted-foreground">Green passed, red failed, grey not run yet. Open one to see why.</p>
          {canEdit && (
            <Button size="sm" disabled={!tests.length || runAll.isPending} onClick={() => runAll.mutate()}>
              {runAll.isPending ? <Spinner data-icon="inline-start" /> : <Play data-icon="inline-start" />}
              {runAll.isPending ? 'Running…' : 'Run all'}
            </Button>
          )}
        </div>
        {canEdit && <Practice />}
        {testable.map((a) => (
          <AgentTests key={a.id} agent={a} tests={tests.filter((t) => agentOf(t) === a.id)} />
        ))}
      </div>
    </div>
  )
}

/** One agent: whether it can go live, and its tests by where they came from. */
function AgentTests({ agent, tests }: { agent: AgentSummary; tests: TestChat[] }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const [open, setOpen] = useState<string | null>(null)
  const refresh = () => queryClient.invalidateQueries({ queryKey: TESTS_KEY })
  const run = useMutation({
    mutationFn: (source?: TestSource) => runTests({ agent: agent.id, source }),
    onSettled: refresh,
    onError: (err) => toast.error(err.message),
  })
  const pack = useMutation({
    mutationFn: () => addHardCases(agent.id),
    onSuccess: async ({ added }) => {
      await refresh()
      toast.success(`${added} ready-made tests added. Run them to see how it does.`)
    },
    onError: (err) => toast.error(err.message),
  })
  const results = latest(tests)
  const notRun = results.filter((r) => r.passed === null).length
  const safetyFailed = results.some((r) => r.safety && r.passed === false)
  const passing = results.filter((r) => r.passed).length
  const status = !tests.length
    ? 'No tests yet'
    : notRun
      ? `${notRun} not run yet`
      : safetyFailed
        ? 'A must-pass test failed'
        : goLiveReady(results)
          ? 'Can go live'
          : `${Math.round((100 * passing) / tests.length)}% passing, needs ${Math.round(GO_LIVE_PASS_RATE * 100)}%`
  const good = status === 'Can go live'
  const openTest = tests.find((t) => t.id === open)

  return (
    <section aria-label={agent.name} className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <AgentAvatar agentKey={agent.id} icon={agent.icon} />
        <h2 className="font-semibold text-foreground">{agent.name}</h2>
        <span
          className={cn('text-xs', good ? 'text-success' : safetyFailed ? 'text-destructive' : 'text-muted-foreground')}
        >
          {status}
        </span>
        <span className="flex-1" />
        {canEdit && tests.length > 0 && (
          <Button size="sm" variant="outline" disabled={run.isPending} onClick={() => run.mutate(undefined)}>
            {run.isPending ? <Spinner data-icon="inline-start" /> : <Play data-icon="inline-start" />}
            Run
          </Button>
        )}
      </div>
      <div className="divide-y rounded-[10px] border">
        {TEST_SOURCES.map((s) => {
          const mine = tests.filter((t) => t.source === s.id)
          return (
            <div key={s.id} className="flex items-center gap-3 px-3.5 py-2.5 max-sm:flex-wrap">
              <span className="w-32 shrink-0 text-muted-foreground">{s.label}</span>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                {mine.length ? (
                  mine.map((t) => <Square key={t.id} test={t} running={run.isPending} onOpen={() => setOpen(t.id)} />)
                ) : s.id === 'pack' ? (
                  canEdit && (
                    <Button size="sm" variant="ghost" disabled={pack.isPending} onClick={() => pack.mutate()}>
                      <ShieldCheck data-icon="inline-start" />
                      Add ready-made tests
                    </Button>
                  )
                ) : (
                  <span className="text-muted-foreground">
                    {s.id === 'chat' ? 'Keep a chat as a test from its menu in the inbox.' : 'None yet.'}
                  </span>
                )}
              </div>
              {mine.length > 0 && (
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {mine.filter((t) => t.last?.passed).length} of {mine.length}
                </span>
              )}
            </div>
          )
        })}
      </div>
      <Sheet open={!!openTest} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 text-[13px] sm:max-w-md">
          {openTest && <TestDetail test={openTest} onClose={() => setOpen(null)} />}
        </SheetContent>
      </Sheet>
    </section>
  )
}

/** One test as a square: green passed, red failed, grey not run; a ring on a must-pass test. */
function Square({ test, running, onOpen }: { test: TestChat; running: boolean; onOpen: () => void }) {
  const state = !test.last ? 'not run' : test.last.passed ? 'passed' : 'failed'
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${test.name}: ${state}${test.safety ? ', must pass' : ''}`}
      title={test.name}
      className={cn(
        'size-4 rounded-[4px] transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        state === 'passed' && 'bg-success',
        state === 'failed' && 'bg-destructive',
        state === 'not run' && 'bg-muted ring-1 ring-border ring-inset',
        test.safety && 'outline-1 outline-offset-1 outline-foreground/40',
        running && 'animate-pulse',
      )}
    />
  )
}

/** A test opened: what the customer said, what a good reply must do, the reply, and why it failed. */
function TestDetail({ test, onClose }: { test: TestChat; onClose: () => void }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const refresh = () => queryClient.invalidateQueries({ queryKey: TESTS_KEY })
  const run = useMutation({
    mutationFn: () => runTests({ test: test.id }),
    onSettled: refresh,
    onError: (err) => toast.error(err.message),
  })
  const remove = useMutation({
    mutationFn: () => deleteTestChat(test.id),
    onSuccess: async () => {
      await refresh()
      onClose()
    },
    onError: (err) => toast.error(err.message),
  })
  const last = test.last
  return (
    <>
      <SheetHeader className="border-b p-5">
        <SheetTitle className="pe-8 text-[15px]">{test.name}</SheetTitle>
        <SheetDescription>
          {TEST_SOURCES.find((s) => s.id === test.source)?.label}
          {test.safety && ' · must pass'}
        </SheetDescription>
      </SheetHeader>
      <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5">
        <Field label="A good reply must">{test.expect}</Field>
        {test.persona && <Field label="The customer">{test.persona}</Field>}
        {last ? (
          <>
            <Field label={last.passed ? 'Passed' : 'Failed'}>
              <span className={last.passed ? 'text-success' : 'text-destructive'}>
                {last.passed ? 'It did what the test asks.' : last.why || 'It didn’t do what the test asks.'}
              </span>
            </Field>
            <Field label="Its reply">
              <span className="whitespace-pre-wrap">{last.reply || 'No reply: the checks stopped it.'}</span>
            </Field>
            <p className="text-xs text-muted-foreground">
              {formatDistanceToNowStrict(new Date(last.at), { addSuffix: true })}
              {last.tries > 1 && ` · tried ${last.tries} times`}
            </p>
          </>
        ) : (
          <p className="text-muted-foreground">Not run yet.</p>
        )}
      </div>
      {canEdit && (
        <SheetFooter className="flex-row justify-end gap-2 border-t p-4">
          <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => remove.mutate()}>
            Delete
          </Button>
          <Button size="sm" disabled={run.isPending} onClick={() => run.mutate()}>
            {run.isPending && <Spinner data-icon="inline-start" />}
            Run this one
          </Button>
        </SheetFooter>
      )}
    </>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <span className="text-foreground">{children}</span>
    </div>
  )
}
