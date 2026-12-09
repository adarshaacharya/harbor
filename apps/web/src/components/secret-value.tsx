import type { RevealSecretBody } from '@harbor/shared'
import { CONFIRM_MINUTES } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Eye, EyeOff, Pencil } from 'lucide-react'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react'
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
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { PasswordInput } from '@/components/ui/password-input'
import { Spinner } from '@/components/ui/spinner'
import { ApiError, confirmPassword, revealSecret } from '@/lib/api'
import { cn } from '@/lib/utils'

/** How long a shown key stays on screen. */
const SHOWN_MS = 30_000

type Confirm = () => Promise<boolean>
const ConfirmContext = createContext<Confirm | null>(null)

/**
 * The one "Confirm it's you" dialog. Any saved key asks through it when the server says the password hasn't been
 * confirmed on this sign-in in the last 15 minutes.
 */
export function ConfirmPasswordProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const settle = useRef<((ok: boolean) => void) | null>(null)
  const confirm = useMutation({
    mutationFn: () => confirmPassword(password),
    onSuccess: () => {
      settle.current?.(true)
      settle.current = null
      setOpen(false)
      setPassword('')
    },
  })
  const ask = useCallback<Confirm>(
    () =>
      new Promise<boolean>((resolve) => {
        settle.current = resolve
        confirm.reset()
        setOpen(true)
      }),
    [confirm.reset],
  )
  const close = () => {
    settle.current?.(false)
    settle.current = null
    setOpen(false)
    setPassword('')
  }
  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      <Dialog open={open} onOpenChange={(next) => !next && close()}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Confirm it’s you</DialogTitle>
            <DialogDescription>
              Your password lets you see saved keys for the next {CONFIRM_MINUTES} minutes.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (password) confirm.mutate()
            }}
          >
            <PasswordInput
              autoComplete="current-password"
              autoFocus
              aria-label="Password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {confirm.error && <p className="text-xs text-destructive">{confirm.error.message}</p>}
            <DialogFooter>
              <Button type="submit" disabled={!password || confirm.isPending}>
                {confirm.isPending && <Spinner data-icon="inline-start" />}
                Confirm
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </ConfirmContext.Provider>
  )
}

/** Reads a saved key, asking for the password first when the server wants it. Null when cancelled. */
function useRevealSecret() {
  const ask = useContext(ConfirmContext)
  const queryClient = useQueryClient()
  return useCallback(
    async (body: RevealSecretBody) => {
      try {
        return (await revealSecret(body)).value
      } catch (err) {
        if (!(err instanceof ApiError && err.code === 'CONFIRM_PASSWORD') || !ask) throw err
        if (!(await ask())) return null
        const { value } = await revealSecret(body)
        void queryClient.invalidateQueries({ queryKey: ['security-events'] })
        return value
      }
    },
    [ask, queryClient],
  )
}

/**
 * A saved key, the way password fields look: masked, with show and copy inside the field. Showing it asks for the
 * password once per 15 minutes; it hides again after 30 seconds and is never kept in the browser.
 */
export function SecretValue({
  secret,
  hint,
  label,
  className,
  onEdit,
}: {
  secret: RevealSecretBody
  /** What's safe to show while hidden: the key's last few characters. */
  hint?: string | null
  label: string
  className?: string
  /** Shows an Edit button: the form swaps this field for an editable one, filled with the saved key. */
  onEdit?: (current: string) => void
}) {
  const reveal = useRevealSecret()
  const [value, setValue] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!value) return
    const timer = setTimeout(() => setValue(null), SHOWN_MS)
    return () => clearTimeout(timer)
  }, [value])

  const load = async () => {
    setBusy(true)
    try {
      return await reveal(secret)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Couldn’t show it')
      return null
    } finally {
      setBusy(false)
    }
  }
  const toggle = async () => {
    if (value) return setValue(null)
    const next = await load()
    if (next) setValue(next)
  }
  const edit = async () => {
    const text = value ?? (await load())
    if (text) onEdit?.(text)
  }
  const copy = async () => {
    const text = value ?? (await load())
    if (!text) return
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const buttons = (
    <>
      <InputGroupButton
        size="icon-xs"
        aria-label={value ? `Hide ${label}` : `Show ${label}`}
        disabled={busy}
        onClick={toggle}
      >
        {busy ? <Spinner /> : value ? <EyeOff /> : <Eye />}
      </InputGroupButton>
      <InputGroupButton size="icon-xs" aria-label={`Copy ${label}`} disabled={busy} onClick={copy}>
        {copied ? <Check /> : <Copy />}
      </InputGroupButton>
      {onEdit && (
        <InputGroupButton size="icon-xs" aria-label={`Edit ${label}`} disabled={busy} onClick={edit}>
          <Pencil />
        </InputGroupButton>
      )}
    </>
  )
  // Shown, the whole key wraps onto as many lines as it needs, so none of it is cut off.
  return (
    <InputGroup className={cn(value ? 'h-auto items-start' : 'h-10', className)}>
      {value ? (
        <output
          aria-label={label}
          className="min-w-0 flex-1 px-3 py-2 font-mono text-[12px] leading-5 break-all text-foreground select-all"
        >
          {value}
        </output>
      ) : (
        <InputGroupInput
          readOnly
          aria-label={label}
          value={`••••••••••••${hint ? ` ${hint}` : ''}`}
          className="font-mono text-[12px]"
          spellCheck={false}
        />
      )}
      <InputGroupAddon align="inline-end" className={cn(value && 'self-start pt-1.5')}>
        {buttons}
      </InputGroupAddon>
    </InputGroup>
  )
}
