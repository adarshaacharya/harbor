import { type ApplySetupBody, type SetupAnswers, type SetupProposal, setupAnswersBody } from '@harbor/shared'
import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query'
import { Lightbulb } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { submitWith, useAppForm } from '@/components/form'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { applySetup, proposeSetup } from '@/lib/api'
import { cn } from '@/lib/utils'

const TONE_LABEL = { friendly: 'Friendly', professional: 'Professional', casual: 'Casual' } as const

/** What the owner keeps from a proposal: text they may have edited, and the skills and jobs ticked. */
export type SetupChoice = {
  tone: boolean
  instructions: string
  avoid: string
  skills: boolean[]
  jobs: Record<string, boolean>
}

export const choiceFrom = (p: SetupProposal): SetupChoice => ({
  tone: true,
  instructions: p.instructions,
  avoid: p.avoid,
  skills: p.skills.map(() => true),
  jobs: Object.fromEntries(p.jobs.map((j) => [j.templateKey, j.picked])),
})

const bodyFrom = (p: SetupProposal, c: SetupChoice): ApplySetupBody => ({
  tone: c.tone ? p.tone : undefined,
  instructions: c.instructions.trim() || undefined,
  avoid: c.avoid.trim() || undefined,
  skills: p.skills.filter((_, i) => c.skills[i]),
  jobs: p.jobs.filter((j) => c.jobs[j.templateKey]).map((j) => j.templateKey),
})

/** How many suggestions are kept, for the "Add 5" button. */
export const keptCount = (c: SetupChoice) =>
  (c.tone ? 1 : 0) +
  (c.instructions.trim() ? 1 : 0) +
  (c.avoid.trim() ? 1 : 0) +
  c.skills.filter(Boolean).length +
  Object.values(c.jobs).filter(Boolean).length

/** Adds what was kept; everything it touches is refreshed. */
export function useApplySetup(onDone: () => void) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ proposal, choice }: { proposal: SetupProposal; choice: SetupChoice }) =>
      applySetup(bodyFrom(proposal, choice)),
    onSuccess: async () => {
      await queryClient.invalidateQueries()
      onDone()
    },
    onError: (err) => toast.error(err.message),
  })
}

const PROPOSING = ['setup-propose']
/** True while the setup agent is thinking, so Suggest can't be pressed twice. */
export const useProposing = () => useIsMutating({ mutationKey: PROPOSING }) > 0

/** The setup agent's three questions. Submitting asks it for suggestions. */
export function SetupQuestions({ formId, onProposal }: { formId: string; onProposal: (p: SetupProposal) => void }) {
  const propose = useMutation({ mutationKey: PROPOSING, mutationFn: proposeSetup, onSuccess: onProposal })
  const form = useAppForm({
    defaultValues: { sell: '', sound: '', busy: '' } as SetupAnswers,
    validators: { onChange: setupAnswersBody },
    onSubmit: ({ value }) => propose.mutateAsync(value),
  })
  return (
    <form.AppForm>
      <form id={formId} onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5">
        <form.AppField name="sell">
          {(field) => (
            <field.TextareaField
              label="What do you sell, and who buys?"
              rows={2}
              maxLength={600}
              placeholder="Handmade clothes for women, mostly bought as gifts, delivered nationwide"
            />
          )}
        </form.AppField>
        <form.AppField name="sound">
          {(field) => (
            <field.TextareaField
              label="How should the AI sound?"
              rows={2}
              maxLength={400}
              placeholder="Warm, like my staff in the shop, in the customer’s language."
            />
          )}
        </form.AppField>
        <form.AppField name="busy">
          {(field) => (
            <field.TextareaField
              label="What takes most of your time?"
              rows={2}
              maxLength={600}
              placeholder="Size questions, and chasing cash on delivery orders"
            />
          )}
        </form.AppField>
        {propose.isPending && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner className="size-4" />
            Looking at your shop…
          </p>
        )}
        {propose.error && (
          <Alert variant="destructive">
            <AlertDescription>{propose.error.message}</AlertDescription>
          </Alert>
        )}
      </form>
    </form.AppForm>
  )
}

/** The suggestions as a checklist; text ones can be edited before adding. */
export function SetupChoices({
  proposal,
  choice,
  onChange,
}: {
  proposal: SetupProposal
  choice: SetupChoice
  onChange: (c: SetupChoice) => void
}) {
  return (
    <div className="flex flex-col gap-6">
      <Section title="Shop assistant">
        <Row
          checked={choice.tone}
          onChange={(tone) => onChange({ ...choice, tone })}
          title={`Sounds ${TONE_LABEL[proposal.tone].toLowerCase()}`}
        />
        {proposal.instructions && (
          <TextRow
            label="Instructions"
            value={choice.instructions}
            onChange={(instructions) => onChange({ ...choice, instructions })}
          />
        )}
        {proposal.avoid && (
          <TextRow
            label="Avoid, or hand to you"
            value={choice.avoid}
            onChange={(avoid) => onChange({ ...choice, avoid })}
          />
        )}
      </Section>
      {proposal.skills.length > 0 && (
        <Section title="Skills">
          {proposal.skills.map((s, i) => (
            <Row
              key={s.name}
              checked={choice.skills[i] ?? false}
              onChange={(on) => onChange({ ...choice, skills: choice.skills.map((v, j) => (j === i ? on : v)) })}
              title={s.name}
              desc={s.trigger}
              detail={s.instructions}
            />
          ))}
        </Section>
      )}
      {proposal.jobs.length > 0 && (
        <Section title="Routines">
          {proposal.jobs.map((j) => (
            <Row
              key={j.templateKey}
              checked={choice.jobs[j.templateKey] ?? false}
              onChange={(on) => onChange({ ...choice, jobs: { ...choice.jobs, [j.templateKey]: on } })}
              title={j.name}
              desc={j.messagesCustomers ? `${j.what} Messages customers, so it's off until you tick it.` : j.what}
            />
          ))}
        </Section>
      )}
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-[13px] font-medium text-muted-foreground">{title}</h2>
      <div className="divide-y overflow-hidden rounded-xl border">{children}</div>
    </section>
  )
}

function Row({
  checked,
  onChange,
  title,
  desc,
  detail,
}: {
  checked: boolean
  onChange: (on: boolean) => void
  title: string
  desc?: string
  detail?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex gap-3 px-4 py-3">
      <Checkbox checked={checked} onCheckedChange={(v) => onChange(v === true)} aria-label={title} className="mt-0.5" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn('text-sm font-medium', !checked && 'text-muted-foreground')}>{title}</span>
        {desc && <span className="text-[13px] text-muted-foreground">{desc}</span>}
        {detail && (
          <>
            <button
              type="button"
              onClick={() => setOpen(!open)}
              className="self-start text-[13px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            >
              {open ? 'Hide steps' : 'Show steps'}
            </button>
            {open && <p className="mt-1 text-[13px] whitespace-pre-wrap">{detail}</p>}
          </>
        )}
      </div>
    </div>
  )
}

/** Suggested text the owner keeps by leaving it, or drops by clearing it. */
function TextRow({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5 px-4 py-3">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} rows={3} className="text-[13px]" />
    </div>
  )
}

/** "Suggest setup" on Agents: the same questions and suggestions as setup, any time later. */
export function SuggestSetupButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} aria-label="Suggest setup">
        <Lightbulb data-icon="inline-start" />
        <span className="max-md:hidden">Suggest setup</span>
      </Button>
      <SuggestSetupDialog open={open} onOpenChange={setOpen} />
    </>
  )
}

/** The Suggest setup questions in a dialog: from Agents, and from Home's "Finish setup" card. */
export function SuggestSetupDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        {open && <SuggestSetup onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function SuggestSetup({ onDone }: { onDone: () => void }) {
  const [proposal, setProposal] = useState<SetupProposal | null>(null)
  const [choice, setChoice] = useState<SetupChoice | null>(null)
  const proposing = useProposing()
  const apply = useApplySetup(() => {
    toast.success('Added')
    onDone()
  })
  return (
    <div className="flex flex-col gap-5">
      <DialogHeader>
        <DialogTitle>Suggest setup</DialogTitle>
        <DialogDescription>
          {proposal
            ? 'Untick what you don’t want. You can change all of it later.'
            : 'Three questions, then pick what to add.'}
        </DialogDescription>
      </DialogHeader>
      {proposal && choice ? (
        <SetupChoices proposal={proposal} choice={choice} onChange={setChoice} />
      ) : (
        <SetupQuestions
          formId="suggest-setup"
          onProposal={(p) => {
            setProposal(p)
            setChoice(choiceFrom(p))
          }}
        />
      )}
      <DialogFooter>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        {proposal && choice ? (
          <Button
            disabled={keptCount(choice) === 0 || apply.isPending}
            onClick={() => apply.mutate({ proposal, choice })}
          >
            {apply.isPending && <Spinner data-icon="inline-start" />}
            Add {keptCount(choice)}
          </Button>
        ) : (
          <Button type="submit" form="suggest-setup" disabled={proposing}>
            {proposing && <Spinner data-icon="inline-start" />}
            Suggest
          </Button>
        )}
      </DialogFooter>
    </div>
  )
}
