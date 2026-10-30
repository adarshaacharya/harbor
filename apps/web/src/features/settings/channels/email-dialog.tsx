import { connectEmailBody, EMAIL_PRESETS, type EmailInboxPublic, type MailServer } from '@omni/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { SecretValue } from '@/components/secret-value'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { connectEmail } from '@/lib/api'
import { cn } from '@/lib/utils'

type PresetId = (typeof EMAIL_PRESETS)[number]['id']

/** Guesses the provider from the address, so most people never see server settings. */
function presetFor(address: string): PresetId {
  const domain = address.split('@')[1]?.toLowerCase() ?? ''
  if (domain === 'gmail.com' || domain === 'googlemail.com') return 'gmail'
  if (domain.startsWith('zoho') || domain.endsWith('zohomail.com')) return 'zoho'
  if (domain.startsWith('yahoo') || domain === 'ymail.com') return 'yahoo'
  if (['icloud.com', 'me.com', 'mac.com'].includes(domain)) return 'icloud'
  return 'custom'
}

const isMicrosoft = (address: string) => /@(outlook|hotmail|live|msn)\.[a-z.]+$/i.test(address)

export function EmailDialog({
  open,
  onOpenChange,
  existing,
  inboxId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Reconnecting or changing an existing mailbox. */
  existing?: EmailInboxPublic
  inboxId?: string
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        {open && <EmailForm existing={existing} inboxId={inboxId} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

type ServerField = {
  name: string
  state: { value: unknown; meta: { isBlurred: boolean; isValid: boolean; errors: unknown[] } }
  form: { state: { submissionAttempts: number } }
}

/** Same rule as the form kit: an error shows once the field was left or a submit was tried. */
const showError = (field: ServerField) =>
  (field.state.meta.isBlurred || field.form.state.submissionAttempts > 0) && !field.state.meta.isValid

// The server's rules; optional fields are held as empty strings and dropped at submit.
const emailForm = z.object({
  ...connectEmailBody.shape,
  username: connectEmailBody.shape.username.unwrap(),
  fromName: connectEmailBody.shape.fromName.unwrap(),
  password: z.string().max(400),
})
// A new mailbox needs its password; a connected one keeps the saved password unless it's edited.
const newEmailForm = emailForm.extend({ password: z.string().min(1, 'Your password').max(400) })

function EmailForm({
  existing,
  inboxId,
  onDone,
}: {
  existing?: EmailInboxPublic
  inboxId?: string
  onDone: () => void
}) {
  const [editingPassword, setEditingPassword] = useState(!existing)
  const queryClient = useQueryClient()
  const [preset, setPreset] = useState<PresetId>(existing ? 'custom' : 'gmail')
  const [touchedPreset, setTouchedPreset] = useState(Boolean(existing))
  const [advanced, setAdvanced] = useState(Boolean(existing))
  const current = EMAIL_PRESETS.find((p) => p.id === preset) ?? EMAIL_PRESETS[0]

  const connect = useMutation({
    mutationFn: connectEmail,
    onSuccess: (inbox) => {
      toast.success(`${inbox.externalAccountId} connected. New emails show up within a minute.`)
      void queryClient.invalidateQueries({ queryKey: ['inboxes'] })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: {
      address: existing?.address ?? '',
      username: existing && existing.username !== existing.address ? existing.username : '',
      password: '',
      fromName: existing?.fromName ?? '',
      imap: existing?.imap ?? { ...EMAIL_PRESETS[0].imap },
      smtp: existing?.smtp ?? { ...EMAIL_PRESETS[0].smtp },
    } as { address: string; username: string; password: string; fromName: string; imap: MailServer; smtp: MailServer },
    validators: { onChange: existing ? emailForm : newEmailForm },
    onSubmit: ({ value }) =>
      connect.mutateAsync({
        address: value.address.trim(),
        username: value.username.trim() || undefined,
        password: value.password || undefined,
        fromName: value.fromName.trim() || undefined,
        imap: value.imap,
        smtp: value.smtp,
      }),
    // Server settings may be folded away; open them so their errors can be seen.
    onSubmitInvalid: ({ formApi }) => {
      const hidden = ['imap.host', 'imap.port', 'smtp.host', 'smtp.port', 'username'] as const
      if (hidden.some((name) => formApi.getFieldMeta(name)?.errors.length)) setAdvanced(true)
    },
  })

  function choosePreset(id: PresetId) {
    const next = EMAIL_PRESETS.find((p) => p.id === id)
    if (!next) return
    setPreset(id)
    form.setFieldValue('imap', { ...next.imap })
    form.setFieldValue('smtp', { ...next.smtp })
    if (id === 'custom') setAdvanced(true)
  }

  const ready = useStore(form.store, ({ values: v }) =>
    Boolean(
      /^\S+@\S+\.\S+$/.test(v.address.trim()) && v.password && v.imap.host && v.smtp.host && v.imap.port && v.smtp.port,
    ),
  )

  const serverFields = (id: 'imap' | 'smtp', label: string) => (
    <div className="grid grid-cols-[minmax(0,1fr)_88px] gap-2">
      <form.Field name={`${id}.host`}>
        {(field) => {
          const invalid = showError(field)
          return (
            <Field data-invalid={invalid}>
              <FieldLabel htmlFor={`${id}-host`}>{label} server</FieldLabel>
              <Input
                id={`${id}-host`}
                placeholder="mail.yourshop.com"
                value={field.state.value}
                onChange={(e) => field.handleChange(e.target.value.trim())}
                onBlur={field.handleBlur}
                aria-invalid={invalid}
              />
              {invalid && <FieldError errors={field.state.meta.errors} />}
            </Field>
          )
        }}
      </form.Field>
      <form.Field name={`${id}.port`}>
        {(field) => {
          const invalid = showError(field)
          return (
            <Field data-invalid={invalid}>
              <FieldLabel htmlFor={`${id}-port`}>Port</FieldLabel>
              <Input
                id={`${id}-port`}
                inputMode="numeric"
                value={field.state.value}
                onChange={(e) => {
                  const port = Number(e.target.value.replace(/\D/g, '')) || 0
                  field.handleChange(port)
                  // 465 and 993 use TLS from the start; 587 and 143 upgrade with STARTTLS.
                  form.setFieldValue(`${id}.secure`, port === 465 || port === 993)
                }}
                onBlur={field.handleBlur}
                aria-invalid={invalid}
              />
              {invalid && <FieldError errors={field.state.meta.errors} />}
            </Field>
          )
        }}
      </form.Field>
    </div>
  )

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5">
        <DialogHeader>
          <DialogTitle>{existing ? 'Mailbox settings' : 'Connect email'}</DialogTitle>
          <DialogDescription>
            Emails to this address land in your inbox, and replies go out from it. Only new mail is fetched, and
            messages stay unread in your mailbox.
          </DialogDescription>
        </DialogHeader>

        <form.AppField
          name="address"
          listeners={{
            onChange: ({ value }) => {
              if (touchedPreset) return
              const guess = presetFor(value)
              choosePreset(guess)
              // Most hosting companies serve mail at mail.<your domain>; a starting point, easy to change.
              const domain = value.split('@')[1]
              if (guess === 'custom' && domain?.includes('.')) {
                form.setFieldValue('imap.host', `mail.${domain}`)
                form.setFieldValue('smtp.host', `mail.${domain}`)
              }
            },
          }}
        >
          {(field) => (
            <field.TextField
              label="Email address"
              type="email"
              placeholder="hello@yourshop.com"
              disabled={Boolean(existing)}
              description={
                isMicrosoft(field.state.value) && (
                  <span className="text-warning-foreground">
                    Outlook and Hotmail addresses only allow Microsoft sign-in for mail apps, which is not supported
                    yet.
                  </span>
                )
              }
            />
          )}
        </form.AppField>

        <Field>
          <FieldLabel htmlFor="em-provider">Provider</FieldLabel>
          <Select
            value={preset}
            onValueChange={(v) => {
              setTouchedPreset(true)
              choosePreset(v as PresetId)
            }}
          >
            <SelectTrigger id="em-provider" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EMAIL_PRESETS.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        {existing && inboxId && !editingPassword ? (
          <div className="flex flex-col gap-1.5">
            <Label>{preset === 'custom' ? 'Password' : 'App password'}</Label>
            <SecretValue
              secret={{ name: 'inbox.password', id: inboxId }}
              label="password"
              onEdit={(current) => {
                form.setFieldValue('password', current)
                setEditingPassword(true)
              }}
            />
          </div>
        ) : (
          <form.AppField name="password">
            {(field) => (
              <field.PasswordField
                label={preset === 'custom' ? 'Password' : 'App password'}
                autoComplete="off"
                description={current.help}
              />
            )}
          </form.AppField>
        )}

        <form.AppField name="fromName">
          {(field) => (
            <field.TextField
              label="Sender name"
              maxLength={80}
              placeholder="e.g. Kathmandu Kurta House"
              description="What customers see as the sender of your replies."
            />
          )}
        </form.AppField>

        <Collapsible open={advanced} onOpenChange={setAdvanced}>
          <CollapsibleTrigger className="flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground">
            <ChevronDown className={cn('size-3.5 transition-transform', advanced && 'rotate-180')} />
            Server settings
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-3 flex flex-col gap-3 rounded-lg border p-3">
            {serverFields('imap', 'Incoming (IMAP)')}
            {serverFields('smtp', 'Outgoing (SMTP)')}
            <form.AppField name="username">
              {(field) => <field.TextField label="Login name" placeholder="Same as the email address" />}
            </form.AppField>
          </CollapsibleContent>
        </Collapsible>

        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="mt-px size-3.5 shrink-0" />
          The password is stored encrypted on your server and only used to read and send this mailbox’s mail.
        </p>

        <form.FormError error={connect.error} />
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton disabled={!ready}>
            {connect.isPending ? 'Checking…' : existing ? 'Save' : 'Connect'}
          </form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
