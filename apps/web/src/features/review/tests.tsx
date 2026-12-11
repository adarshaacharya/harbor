import {
  type AgentSummary,
  GO_LIVE_PASS_RATE,
  goLiveReady,
  TEST_SOURCES,
  type TestChat,
  type TestSource,
} from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { ChevronRight, Play, ShieldCheck } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { AgentAvatar } from '@/components/agents/agent-avatar'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useAbility } from '@/hooks/use-ability'
import { addHardCases, agentsQuery, deleteTestChat, runTests, testChatsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { NewTestMenu } from './practice'

/** The tests' query keys all start with this, so one invalidation refreshes every list of them. */
export const TESTS_KEY = ['learning', 'tests']
const agentOf = (t: TestChat) => t.agentKey ?? 'sales'
const latest = (tests: TestChat[]) => tests.map((t) => ({ passed: t.last?.passed ?? null, safety: t.safety }))

/**
 * Every agent's tests (Manifest's Playground): one line per agent with how many pass and when they last ran, opening
 * to a square per test by where it came from. New test tries a kind of customer; Run all reruns every test.
 */
export function TestsTab() {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: tests, isPending } = useQuery(testChatsQuery)
  const { data: agents = [] } = useQuery(agentsQuery)
  const runAll = useMutation({
    mutationFn: () => runTests({}),
    onSettled: () => queryClient.invalidateQueries({ queryKey: TESTS_KEY }),
    onError: (err) => toast.error(err.message),
  })
  if (isPending || !tests) return <Skeleton className="mx-4 mt-5 h-40 rounded-xl md:mx-6" />
  // The agents that talk to customers: the Sales agent first, then the ones the shop made.
  const testable = agents.filter((a) => a.kind === 'customer')
  return (
    <div className="flex flex-col gap-3 px-4 pt-4 pb-12 md:px-6">
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <NewTestMenu />
          <span className="flex-1" />
          <Button size="sm" disabled={!tests.length || runAll.isPending} onClick={() => runAll.mutate()}>
            {runAll.isPending ? <Spinner data-icon="inline-start" /> : <Play data-icon="inline-start" />}
            {runAll.isPending ? 'Running…' : 'Run all'}
          </Button>
        </div>
      )}
      <div className="divide-y rounded-[10px] border">
        {testable.map((a) => (
          <AgentTests key={a.id} agent={a} tests={tests.filter((t) => agentOf(t) === a.id)} />
        ))}
      </div>
    </div>
  )
}

/** One agent's line: how many of its tests pass, when they last ran, and Run; opened, its tests as squares. */
function AgentTests({ agent, tests }: { agent: AgentSummary; tests: TestChat[] }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const [expanded, setExpanded] = useState(false)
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
      toast.success(`${added} ready-made tests added`)
    },
    onError: (err) => toast.error(err.message),
  })
  const results = latest(tests)
  const ran = results.filter((r) => r.passed !== null)
  const passing = ran.filter((r) => r.passed).length
  const safetyFailed = results.some((r) => r.safety && r.passed === false)
  const ready = tests.length > 0 && goLiveReady(results)
  const lastAt = tests
    .map((t) => t.last?.at ?? '')
    .sort()
    .at(-1)
  const status = !tests.length
    ? 'No tests yet'
    : safetyFailed
      ? 'A must-pass test failed'
      : ran.length
        ? `${passing} of ${ran.length} pass`
        : 'Not run yet'
  const openTest = tests.find((t) => t.id === open)

  return (
    <section aria-label={agent.name}>
      <div className="flex items-center gap-3 px-3.5 py-2.5">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-3 text-start"
        >
          <ChevronRight
            className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', expanded && 'rotate-90')}
          />
          <AgentAvatar agentKey={agent.id} icon={agent.icon} />
          <span className="min-w-0 truncate font-medium text-foreground">{agent.name}</span>
          <span
            className={cn(
              'shrink-0 text-xs tabular-nums',
              safetyFailed || (ran.length > 0 && passing / ran.length < GO_LIVE_PASS_RATE)
                ? 'text-destructive'
                : ready
                  ? 'text-success'
                  : 'text-muted-foreground',
            )}
          >
            {status}
          </span>
          {lastAt && (
            <span className="ms-auto shrink-0 text-xs text-muted-foreground max-sm:hidden">
              {formatDistanceToNowStrict(new Date(lastAt), { addSuffix: true })}
            </span>
          )}
        </button>
        {canEdit && tests.length > 0 && (
          <Button size="sm" variant="ghost" disabled={run.isPending} onClick={() => run.mutate(undefined)}>
            {run.isPending ? <Spinner data-icon="inline-start" /> : <Play data-icon="inline-start" />}
            Run
          </Button>
        )}
      </div>
      {expanded && (
        <div className="flex flex-col gap-2 px-3.5 pb-3 ps-10">
          {TEST_SOURCES.map((s) => {
            const mine = tests.filter((t) => t.source === s.id)
            if (!mine.length)
              return (
                s.id === 'pack' &&
                canEdit && (
                  <Button
                    key={s.id}
                    size="sm"
                    variant="ghost"
                    className="self-start"
                    disabled={pack.isPending}
                    onClick={() => pack.mutate()}
                  >
                    <ShieldCheck data-icon="inline-start" />
                    Add ready-made tests
                  </Button>
                )
              )
            return (
              <div key={s.id} className="flex items-center gap-3 max-sm:flex-wrap">
                <span className="w-28 shrink-0 text-xs text-muted-foreground">{s.label}</span>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                  {mine.map((t) => (
                    <Square key={t.id} test={t} running={run.isPending} onOpen={() => setOpen(t.id)} />
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}
      <Sheet open={!!openTest} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 text-[13px] sm:max-w-md">
          {openTest && (
            <>
              <SheetHeader className="border-b p-5">
                <SheetTitle className="pe-8 text-[15px]">{openTest.name}</SheetTitle>
                <SheetDescription>
                  {TEST_SOURCES.find((s) => s.id === openTest.source)?.label}
                  {openTest.safety && ' · must pass'}
                </SheetDescription>
              </SheetHeader>
              <div className="flex flex-1 flex-col overflow-y-auto p-5">
                <TestFields test={openTest} />
              </div>
              {canEdit && (
                <SheetFooter className="flex-row justify-end gap-2 border-t p-4">
                  <DeleteTest test={openTest} onDone={() => setOpen(null)} />
                  <RunTest test={openTest} variant="default" label="Run this one" />
                </SheetFooter>
              )}
            </>
          )}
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

/** A test opened: what a good reply must do, the customer, its reply, and why it failed. */
export function TestFields({ test }: { test: TestChat }) {
  const last = test.last
  return (
    <div className="flex flex-col gap-5">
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
            <span dir="auto" className="whitespace-pre-wrap">
              {last.reply || 'No reply: the checks stopped it.'}
            </span>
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
  )
}

/** Runs one test again. */
export function RunTest({
  test,
  label = 'Run',
  variant = 'outline',
}: {
  test: TestChat
  label?: string
  variant?: 'default' | 'outline'
}) {
  const queryClient = useQueryClient()
  const run = useMutation({
    mutationFn: () => runTests({ test: test.id }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: TESTS_KEY }),
    onError: (err) => toast.error(err.message),
  })
  return (
    <Button size="sm" variant={variant} disabled={run.isPending} onClick={() => run.mutate()}>
      {run.isPending ? <Spinner data-icon="inline-start" /> : <Play data-icon="inline-start" />}
      {label}
    </Button>
  )
}

export function DeleteTest({ test, onDone }: { test: TestChat; onDone?: () => void }) {
  const queryClient = useQueryClient()
  const remove = useMutation({
    mutationFn: () => deleteTestChat(test.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: TESTS_KEY })
      onDone?.()
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => remove.mutate()}>
      Delete
    </Button>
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
