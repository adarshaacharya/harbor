import { type AgentFile, type AgentFileRead, agentFile, CUSTOMER_TOOL_GROUPS } from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { FormDialogBody, FormDialogFooter, FormDialogHeader } from '@/components/ui/form-dialog'
import {
  FileDialog,
  type FileImport,
  FileLine,
  FlagList,
  Marked,
  Part,
  SkillExtras,
  SkillNote,
  SkillRow,
  skillErrors,
  skillHasError,
  skillPicks,
  TestList,
  useFileImport,
} from '@/features/settings/playbooks/skill-file'
import { agentFileFlags, agentsQuery, importAgent, playbooksQuery, readAgentFile, testChatsQuery } from '@/lib/api'
import { stepsOf } from './new-agent'

/** Adding a customer agent from a file (another shop's, or a Mastra agent folder's words), checked first. */
export function useAgentFile() {
  return useFileImport(readAgentFile, 'agent', { 'application/zip': ['.zip'] })
}

export function AgentFileDialog({
  open,
  onOpenChange,
  file,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  file: FileImport<AgentFileRead>
}) {
  return (
    <FileDialog
      open={open}
      onOpenChange={onOpenChange}
      file={file}
      what="agent"
      hint="A .zip downloaded from an agent’s page. Up to 1 MB."
      review={(read, back, cancel) => (
        <CheckAgentFile
          read={read}
          onBack={back}
          onCancel={cancel}
          onDone={() => {
            onOpenChange(false)
            file.reset()
          }}
        />
      )}
    />
  )
}

const lines = (items: string[]) => items.map((l) => `• ${l}`).join('\n')

const agentWords = agentFile.pick({ name: true, job: true, topics: true, steps: true })
const numbered = (steps: string[]) => steps.map((s, i) => `${i + 1}. ${s}`).join('\n')

/** What an agent file says, the tools it asks for and its skills, editable, before it's added as a draft. */
function CheckAgentFile({
  read,
  onBack,
  onCancel,
  onDone,
}: {
  read: AgentFileRead
  onBack: () => void
  onCancel: () => void
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const agent = read.agent
  const [openAt, setOpenAt] = useState<number | null>(null)
  const add = useMutation({
    mutationFn: (words: Pick<AgentFile, 'name' | 'job' | 'topics' | 'steps' | 'skills'>) =>
      importAgent({ fileName: read.fileName, agent: { ...agent, ...words } }),
    onSuccess: async ({ id }, words) => {
      await Promise.all(
        [agentsQuery, playbooksQuery, testChatsQuery].map((q) =>
          queryClient.invalidateQueries({ queryKey: q.queryKey }),
        ),
      )
      onDone()
      toast.success(`Added “${words.name}” as a draft`)
      void navigate({ to: '/agents/$agentId', params: { agentId: id } })
    },
  })
  const form = useAppForm({
    defaultValues: {
      name: read.name,
      job: agent.job,
      topics: agent.topics,
      how: numbered(agent.steps),
      skills: skillPicks(
        agent.skills,
        agent.skills.map((s) => s.name),
      ),
    },
    validators: {
      // The server's rules, with "How it works" read as its steps, and each ticked skill's words.
      onChange: ({ value }) => {
        const { how, skills, ...rest } = value
        const r = agentWords.safeParse({ ...rest, steps: stepsOf(how) })
        const fields = {
          ...Object.fromEntries(
            (r.error?.issues ?? []).map((i) => [i.path[0] === 'steps' ? 'how' : String(i.path[0] ?? ''), i.message]),
          ),
          ...skillErrors(skills),
        }
        return Object.keys(fields).length ? { fields } : undefined
      },
    },
    onSubmit: ({ value: { how, skills, ...rest } }) =>
      add.mutateAsync({
        ...rest,
        steps: stepsOf(how),
        skills: agent.skills.flatMap((s, i) => {
          const v = skills[i]
          return v?.pick ? [{ ...s, name: v.name, trigger: v.trigger, instructions: v.instructions }] : []
        }),
      }),
  })
  // Guesses and links come with the file; the AI's look at all its words follows (one cheap call).
  const checked = useQuery({
    queryKey: ['agent-file-flags', read.fileName, read.agent],
    queryFn: () => agentFileFlags(read.agent),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
  const flags = [...read.flags, ...(checked.data?.flags ?? [])]
  const quotes = flags.map((f) => f.quote)
  const tools = CUSTOMER_TOOL_GROUPS.filter((g) => agent.toolGroups.includes(g.id))
  const picks = useStore(form.store, (s) => s.values.skills)
  const meta = useStore(form.store, (s) => s.fieldMeta)
  const kept = agent.skills.filter((_, i) => picks[i]?.pick)
  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex min-h-0 flex-1 flex-col">
        <FormDialogHeader title={`Add “${read.name}”?`}>
          <FileLine name={read.fileName} onBack={onBack} />
        </FormDialogHeader>
        <FormDialogBody>
          <FlagList flags={flags} checking={checked.isPending} />
          <form.AppField name="name">{(field) => <field.TextField label="Name" maxLength={40} />}</form.AppField>
          <form.AppField name="job">
            {(field) => <field.TextField label="What it does" maxLength={160} />}
          </form.AppField>
          <form.AppField name="topics">
            {(field) => <field.TextareaField label="When it steps in" maxLength={500} rows={2} />}
          </form.AppField>
          <form.AppField name="how">
            {(field) => <field.MarkdownField label="How it works" description="One step per line." minRows={6} />}
          </form.AppField>
          {agent.neverRules.length > 0 && (
            <Part label="Never">
              <Marked text={lines(agent.neverRules)} quotes={quotes} />
            </Part>
          )}
          {agent.handOver.length > 0 && (
            <Part label="Hand to the team when">
              <Marked text={lines(agent.handOver)} quotes={quotes} />
            </Part>
          )}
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
            <Section label={`Skills · ${kept.length} of ${agent.skills.length}`}>
              <ul aria-label="Its skills" className="flex flex-col divide-y rounded-[10px] border">
                {agent.skills.map((s, i) => (
                  <form.Field
                    // biome-ignore lint/suspicious/noArrayIndexKey: the file's skills never change order, and two may share a name
                    key={i}
                    name={`skills[${i}].pick`}
                  >
                    {(field) => (
                      <SkillRow
                        name={picks[i]?.name || s.name}
                        trigger={picks[i]?.trigger ?? ''}
                        checked={field.state.value}
                        onCheckedChange={field.handleChange}
                        open={openAt === i}
                        onToggle={() => setOpenAt(openAt === i ? null : i)}
                        note={<SkillNote error={skillHasError(meta, i)} />}
                      >
                        <form.AppField name={`skills[${i}].name`}>
                          {(f) => <f.TextField label="Name" maxLength={80} />}
                        </form.AppField>
                        <form.AppField name={`skills[${i}].trigger`}>
                          {(f) => <f.TextareaField label="When" maxLength={500} rows={2} />}
                        </form.AppField>
                        <form.AppField name={`skills[${i}].instructions`}>
                          {(f) => <f.MarkdownField label="Do" minRows={6} />}
                        </form.AppField>
                        <SkillExtras skill={s} quotes={quotes} />
                      </SkillRow>
                    )}
                  </form.Field>
                ))}
              </ul>
            </Section>
          )}
          <TestList
            tests={[...agent.tests, ...kept.flatMap((s) => s.tests)]}
            none="None. Add some before it goes live."
          />
          {read.leftOut.length > 0 && <p className="text-muted-foreground">Left out: {read.leftOut.join(' · ')}.</p>}
          <form.FormError error={add.error} />
        </FormDialogBody>
        <FormDialogFooter>
          <p className="me-auto text-xs text-muted-foreground">Added as a draft. Live once its tests pass.</p>
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <form.SubmitButton>Add agent</form.SubmitButton>
        </FormDialogFooter>
      </form>
    </form.AppForm>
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
