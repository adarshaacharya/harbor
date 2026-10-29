import { REGEXP_ONLY_DIGITS } from 'input-otp'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp'
import { authClient } from '@/lib/auth-client'

const RESEND_AFTER = 30

/**
 * Confirms an email with the 6-digit code we sent it. Confirming signs them in. `send` asks for a code first,
 * for someone who arrives here from sign-in rather than straight after creating the account.
 */
export function ConfirmCode({
  email,
  send = false,
  onConfirmed,
}: {
  email: string
  send?: boolean
  onConfirmed: () => void
}) {
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [wait, setWait] = useState(send ? 0 : RESEND_AFTER)

  const resend = async () => {
    setError(null)
    setWait(RESEND_AFTER)
    const { error: failed } = await authClient.emailOtp.sendVerificationOtp({ email, type: 'email-verification' })
    if (failed) setError(failed.message ?? 'Could not send a code. Try again in a minute.')
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: sends once, when shown from sign-in
  useEffect(() => {
    if (send) void resend()
  }, [])

  useEffect(() => {
    if (wait <= 0) return
    const timer = setTimeout(() => setWait((w) => w - 1), 1000)
    return () => clearTimeout(timer)
  }, [wait])

  const check = async (value: string) => {
    setChecking(true)
    setError(null)
    const { error: failed } = await authClient.emailOtp.verifyEmail({ email, otp: value })
    setChecking(false)
    if (failed) {
      setCode('')
      setError(
        failed.code === 'TOO_MANY_ATTEMPTS' || failed.code === 'OTP_EXPIRED'
          ? 'That code has run out. Send a new one.'
          : 'That code isn’t right. Check the email and try again.',
      )
      return
    }
    onConfirmed()
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted-foreground">
        We sent a 6-digit code to <span className="font-medium text-foreground">{email}</span>.
      </p>
      <InputOTP
        maxLength={6}
        pattern={REGEXP_ONLY_DIGITS}
        value={code}
        onChange={setCode}
        onComplete={check}
        disabled={checking}
        autoFocus
        aria-label="Confirmation code"
      >
        <InputOTPGroup>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <InputOTPSlot key={i} index={i} className="size-11 text-lg" />
          ))}
        </InputOTPGroup>
      </InputOTP>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex items-center gap-1 text-sm text-muted-foreground">
        No email? Check spam, or
        <Button variant="link" className="h-auto p-0" disabled={wait > 0} onClick={() => void resend()}>
          {wait > 0 ? `send again in ${wait}s` : 'send a new code'}
        </Button>
      </div>
    </div>
  )
}
