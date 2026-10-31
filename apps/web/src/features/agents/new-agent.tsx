import { createAgentBody } from '@omni/shared'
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
import { agentsQuery, createAgent } from '@/lib/api'

/** "+ New agent": a helper that works for the team, run by Autopilot jobs or a chat with it. */
export function NewAgentButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Plus data-icon="inline-start" />
        New agent
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">{open && <NewAgentForm onDone={() => setOpen(false)} />}</DialogContent>
      </Dialog>
    </>
  )
}

// The server's rules, with every field filled in by the form.
const newAgentForm = createAgentBody.required()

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
    defaultValues: { name: '', job: '', instructions: '' },
    validators: { onChange: newAgentForm },
    onSubmit: ({ value }) => create.mutateAsync(value),
  })
  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5">
        <DialogHeader>
          <DialogTitle>New agent</DialogTitle>
          <DialogDescription>
            It works for your team, never with customers. Give it jobs in Autopilot or chat with it.
          </DialogDescription>
        </DialogHeader>
        <form.AppField name="name">
          {(field) => <field.TextField label="Name" maxLength={40} placeholder="e.g. Stock checker" />}
        </form.AppField>
        <form.AppField name="job">
          {(field) => (
            <field.TextField
              label="What it does"
              maxLength={160}
              placeholder="e.g. Watches stock and drafts supplier orders"
            />
          )}
        </form.AppField>
        <form.AppField name="instructions">
          {(field) => (
            <field.TextareaField
              label="How it should work"
              rows={4}
              maxLength={8000}
              placeholder={'Flag anything under 5 pieces.\nGroup by supplier.\nShow money in NPR.'}
            />
          )}
        </form.AppField>
        <form.FormError error={create.error} />
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton>Create agent</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
