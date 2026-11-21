import { newAgentForm } from '@omni/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { agentsQuery, createAgent } from '@/lib/api'

/** "+ New agent": one that talks to customers about its topics, or a helper that works for the team. */
export function NewAgentButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Plus data-icon="inline-start" />
        New agent
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          {open && <NewAgentForm onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  )
}

type Kind = 'customer' | 'owner'

const KINDS: { id: Kind; label: string; note: string }[] = [
  { id: 'customer', label: 'Talks to customers', note: 'Takes chats about its topics, like returns or order tracking' },
  { id: 'owner', label: 'Works for you', note: 'Runs routines and answers your team, never customers' },
]

/** Per kind: what the form asks, in examples for that kind of agent. */
const COPY: Record<Kind, { name: string; job: string; how: string; description: string }> = {
  customer: {
    name: 'e.g. Returns',
    job: 'e.g. Handles returns and exchanges',
    how: 'e.g. Offer an exchange first. Ask for the order number and a photo before starting a return.',
    description: 'It starts as a draft. Put it live when it’s ready.',
  },
  owner: {
    name: 'e.g. Stock checker',
    job: 'e.g. Watches stock and drafts supplier orders',
    how: 'e.g. Flag anything under 5 pieces, group by supplier, show money in NPR',
    description: 'Give it routines or chat with it.',
  },
}

function NewAgentForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const create = useMutation({
    mutationFn: createAgent,
    onSuccess: async ({ id }) => {
      await queryClient.invalidateQueries({ queryKey: agentsQuery.queryKey })
      onDone()
      void navigate({ to: '/agents/$agentId', params: { agentId: id } })
    },
  })
  const form = useAppForm({
    defaultValues: { kind: 'customer' as Kind, name: '', job: '', topics: '', instructions: '' },
    validators: { onChange: newAgentForm },
    onSubmit: ({ value }) => create.mutateAsync(value),
  })
  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5">
        <DialogHeader>
          <DialogTitle>New agent</DialogTitle>
        </DialogHeader>
        <form.Subscribe selector={(s) => s.values.kind}>
          {(kind) => (
            <>
              <RadioGroup
                value={kind}
                onValueChange={(v) => form.setFieldValue('kind', v as Kind)}
                className="grid gap-2 sm:grid-cols-2"
                aria-label="Kind of agent"
              >
                {KINDS.map((o) => (
                  <label
                    key={o.id}
                    htmlFor={`kind-${o.id}`}
                    className="flex cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 transition-colors hover:bg-accent/60 has-[[data-state=checked]]:border-primary/60 has-[[data-state=checked]]:bg-primary/[0.04]"
                  >
                    <RadioGroupItem id={`kind-${o.id}`} value={o.id} className="mt-0.5" />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-[13px] font-medium">{o.label}</span>
                      <span className="text-xs text-muted-foreground">{o.note}</span>
                    </span>
                  </label>
                ))}
              </RadioGroup>
              <DialogDescription className="-mt-2">{COPY[kind].description}</DialogDescription>
              <form.AppField name="name">
                {(field) => <field.TextField label="Name" maxLength={40} placeholder={COPY[kind].name} />}
              </form.AppField>
              <form.AppField name="job">
                {(field) => <field.TextField label="What it does" maxLength={160} placeholder={COPY[kind].job} />}
              </form.AppField>
              {kind === 'customer' && (
                <form.AppField name="topics">
                  {(field) => (
                    <field.TextareaField
                      label="When it steps in"
                      maxLength={500}
                      rows={2}
                      placeholder="e.g. Returns, exchanges, wrong size or a damaged item"
                    />
                  )}
                </form.AppField>
              )}
              <form.AppField name="instructions">
                {(field) => <field.MarkdownField label="How it should work" minRows={8} placeholder={COPY[kind].how} />}
              </form.AppField>
            </>
          )}
        </form.Subscribe>
        <form.FormError error={create.error} />
        <DialogFooter>
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton size="sm">Create agent</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
