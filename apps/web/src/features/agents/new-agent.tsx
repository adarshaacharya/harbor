import { AGENT_ICONS, type AgentIcon as AgentIconName, MAX_AGENT_STEPS, newAgentForm } from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { Bot, Briefcase, Check, FileText, MessagesSquare, Plus, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { AgentIcon, IconTile } from '@/components/agents/agent-avatar'
import { StepsEditor } from '@/components/agents/steps-editor'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import {
  FormDialogBody,
  FormDialogContent,
  FormDialogFooter,
  FormDialogHeader,
  FormDialogSection,
} from '@/components/ui/form-dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import { agentsQuery, createAgent, startAgentBuild } from '@/lib/api'
import { cn } from '@/lib/utils'

type Kind = 'customer' | 'owner'

const KINDS: { id: Kind; label: string; note: string; Icon: typeof Bot }[] = [
  {
    id: 'customer',
    label: 'Talks to customers',
    note: 'Takes chats about its topics, like returns or sizes.',
    Icon: MessagesSquare,
  },
  {
    id: 'owner',
    label: 'Works for you',
    note: 'Runs routines and answers your team, never customers.',
    Icon: Briefcase,
  },
]

/** A starting point: fills the form, which the owner then changes. */
type Template = { title: string; icon: AgentIconName; job: string; topics?: string; how: string }

const TEMPLATES: Record<Kind, Template[]> = {
  customer: [
    {
      title: 'Returns',
      icon: 'undo',
      job: 'Handles returns and exchanges',
      topics: 'Returns, exchanges, a wrong size or a damaged item',
      how: '1. Ask for a photo when something arrived damaged.\n2. Offer another size first.\n3. Never promise when a refund lands.',
    },
    {
      title: 'Size help',
      icon: 'ruler',
      job: 'Helps customers pick the right size',
      topics: 'Sizes, fit and the size chart',
      how: '1. Ask their usual size or height first.\n2. Answer from our size chart.\n3. Say which sizes run bigger.',
    },
    {
      title: 'Order tracking',
      icon: 'truck',
      job: 'Tells customers where their order is',
      topics: 'Where an order is, delivery time and tracking',
      how: '1. Share the tracking link and when it arrives.\n2. Say sorry once if it is late.\n3. Hand very late orders to me.',
    },
    {
      title: 'Wholesale',
      icon: 'package',
      job: 'Answers shops that want to buy in bulk',
      topics: 'Wholesale, bulk orders and reselling',
      how: '1. Ask how many pieces and which products.\n2. Hand them to me with a summary.\n3. Never quote a bulk price yourself.',
    },
  ],
  owner: [
    {
      title: 'Stock checker',
      icon: 'package',
      job: 'Watches stock and drafts supplier orders',
      how: '1. Each Monday, find sizes running low.\n2. Draft orders to the suppliers for me to approve.',
    },
    {
      title: 'Daily numbers',
      icon: 'coins',
      job: 'Sends yesterday’s numbers every morning',
      how: '1. Every morning, tell me yesterday’s sales and the orders waiting.\n2. Point out anything unusual.\n3. Keep it to five lines.',
    },
    {
      title: 'Post writer',
      icon: 'megaphone',
      job: 'Writes posts from new arrivals',
      how: '1. Write Facebook and Instagram posts from new arrivals.\n2. Use our voice.\n3. Wait for my approval before posting.',
    },
    {
      title: 'Reviews',
      icon: 'thumbs-up',
      job: 'Reads new reviews and flags unhappy ones',
      how: '1. Read new reviews.\n2. Thank happy customers.\n3. Tell me about unhappy ones, with what to do.',
    },
  ],
}

/** "How it works", written as Markdown, as the agent's steps: one per line or list item. */
export const stepsOf = (markdown: string) =>
  markdown
    .split('\n')
    .map((l) => l.replace(/^\s*(?:\d+[.)]|[-*•])\s+/, '').trim())
    .filter((l) => l.length >= 2)
    .slice(0, MAX_AGENT_STEPS)

/** Optional parts of a customer agent: hidden until added. */
const PARTS = {
  handOver: {
    title: 'Hand over when',
    add: 'Hand over',
    label: 'Reason',
    example: 'They want money back for something that isn’t damaged.',
  },
  neverRules: { title: 'Never', add: 'Never', label: 'Rule', example: 'Promise a delivery date.' },
} as const
type PartKey = keyof typeof PARTS

/**
 * New agent, in one wide dialog on the Agents page (Paperclip's hire dialog, Multica's identity section, Linear's
 * chips): first who it works with, then a template to start from, then its name, job and how it works in Markdown.
 * Create lands on its page; Build with AI hands the same words to the Architect.
 */
export function NewAgentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <FormDialogContent>{open && <NewAgent onClose={() => onOpenChange(false)} />}</FormDialogContent>
    </Dialog>
  )
}

function NewAgent({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [template, setTemplate] = useState<string | null>(null)
  const [opened, setOpened] = useState<Set<PartKey>>(new Set())
  const create = useMutation({
    mutationFn: createAgent,
    onSuccess: async ({ id }) => {
      await queryClient.invalidateQueries({ queryKey: agentsQuery.queryKey })
      onClose()
      void navigate({ to: '/agents/$agentId', params: { agentId: id } })
    },
  })
  const form = useAppForm({
    defaultValues: {
      kind: 'customer' as Kind,
      icon: 'bot' as AgentIconName,
      name: '',
      job: '',
      topics: '',
      how: '',
      handOver: [] as string[],
      neverRules: [] as string[],
    },
    validators: {
      // The server's rules, with "How it works" read as its steps.
      onChange: ({ value }) => {
        const { how, ...rest } = value
        const r = newAgentForm.safeParse({ ...rest, steps: stepsOf(how) })
        if (r.success) return undefined
        return {
          fields: Object.fromEntries(
            r.error.issues.map((i) => [i.path[0] === 'steps' ? 'how' : String(i.path[0] ?? ''), i.message]),
          ),
        }
      },
    },
    onSubmit: ({ value }) => {
      const customer = value.kind === 'customer'
      const keep = (k: PartKey) => (customer && opened.has(k) ? value[k].filter((l) => l.trim()) : [])
      const { how, ...rest } = value
      return create.mutateAsync({
        ...rest,
        topics: customer ? value.topics : '',
        steps: stepsOf(how),
        handOver: keep('handOver'),
        neverRules: keep('neverRules'),
      })
    },
  })
  const values = useStore(form.store, (s) => s.values)
  const { kind, icon } = values
  // Build with AI: the same words, handed to the Architect, which builds the agent from them.
  const prompt = [values.name, values.job, values.topics, values.how].filter((w) => w.trim()).join('\n')
  const build = useMutation({
    mutationFn: () => startAgentBuild(kind),
    onSuccess: ({ id }) => {
      onClose()
      void navigate({ to: '/agents/$agentId/build', params: { agentId: id }, search: { prompt } })
    },
    onError: (err) => toast.error(err.message),
  })
  const pick = (t: Template) => {
    if (template === t.title) return setTemplate(null)
    setTemplate(t.title)
    form.setFieldValue('icon', t.icon)
    form.setFieldValue('name', t.title)
    form.setFieldValue('job', t.job)
    form.setFieldValue('topics', t.topics ?? '')
    form.setFieldValue('how', t.how)
  }
  const setKind = (k: Kind) => {
    if (k === kind) return
    form.setFieldValue('kind', k)
    setTemplate(null)
  }
  const parts = Object.keys(PARTS) as PartKey[]

  return (
    <form.AppForm>
      <form
        onSubmit={submitWith(form)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            void form.handleSubmit()
          }
        }}
        noValidate
        className="flex min-h-0 flex-1 flex-col"
      >
        <FormDialogHeader
          title="New agent"
          description="Give it one job, in your words. You can change all of it later."
        />
        <FormDialogBody>
          <FormDialogSection title="Who does it work with?">
            <div role="radiogroup" aria-label="Kind of agent" className="grid gap-3 sm:grid-cols-2">
              {KINDS.map((k) => (
                <ChoiceCard
                  key={k.id}
                  on={kind === k.id}
                  onClick={() => setKind(k.id)}
                  icon={<k.Icon className="size-5" />}
                  title={k.label}
                  note={k.note}
                  size="lg"
                />
              ))}
            </div>
          </FormDialogSection>

          <FormDialogSection title="Start from a template" hint="It fills in the form. Or start blank.">
            <div role="radiogroup" aria-label="Template" className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {TEMPLATES[kind].map((t) => (
                <ChoiceCard
                  key={t.title}
                  on={template === t.title}
                  onClick={() => pick(t)}
                  icon={<AgentIcon name={t.icon} className="size-4" />}
                  title={t.title}
                  note={t.job}
                />
              ))}
            </div>
          </FormDialogSection>

          <FormDialogSection title="About it">
            <div className="flex items-start gap-3">
              <IconPicker value={icon} onChange={(v) => form.setFieldValue('icon', v)} />
              <form.AppField name="name">
                {(field) => (
                  <field.TextField
                    label="Name"
                    maxLength={40}
                    placeholder={kind === 'customer' ? 'e.g. Returns' : 'e.g. Stock checker'}
                    className="min-w-0 flex-1"
                  />
                )}
              </form.AppField>
            </div>
            <form.AppField name="job">
              {(field) => (
                <field.TextField
                  label="What it does"
                  maxLength={160}
                  placeholder={
                    kind === 'customer'
                      ? 'e.g. Handles returns and exchanges'
                      : 'e.g. Watches stock and drafts supplier orders'
                  }
                />
              )}
            </form.AppField>
            {kind === 'customer' && (
              <form.AppField name="topics">
                {(field) => (
                  <field.TextareaField
                    label="When it steps in"
                    maxLength={500}
                    rows={2}
                    placeholder="e.g. Returns, exchanges, a wrong size or a damaged item"
                  />
                )}
              </form.AppField>
            )}
          </FormDialogSection>

          <FormDialogSection title="How it works" hint="The steps it follows, one per line.">
            <form.AppField name="how">
              {(field) => (
                <field.MarkdownField
                  label="How it works"
                  className="[&>[data-slot=field-label]]:sr-only"
                  minRows={10}
                  placeholder={
                    kind === 'customer'
                      ? 'Ask for the order number, offer an exchange first, and hand it to me if they want money back.'
                      : 'Each Monday, check stock and draft supplier orders for me to approve.'
                  }
                />
              )}
            </form.AppField>
          </FormDialogSection>

          {kind === 'customer' &&
            parts
              .filter((k) => opened.has(k))
              .map((k) => (
                <FormDialogSection
                  key={k}
                  title={PARTS[k].title}
                  action={
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Remove ${PARTS[k].title}`}
                      onClick={() => {
                        form.setFieldValue(k, [])
                        setOpened((s) => {
                          const next = new Set(s)
                          next.delete(k)
                          return next
                        })
                      }}
                    >
                      <X />
                    </Button>
                  }
                >
                  <form.Field name={k}>
                    {(field) => (
                      <StepsEditor
                        label={PARTS[k].label}
                        numbered={false}
                        addLabel={`Add a ${PARTS[k].label.toLowerCase()}`}
                        value={field.state.value}
                        onChange={field.handleChange}
                        placeholder={`e.g. ${PARTS[k].example}`}
                      />
                    )}
                  </form.Field>
                </FormDialogSection>
              ))}
          {kind === 'customer' && parts.some((k) => !opened.has(k)) && (
            <div className="flex flex-wrap items-center gap-2">
              {parts
                .filter((k) => !opened.has(k))
                .map((k) => (
                  <Button
                    key={k}
                    type="button"
                    size="sm"
                    variant="outline"
                    className="rounded-full"
                    onClick={() => setOpened((s) => new Set(s).add(k))}
                  >
                    <Plus data-icon="inline-start" />
                    {PARTS[k].add}
                  </Button>
                ))}
            </div>
          )}
          <form.FormError error={create.error} />
        </FormDialogBody>
        <FormDialogFooter className="justify-between">
          <Button asChild variant="outline">
            <Link to="/agents/new/rules">
              <FileText data-icon="inline-start" />
              Bring your rules
            </Link>
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={prompt.trim().length < 10 || build.isPending}
              onClick={() => build.mutate()}
            >
              {build.isPending ? <Spinner data-icon="inline-start" /> : <Bot data-icon="inline-start" />}
              Build with AI
            </Button>
            <form.SubmitButton>Create agent</form.SubmitButton>
          </div>
        </FormDialogFooter>
      </form>
    </form.AppForm>
  )
}

/** A card to choose: who the agent works with, or a template. */
function ChoiceCard({
  on,
  onClick,
  icon,
  title,
  note,
  size = 'md',
}: {
  on: boolean
  onClick: () => void
  icon: ReactNode
  title: string
  note: string
  size?: 'md' | 'lg'
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a card that reads as one choice; a native radio can't hold its layout
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={cn(
        'relative flex items-start gap-3 rounded-xl border bg-background text-start transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        size === 'lg' ? 'p-4' : 'p-3',
        on ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:border-foreground/25 hover:bg-accent/40',
      )}
    >
      <span
        className={cn(
          'flex shrink-0 items-center justify-center rounded-lg border',
          size === 'lg' ? 'size-10' : 'size-8',
          on ? 'border-primary/30 bg-background text-primary' : 'bg-muted/50 text-foreground',
        )}
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5 pe-5">
        <span className={cn('font-semibold text-foreground', size === 'lg' ? 'text-sm' : 'text-[13px]')}>{title}</span>
        <span className="text-[13px] leading-snug text-muted-foreground">{note}</span>
      </span>
      {on && (
        <span className="absolute end-3 top-3 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Check className="size-3" />
        </span>
      )}
    </button>
  )
}

function IconPicker({ value, onChange }: { value: AgentIconName; onChange: (icon: AgentIconName) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Icon"
          className="mt-[calc(0.875rem*1.375+0.75rem)] shrink-0 rounded-[8px] transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <IconTile icon={value} size="lg" className="size-9" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        <div role="listbox" aria-label="Icons" className="grid grid-cols-7 gap-1">
          {AGENT_ICONS.map((i) => (
            <button
              key={i}
              type="button"
              role="option"
              aria-selected={i === value}
              aria-label={i.replace(/-/g, ' ')}
              onClick={() => {
                onChange(i)
                setOpen(false)
              }}
              className={cn(
                'flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground [&>svg]:size-4',
                i === value && 'bg-accent text-foreground ring-1 ring-border',
              )}
            >
              <AgentIcon name={i} />
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
