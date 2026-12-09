import type { SignIn } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { LogOut, Monitor, Smartphone } from 'lucide-react'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { signInsQuery, signOutDevice, signOutOtherDevices } from '@/lib/api'
import { SettingsBox } from '../components/content-section'

/** "Chrome on Mac" from a browser's user agent; enough to recognise your own devices. */
export function deviceName(ua?: string | null) {
  if (!ua) return { name: 'Unknown device', phone: false }
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'A browser'
  const os = /iPhone|iPad/.test(ua)
    ? 'iPhone'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac OS X/.test(ua)
        ? 'Mac'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Linux/.test(ua)
            ? 'Linux'
            : ''
  return { name: os ? `${browser} on ${os}` : browser, phone: /iPhone|Android|Mobile/.test(ua) }
}

const ago = (at: string) => formatDistanceToNowStrict(new Date(at), { addSuffix: true })

/** The devices you're signed in on, and signing them out (Profile → Security). */
export function Devices() {
  const queryClient = useQueryClient()
  const { data, isPending, error } = useQuery(signInsQuery)
  const refresh = () => void queryClient.invalidateQueries({ queryKey: signInsQuery.queryKey })
  const one = useMutation({
    mutationFn: signOutDevice,
    onSuccess: () => {
      toast.success('Signed out on that device')
      refresh()
    },
    onError: (err) => toast.error(err.message),
  })
  const others = useMutation({
    mutationFn: signOutOtherDevices,
    onSuccess: () => {
      toast.success('Signed out everywhere else')
      refresh()
    },
    onError: (err) => toast.error(err.message),
  })
  const count = (data ?? []).filter((s) => !s.current).length

  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[13px] font-semibold text-foreground">Devices</h3>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button size="sm" variant="outline" disabled={count === 0 || others.isPending}>
              <LogOut data-icon="inline-start" />
              Sign out other devices
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                Sign out {count === 1 ? 'the other device' : `${count} other devices`}?
              </AlertDialogTitle>
              <AlertDialogDescription>
                They’ll need your password to get back in. You stay signed in here.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep them</AlertDialogCancel>
              <AlertDialogAction onClick={() => others.mutate()}>Sign them out</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      {error && <p className="text-destructive">{error.message}</p>}
      <SettingsBox className="divide-y">
        {isPending
          ? ['a', 'b'].map((k) => <Skeleton key={k} className="m-3 h-10 rounded-lg" />)
          : (data ?? []).map((s) => <Row key={s.id} session={s} busy={one.isPending} onOut={() => one.mutate(s.id)} />)}
      </SettingsBox>
    </section>
  )
}

function Row({ session: s, busy, onOut }: { session: SignIn; busy: boolean; onOut: () => void }) {
  const d = deviceName(s.userAgent)
  const Icon = d.phone ? Smartphone : Monitor
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-2 font-medium text-foreground">
          {d.name}
          {s.current && (
            <span className="rounded-full bg-success/12 px-1.5 py-px text-[11px] font-medium text-success-foreground">
              This device
            </span>
          )}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {s.current ? 'Active now' : `Active ${ago(s.activeAt)}`}
          {s.ipAddress ? ` · ${s.ipAddress}` : ''} · signed in {ago(s.signedInAt)}
        </span>
      </span>
      {!s.current && (
        <Button size="sm" variant="ghost" disabled={busy} onClick={onOut}>
          Sign out
        </Button>
      )}
    </div>
  )
}
