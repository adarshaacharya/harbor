import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { createContact } from '@/lib/api'

export function AddCustomerDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">{open && <AddForm onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  )
}

function AddForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [labels, setLabels] = useState('')
  const save = useMutation({
    mutationFn: () =>
      createContact({
        name: name.trim(),
        phone: phone.trim() || undefined,
        email: email.trim(),
        labels: labels
          .split(',')
          .map((l) => l.trim().toLowerCase())
          .filter(Boolean),
      }),
    onSuccess: () => {
      toast.success(`Added ${name.trim()}`)
      void queryClient.invalidateQueries({ queryKey: ['contacts'] })
      onDone()
    },
    onError: (err) => toast.error(err.message),
  })

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    save.mutate()
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6">
      <DialogHeader>
        <DialogTitle>Add customer</DialogTitle>
        <DialogDescription>With a WhatsApp number they can get broadcasts.</DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="c-name">Name</FieldLabel>
          <Input id="c-name" required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="c-phone">WhatsApp number</FieldLabel>
          <Input
            id="c-phone"
            type="tel"
            placeholder="+977 98XXXXXXXX"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          <FieldDescription>With the country code.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="c-email">
            Email <span className="font-normal text-faint-foreground">· optional</span>
          </FieldLabel>
          <Input id="c-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="c-labels">
            Labels <span className="font-normal text-faint-foreground">· optional</span>
          </FieldLabel>
          <Input
            id="c-labels"
            placeholder="vip, wholesale"
            value={labels}
            onChange={(e) => setLabels(e.target.value)}
          />
          <FieldDescription>Separate with commas.</FieldDescription>
        </Field>
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!name.trim() || save.isPending}>
          {save.isPending && <Spinner data-icon="inline-start" />}
          Add customer
        </Button>
      </DialogFooter>
    </form>
  )
}
