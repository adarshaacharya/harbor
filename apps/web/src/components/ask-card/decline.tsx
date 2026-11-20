import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

/**
 * Decline, or "Decline and say why…": a short note the agent reads ("price is 2000") so it changes that and asks
 * again, or a customer is told why.
 */
export function DeclineButton({
  label = 'Decline',
  placeholder = 'What to change (optional)',
  disabled,
  onDecline,
}: {
  label?: string
  placeholder?: string
  disabled?: boolean
  onDecline: (reason?: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  if (!open)
    return (
      <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setOpen(true)}>
        {label}
      </Button>
    )
  return (
    <form
      className="flex min-w-0 flex-[1_1_16rem] gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        onDecline(reason.trim() || undefined)
      }}
    >
      <Input
        autoFocus
        aria-label="Why"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={placeholder}
        className="h-8 text-[13px]"
      />
      <Button size="sm" type="submit" variant="secondary" disabled={disabled}>
        {label}
      </Button>
      <Button size="sm" type="button" variant="ghost" onClick={() => setOpen(false)}>
        Back
      </Button>
    </form>
  )
}
