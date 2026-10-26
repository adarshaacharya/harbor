import { EMAIL_PRESETS, type EmailInboxPublic, type MailServer } from '@omni/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ShieldCheck } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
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
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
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
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Reconnecting or changing an existing mailbox. */
  existing?: EmailInboxPublic
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        {open && <EmailForm existing={existing} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function ServerFields({
  label,
  value,
  onChange,
  id,
}: {
  label: string
  value: MailServer
  onChange: (next: MailServer) => void
  id: string
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_88px] gap-2">
      <Field>
        <FieldLabel htmlFor={`${id}-host`}>{label} server</FieldLabel>
        <Input
          id={`${id}-host`}
          placeholder="mail.yourshop.com"
          value={value.host}
          onChange={(e) => onChange({ ...value, host: e.target.value.trim() })}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-port`}>Port</FieldLabel>
        <Input
          id={`${id}-port`}
          inputMode="numeric"
          value={value.port}
          onChange={(e) => {
            const port = Number(e.target.value.replace(/\D/g, '')) || 0
            // 465 and 993 use TLS from the start; 587 and 143 upgrade with STARTTLS.
            onChange({ ...value, port, secure: port === 465 || port === 993 })
          }}
        />
      </Field>
    </div>
  )
}

function EmailForm({ existing, onDone }: { existing?: EmailInboxPublic; onDone: () => void }) {
  const queryClient = useQueryClient()
  const [address, setAddress] = useState(existing?.address ?? '')
  const [password, setPassword] = useState('')
  const [fromName, setFromName] = useState(existing?.fromName ?? '')
  const [username, setUsername] = useState(existing && existing.username !== existing.address ? existing.username : '')
  const [preset, setPreset] = useState<PresetId>(existing ? 'custom' : 'gmail')
  const [touchedPreset, setTouchedPreset] = useState(Boolean(existing))
  const [imap, setImap] = useState<MailServer>(existing?.imap ?? { ...EMAIL_PRESETS[0].imap })
  const [smtp, setSmtp] = useState<MailServer>(existing?.smtp ?? { ...EMAIL_PRESETS[0].smtp })
  const [advanced, setAdvanced] = useState(Boolean(existing))
  const current = EMAIL_PRESETS.find((p) => p.id === preset) ?? EMAIL_PRESETS[0]

  function choosePreset(id: PresetId) {
    const next = EMAIL_PRESETS.find((p) => p.id === id)
    if (!next) return
    setPreset(id)
    setImap({ ...next.imap })
    setSmtp({ ...next.smtp })
    if (id === 'custom') setAdvanced(true)
  }

  const connect = useMutation({
    mutationFn: () =>
      connectEmail({
        address: address.trim(),
        username: username.trim() || undefined,
        password,
        fromName: fromName.trim() || undefined,
        imap,
        smtp,
      }),
    onSuccess: (inbox) => {
      toast.success(`${inbox.externalAccountId} connected. New emails show up within a minute.`)
      void queryClient.invalidateQueries({ queryKey: ['inboxes'] })
      onDone()
    },
  })

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    connect.mutate()
  }

  const ready = /^\S+@\S+\.\S+$/.test(address.trim()) && password && imap.host && smtp.host && imap.port && smtp.port

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      <DialogHeader>
        <DialogTitle>{existing ? 'Mailbox settings' : 'Connect email'}</DialogTitle>
        <DialogDescription>
          Emails to this address land in your inbox, and replies go out from it. Only new mail is fetched, and messages
          stay unread in your mailbox.
        </DialogDescription>
      </DialogHeader>

      <Field>
        <FieldLabel htmlFor="em-address">Email address</FieldLabel>
        <Input
          id="em-address"
          type="email"
          placeholder="hello@yourshop.com"
          value={address}
          disabled={Boolean(existing)}
          onChange={(e) => {
            setAddress(e.target.value)
            if (touchedPreset) return
            const guess = presetFor(e.target.value)
            choosePreset(guess)
            // Most hosting companies serve mail at mail.<your domain>; a starting point, easy to change.
            const domain = e.target.value.split('@')[1]
            if (guess === 'custom' && domain?.includes('.')) {
              setImap((v) => ({ ...v, host: `mail.${domain}` }))
              setSmtp((v) => ({ ...v, host: `mail.${domain}` }))
            }
          }}
        />
        {isMicrosoft(address) && (
          <FieldDescription className="text-warning-foreground">
            Outlook and Hotmail addresses only allow Microsoft sign-in for mail apps, which is not supported yet.
          </FieldDescription>
        )}
      </Field>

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

      <Field>
        <FieldLabel htmlFor="em-password">{preset === 'custom' ? 'Password' : 'App password'}</FieldLabel>
        <Input
          id="em-password"
          type="password"
          autoComplete="off"
          placeholder={existing ? 'Enter it again to save changes' : undefined}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <FieldDescription>{current.help}</FieldDescription>
      </Field>

      <Field>
        <FieldLabel htmlFor="em-name">Sender name</FieldLabel>
        <Input
          id="em-name"
          maxLength={80}
          placeholder="e.g. Kathmandu Kurta House"
          value={fromName}
          onChange={(e) => setFromName(e.target.value)}
        />
        <FieldDescription>What customers see as the sender of your replies.</FieldDescription>
      </Field>

      <Collapsible open={advanced} onOpenChange={setAdvanced}>
        <CollapsibleTrigger className="flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground">
          <ChevronDown className={cn('size-3.5 transition-transform', advanced && 'rotate-180')} />
          Server settings
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-3 flex flex-col gap-3 rounded-lg border p-3">
          <ServerFields id="imap" label="Incoming (IMAP)" value={imap} onChange={setImap} />
          <ServerFields id="smtp" label="Outgoing (SMTP)" value={smtp} onChange={setSmtp} />
          <Field>
            <FieldLabel htmlFor="em-username">Login name</FieldLabel>
            <Input
              id="em-username"
              placeholder="Same as the email address"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </Field>
        </CollapsibleContent>
      </Collapsible>

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="mt-px size-3.5 shrink-0" />
        The password is stored encrypted on your server and only used to read and send this mailbox’s mail.
      </p>

      {connect.error && <p className="text-[13px] text-destructive">{connect.error.message}</p>}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready || connect.isPending}>
          {connect.isPending && <Spinner data-icon="inline-start" />}
          {connect.isPending ? 'Checking…' : existing ? 'Save' : 'Connect'}
        </Button>
      </DialogFooter>
    </form>
  )
}
