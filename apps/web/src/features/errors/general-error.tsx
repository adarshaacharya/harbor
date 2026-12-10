import { type AnyRouter, type ErrorComponentProps, useRouter } from '@tanstack/react-router'
import { Check, ChevronDown, Copy, RefreshCw, ServerOff, TriangleAlert, WifiOff } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { Logo } from '@/assets/logo'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type Kind = 'offline' | 'unreachable' | 'updated' | 'crash'

/** What went wrong, from the error and the browser: each kind has its own words and way back. */
function kindOf(error: unknown): Kind {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 'offline'
  const message = error instanceof Error ? error.message : String(error ?? '')
  // A new version went out and this tab still asks for the old files.
  if (/dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk/i.test(message))
    return 'updated'
  // The API's errors carry their status (ApiError in lib/api, not imported: that module reaches the router).
  const status = (error as { status?: unknown } | null)?.status
  if (typeof status === 'number' && status >= 500) return 'unreachable'
  if (/Could not reach the server|Failed to fetch|NetworkError|Load failed|ECONNREFUSED/i.test(message))
    return 'unreachable'
  return 'crash'
}

const COPY: Record<Kind, { icon: typeof WifiOff; title: string; line: string }> = {
  offline: { icon: WifiOff, title: 'You’re offline', line: 'It picks up again as soon as you’re back online.' },
  unreachable: { icon: ServerOff, title: 'Can’t reach Harbor', line: 'Your data is safe. It reconnects on its own.' },
  updated: { icon: RefreshCw, title: 'Harbor was updated', line: 'Reload to get the latest version.' },
  crash: { icon: TriangleAlert, title: 'This page hit a problem', line: 'The rest of Harbor still works.' },
}

/** Seconds between tries while the server is away: quick at first, then every 15 s. */
const BACKOFF = [3, 5, 8, 15]

/** Answers when the server is up again (any reply below 500, even "signed out"). */
async function serverUp() {
  try {
    const res = await fetch('/api/auth/ok', { cache: 'no-store' })
    return res.status < 500
  } catch {
    return false
  }
}

/**
 * The error screen. Inside the app it fills the page area, so the menu stays and only the broken page changes; at
 * the root it fills the screen. Offline and server-down errors heal on their own: it waits for the connection or
 * keeps checking the server, then tries again without a click.
 */
export function GeneralError({
  error,
  reset,
  className,
}: Partial<ErrorComponentProps> & { className?: string }): React.JSX.Element {
  // Untyped on purpose: the router's own type is built from this component, so the registered one would loop.
  const router = useRouter<AnyRouter>()
  const [kind, setKind] = useState<Kind>(() => kindOf(error))
  const [wait, setWait] = useState<number | null>(null)
  // Each try's full wait and its number, so the progress bar restarts and fills over exactly that long.
  const [round, setRound] = useState({ n: 0, total: 0 })
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const { title, line } = COPY[kind]

  const retry = () => {
    if (kind === 'updated') return window.location.reload()
    reset?.()
    void router.invalidate()
  }

  // Offline: wait for the connection. Online again but the server isn't answering: check it on a back-off.
  useEffect(() => {
    if (kind === 'offline') {
      const back = () => setKind('unreachable')
      window.addEventListener('online', back)
      return () => window.removeEventListener('online', back)
    }
    if (kind !== 'unreachable') return
    let attempt = 0
    let timer = 0
    let stopped = false
    const goOffline = () => setKind('offline')
    window.addEventListener('offline', goOffline)
    const schedule = () => {
      let left = BACKOFF[Math.min(attempt, BACKOFF.length - 1)] ?? 15
      setWait(left)
      setRound({ n: attempt, total: left })
      timer = window.setInterval(async () => {
        left -= 1
        if (left > 0) return setWait(left)
        window.clearInterval(timer)
        setWait(0)
        if (await serverUp()) {
          if (stopped) return
          reset?.()
          void router.invalidate()
          return
        }
        attempt += 1
        if (!stopped) schedule()
      }, 1000)
    }
    schedule()
    return () => {
      stopped = true
      window.clearInterval(timer)
      window.removeEventListener('offline', goOffline)
    }
  }, [kind, reset, router])

  const details = [
    error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? 'Unknown error'),
    `Page: ${typeof window !== 'undefined' ? window.location.pathname : ''}`,
    `Time: ${new Date().toISOString()}`,
  ].join('\n')

  const copy = async () => {
    await navigator.clipboard.writeText(details).catch(() => {})
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }

  const healing = kind === 'offline' || kind === 'unreachable'

  return (
    <div
      role="alert"
      className={cn(
        'relative flex min-h-full w-full flex-1 items-center justify-center overflow-hidden p-6',
        className,
      )}
    >
      <motion.div
        initial="hidden"
        animate="shown"
        variants={{ shown: { transition: { staggerChildren: 0.08 } } }}
        className="flex w-full max-w-md flex-col items-center text-center"
      >
        <motion.div variants={RISE}>
          <Scene kind={kind} />
        </motion.div>
        <motion.h1 variants={RISE} className="mt-8 text-2xl font-semibold tracking-tight text-foreground">
          {title}
        </motion.h1>
        <motion.p variants={RISE} className="mt-2 text-sm text-muted-foreground">
          {line}
        </motion.p>

        <motion.div variants={RISE} className="mt-7 flex items-center gap-2">
          {kind === 'crash' && (
            <Button variant="outline" onClick={() => void router.navigate({ to: '/' })}>
              Go home
            </Button>
          )}
          {kind !== 'offline' && (
            <Button onClick={retry} className="group">
              <RefreshCw className="transition-transform duration-500 group-hover:rotate-180" />
              {kind === 'updated' ? 'Reload' : 'Try again'}
            </Button>
          )}
        </motion.div>

        {healing && (
          <motion.div variants={RISE} className="mt-6 flex w-48 flex-col items-center gap-2">
            <div className="relative h-1 w-full overflow-hidden rounded-full bg-muted">
              {kind === 'unreachable' && wait ? (
                <motion.span
                  key={round.n}
                  className="absolute inset-y-0 left-0 rounded-full bg-warning"
                  initial={{ width: '0%' }}
                  animate={{ width: '100%' }}
                  transition={{ duration: round.total, ease: 'linear' }}
                />
              ) : (
                <motion.span
                  className="absolute inset-y-0 w-1/3 rounded-full bg-muted-foreground/40"
                  animate={{ x: ['-100%', '300%'] }}
                  transition={{ duration: 1.4, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' }}
                />
              )}
            </div>
            <p aria-live="polite" className="text-xs text-muted-foreground tabular-nums">
              {kind === 'offline' ? 'Waiting for the connection…' : wait ? `Trying again in ${wait}s` : 'Checking…'}
            </p>
          </motion.div>
        )}

        {kind === 'crash' && (
          <motion.div variants={RISE} className="mt-8 w-full">
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              className="mx-auto flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              Details
              <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} />
            </button>
            <AnimatePresence initial={false}>
              {open && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="overflow-hidden"
                >
                  <div className="relative mt-2 rounded-lg border bg-muted/40 p-3 text-start">
                    <pre className="max-h-40 overflow-auto pe-8 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
                      {details}
                    </pre>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Copy details"
                      className="absolute end-1.5 top-1.5 size-7 text-muted-foreground"
                      onClick={() => void copy()}
                    >
                      {copied ? <Check /> : <Copy />}
                    </Button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </motion.div>
    </div>
  )
}

const RISE = {
  hidden: { opacity: 0, y: 12, filter: 'blur(4px)' },
  shown: { opacity: 1, y: 0, filter: 'blur(0px)', transition: { duration: 0.45, ease: [0.22, 1, 0.36, 1] } },
} as const

const TONE: Record<Kind, { text: string; bg: string; icon: typeof WifiOff }> = {
  offline: { text: 'text-muted-foreground', bg: 'bg-muted-foreground', icon: WifiOff },
  unreachable: { text: 'text-warning', bg: 'bg-warning', icon: ServerOff },
  updated: { text: 'text-primary', bg: 'bg-primary', icon: RefreshCw },
  crash: { text: 'text-destructive', bg: 'bg-destructive', icon: TriangleAlert },
}

const FOREVER = Number.POSITIVE_INFINITY

/**
 * The picture: the Harbor mark in a soft glow, with signal rings going out while it waits (offline, server away,
 * update) and a small badge saying what's wrong. A crash wobbles once instead. Reduced-motion users get it still,
 * through the app's MotionConfig.
 */
function Scene({ kind }: { kind: Kind }) {
  const tone = TONE[kind]
  const Badge = tone.icon
  const waiting = kind !== 'crash'
  return (
    <div className={cn('relative grid size-56 place-items-center', tone.text)}>
      {/* glow */}
      <motion.span
        aria-hidden
        className={cn('absolute size-40 rounded-full opacity-15 blur-3xl', tone.bg)}
        animate={{ scale: [1, 1.15, 1], opacity: [0.12, 0.22, 0.12] }}
        transition={{ duration: 4, repeat: FOREVER, ease: 'easeInOut' }}
      />
      {/* rings */}
      {waiting
        ? [0, 1, 2].map((i) => (
            <motion.span
              key={i}
              aria-hidden
              className="absolute size-24 rounded-3xl border-2 border-current"
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: [0.9, 2.1], opacity: [0.45, 0] }}
              transition={{ duration: 2.7, delay: i * 0.9, repeat: FOREVER, ease: 'easeOut' }}
            />
          ))
        : [1.45, 1.9].map((scale) => (
            <span
              key={scale}
              aria-hidden
              className="absolute size-24 rounded-3xl border border-dashed border-current opacity-25"
              style={{ scale }}
            />
          ))}
      {/* the mark */}
      <motion.div
        className="relative"
        animate={kind === 'crash' ? { rotate: [0, -10, 8, -5, 3, 0] } : { y: [0, -6, 0] }}
        transition={
          kind === 'crash'
            ? { duration: 0.7, delay: 0.35, ease: 'easeInOut' }
            : { duration: 3, repeat: FOREVER, ease: 'easeInOut' }
        }
      >
        <Logo className="size-24 rounded-3xl shadow-2xl ring-1 ring-black/5 [&_svg]:size-11" />
        <motion.span
          className={cn(
            'absolute -end-3 -bottom-3 grid size-10 place-items-center rounded-full text-white shadow-lg ring-4 ring-background',
            tone.bg,
          )}
          initial={{ scale: 0, rotate: -45 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ type: 'spring', stiffness: 420, damping: 16, delay: 0.45 }}
        >
          <motion.span
            className="grid place-items-center"
            animate={kind === 'updated' ? { rotate: 360 } : undefined}
            transition={kind === 'updated' ? { duration: 2.4, repeat: FOREVER, ease: 'linear' } : undefined}
          >
            <Badge className="size-[18px]" strokeWidth={2.25} />
          </motion.span>
        </motion.span>
      </motion.div>
    </div>
  )
}

/** At the root nothing else is on screen, so it takes the whole window. */
export function RootError(props: ErrorComponentProps): React.JSX.Element {
  return <GeneralError {...props} className="h-svh" />
}
