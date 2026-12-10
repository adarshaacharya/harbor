import { type AgentFileRead, CUSTOMER_TOOL_GROUPS } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Spinner } from '@/components/ui/spinner'
import { FlagList, Marked, Part, TestList, useFileImport } from '@/features/settings/playbooks/skill-file'
import { agentFileFlags, agentsQuery, importAgent, playbooksQuery, readAgentFile, testChatsQuery } from '@/lib/api'

/**
 * Adding a customer agent from a file (another shop's, or a Mastra agent folder's words): "Add from file" or a file
 * dropped on the list, then a check of what it says and the tools it asks for, added as a draft.
 */
export function useAgentFile() {
  const file = useFileImport(readAgentFile, 'agent')
  const element = (
    <>
      {file.picker}
      <CheckAgentFile read={file.read} onClose={file.close} />
    </>
  )
  return { button: file.button, drop: file.drop, choose: file.choose, element }
}

const lines = (items: string[], numbered = false) =>
  items.map((l, i) => `${numbered ? `${i + 1}.` : '•'} ${l}`).join('\n')

/** What an agent file says, the tools it asks for and its skills, before it's added as a draft. */
function CheckAgentFile({ read, onClose }: { read: AgentFileRead | null; onClose: () => void }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const add = useMutation({
    mutationFn: () => {
      if (!read) throw new Error('No file')
      return importAgent({ fileName: read.fileName, agent: read.agent })
    },
    onSuccess: async ({ id }) => {
      await Promise.all(
        [agentsQuery, playbooksQuery, testChatsQuery].map((q) =>
          queryClient.invalidateQueries({ queryKey: q.queryKey }),
        ),
      )
      onClose()
      toast.success(`Added “${read?.name}” as a draft`)
      void navigate({ to: '/agents/$agentId', params: { agentId: id } })
    },
    onError: (err) => toast.error(err.message),
  })
  // Guesses and links come with the file; the AI's look at all its words follows (one cheap call).
  const checked = useQuery({
    queryKey: ['agent-file-flags', read?.fileName, read?.agent],
    queryFn: () => agentFileFlags((read as AgentFileRead).agent),
    enabled: read !== null,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
  const flags = [...(read?.flags ?? []), ...(checked.data?.flags ?? [])]
  const quotes = flags.map((f) => f.quote)
  const agent = read?.agent
  const tools = CUSTOMER_TOOL_GROUPS.filter((g) => agent?.toolGroups.includes(g.id))
  const mark = (text: string) => <Marked text={text} quotes={quotes} />
  return (
    <Sheet open={read !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 text-[13px] sm:max-w-lg">
        <SheetHeader className="border-b px-4 py-3.5">
          <SheetTitle>Add “{read?.name}”?</SheetTitle>
          <SheetDescription className="font-mono text-xs">{read?.fileName}</SheetDescription>
        </SheetHeader>
        {agent && read && (
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto px-4 py-4">
            {agent.job && <p className="text-muted-foreground">{mark(agent.job)}</p>}
            <Part label="When it steps in">{mark(agent.topics)}</Part>
            {agent.steps.length > 0 && <Part label="Steps">{mark(lines(agent.steps, true))}</Part>}
            {agent.neverRules.length > 0 && <Part label="Never">{mark(lines(agent.neverRules))}</Part>}
            {agent.handOver.length > 0 && <Part label="Hand to the team when">{mark(lines(agent.handOver))}</Part>}
            <Section label="Tools it can use">
              {tools.length === 0 ? (
                <p className="text-muted-foreground">None: it can only talk.</p>
              ) : (
                tools.map((g) => (
                  <div key={g.id} className="flex items-baseline gap-2 border-t py-1.5 first:border-t-0">
                    <span className="text-foreground">{g.label}</span>
                    {g.changes && (
                      <span className="rounded-[5px] bg-warning/10 px-1.5 text-[11px] font-medium text-warning">
                        Changes things
                      </span>
                    )}
                    <span className="ms-auto min-w-0 truncate text-xs text-muted-foreground">{g.detail}</span>
                  </div>
                ))
              )}
            </Section>
            {agent.skills.length > 0 && (
              <Section label={`Skills · ${agent.skills.length}`}>
                {agent.skills.map((s) => (
                  <details key={s.name} className="border-t py-1.5 first:border-t-0">
                    <summary className="cursor-pointer text-foreground">
                      {s.name} <span className="text-muted-foreground">· {s.trigger}</span>
                    </summary>
                    <div className="mt-1.5 rounded-lg border px-3 py-2 whitespace-pre-wrap text-foreground">
                      {mark(s.instructions)}
                    </div>
                  </details>
                ))}
              </Section>
            )}
            <FlagList flags={flags} checking={checked.isPending} />
            <TestList
              tests={[...agent.tests, ...agent.skills.flatMap((s) => s.tests)]}
              none="None. Add some before it goes live."
            />
            {read.leftOut.length > 0 && <p className="text-muted-foreground">Left out: {read.leftOut.join(' · ')}.</p>}
          </div>
        )}
        <SheetFooter className="flex-row items-center gap-2 border-t px-4 py-3">
          <span className="me-auto text-xs text-muted-foreground">Added as a draft. Live once its tests pass.</span>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={add.isPending || !read} onClick={() => add.mutate()}>
            {add.isPending && <Spinner />}
            Add agent
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label.replace(/ ·.*/, '')} className="flex flex-col">
      <h3 className="pb-1 font-mono text-[10.5px] tracking-wide text-faint-foreground uppercase">{label}</h3>
      {children}
    </section>
  )
}
