import { COURIER_INFO, type CourierId } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ExternalLink, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import ncmLogo from '@/assets/brands/ncm.png'
import pathaoLogo from '@/assets/brands/pathao.png'
import redxLogo from '@/assets/brands/redx.png'
import shiprocketLogo from '@/assets/brands/shiprocket.png'
import steadfastLogo from '@/assets/brands/steadfast.png'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/ui/password-input'
import { Switch } from '@/components/ui/switch'
import { couriersQuery, deleteCourier, saveCourier } from '@/lib/api'
import { cn } from '@/lib/utils'

/** Each courier's logo, from its own website. */
const LOGOS: Record<CourierId, string> = {
  pathao: pathaoLogo,
  steadfast: steadfastLogo,
  ncm: ncmLogo,
  redx: redxLogo,
  shiprocket: shiprocketLogo,
}

export function CourierLogo({ courier, className }: { courier: CourierId; className?: string }) {
  return <img src={LOGOS[courier]} alt="" className={cn('size-5 shrink-0 rounded object-contain', className)} />
}

/** Connect a courier (or change its keys): what it lets the AI do, the owner's keys, and test mode. */
export function CourierDialog({ courier, onClose }: { courier?: CourierId; onClose: () => void }) {
  return (
    <Dialog open={Boolean(courier)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-0 p-0 sm:max-w-md">
        {courier && <CourierForm key={courier} courier={courier} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

function CourierForm({ courier, onClose }: { courier: CourierId; onClose: () => void }) {
  const info = COURIER_INFO[courier]
  const queryClient = useQueryClient()
  const { data: settings = [] } = useQuery(couriersQuery)
  const setting = settings.find((s) => s.courier === courier)
  const connected = Boolean(setting?.hasKeys)
  const [values, setValues] = useState<Record<string, string>>({})
  const [testMode, setTestMode] = useState(setting?.testMode ?? info.testMode)
  const typed = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()))
  const complete = connected || info.fields.every((f) => f.optional || values[f.name]?.trim())
  const refresh = () => queryClient.invalidateQueries({ queryKey: couriersQuery.queryKey })
  const save = useMutation({
    mutationFn: () =>
      saveCourier(courier, {
        enabled: true,
        testMode: info.testMode && testMode,
        ...(Object.keys(typed).length ? { credentials: typed } : {}),
      }),
    onSuccess: async () => {
      await refresh()
      toast.success(connected ? `${info.label} saved` : `${info.label} connected`)
      onClose()
    },
  })
  const disconnect = useMutation({
    mutationFn: () => deleteCourier(courier),
    onSuccess: async () => {
      await refresh()
      toast.success(`${info.label} disconnected. Booked deliveries keep their tracking numbers.`)
      onClose()
    },
    onError: (err) => toast.error(err.message),
  })

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (complete) save.mutate()
      }}
    >
      <div className="flex items-center gap-3 px-5 pt-5 pb-4">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border bg-background">
          <CourierLogo courier={courier} className="size-6" />
        </span>
        <div className="flex min-w-0 flex-col">
          <DialogTitle className="text-base">{connected ? info.label : `Connect ${info.label}`}</DialogTitle>
          <DialogDescription className="text-[13px]">{info.description}</DialogDescription>
        </div>
      </div>

      <ul className="flex flex-col gap-2 border-y bg-muted/40 px-5 py-3.5 text-[13px]">
        <li className="flex items-center gap-2.5">
          <ShieldCheck className="size-4 shrink-0 text-muted-foreground" />
          Book a delivery for an order, after you approve
        </li>
        <li className="flex items-center gap-2.5">
          <Check className="size-4 shrink-0 text-success" />
          Mark orders delivered by itself
        </li>
      </ul>

      <div className="flex flex-col gap-3.5 px-5 py-4">
        {info.fields.map((f) => (
          <div key={f.name} className="flex flex-col gap-1.5">
            <Label htmlFor={`courier-${f.name}`}>
              {f.label}
              {f.optional && <span className="font-normal text-muted-foreground">Optional</span>}
            </Label>
            {f.secret ? (
              <PasswordInput
                id={`courier-${f.name}`}
                value={values[f.name] ?? ''}
                placeholder={connected ? 'Saved · type to change' : undefined}
                onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                autoComplete="off"
              />
            ) : (
              <Input
                id={`courier-${f.name}`}
                value={values[f.name] ?? ''}
                placeholder={connected ? 'Saved · type to change' : undefined}
                onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                autoComplete="off"
              />
            )}
          </div>
        ))}
        <a
          href={info.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          {info.help}
          <ExternalLink className="size-3 shrink-0" />
        </a>
        {info.testMode && (
          <div className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-3">
            <div className="flex flex-col gap-0.5">
              <Label htmlFor="courier-test">Test mode</Label>
              <span className="text-xs text-muted-foreground">
                Bookings go to {info.label}’s test system, not real riders.
              </span>
            </div>
            <Switch id="courier-test" checked={testMode} onCheckedChange={setTestMode} />
          </div>
        )}
        {save.error && (
          <Alert variant="destructive">
            <AlertDescription>{save.error.message}</AlertDescription>
          </Alert>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t px-5 py-3">
        {connected ? (
          <Button
            type="button"
            variant="ghost"
            className="text-destructive"
            disabled={disconnect.isPending}
            onClick={() => disconnect.mutate()}
          >
            Disconnect
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!complete || save.isPending}>
            {save.isPending ? 'Saving…' : connected ? 'Save' : 'Connect'}
          </Button>
        </div>
      </div>
    </form>
  )
}
