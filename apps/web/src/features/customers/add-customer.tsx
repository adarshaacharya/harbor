import { createContactBody } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { z } from 'zod'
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
import { FieldGroup } from '@/components/ui/field'
import { createContact } from '@/lib/api'

// The server's rules; labels are typed as one comma-separated line.
const customerForm = z.object({
  name: createContactBody.shape.name,
  phone: createContactBody.shape.phone.unwrap(),
  email: createContactBody.shape.email.options[0].unwrap().or(z.literal('')),
  labels: z.string(),
})

export function AddCustomerDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">{open && <AddForm onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  )
}

function AddForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: createContact,
    onSuccess: (_, body) => {
      toast.success(`Added ${body.name}`)
      void queryClient.invalidateQueries({ queryKey: ['contacts'] })
      onDone()
    },
    onError: (err) => toast.error(err.message),
  })
  const form = useAppForm({
    defaultValues: { name: '', phone: '', email: '', labels: '' },
    validators: { onChange: customerForm },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        name: value.name.trim(),
        phone: value.phone.trim() || undefined,
        email: value.email.trim(),
        labels: value.labels
          .split(',')
          .map((l) => l.trim().toLowerCase())
          .filter(Boolean),
      }),
  })

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-6">
        <DialogHeader>
          <DialogTitle>Add customer</DialogTitle>
          <DialogDescription>With a WhatsApp number they can get broadcasts.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <form.AppField name="name">
            {(field) => <field.TextField label="Name" required maxLength={200} />}
          </form.AppField>
          <form.AppField name="phone">
            {(field) => (
              <field.TextField
                label="WhatsApp number"
                type="tel"
                placeholder="With country code, e.g. +1 555 123 4567"
                description="With the country code."
              />
            )}
          </form.AppField>
          <form.AppField name="email">
            {(field) => (
              <field.TextField
                label={
                  <>
                    Email <span className="font-normal text-faint-foreground">· optional</span>
                  </>
                }
                type="email"
              />
            )}
          </form.AppField>
          <form.AppField name="labels">
            {(field) => (
              <field.TextField
                label={
                  <>
                    Labels <span className="font-normal text-faint-foreground">· optional</span>
                  </>
                }
                placeholder="vip, wholesale"
                description="Separate with commas."
              />
            )}
          </form.AppField>
        </FieldGroup>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton>Add customer</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
