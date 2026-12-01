import { ArrowRight, KeyRound } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Logo } from '@/assets/logo'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { PasswordInput } from '@/components/ui/password-input'

/**
 * A fresh install that was given no owner email opens only with its setup link, so a stranger who finds the
 * address can't take it. Someone who arrives without the link can paste its code here.
 */
export function SetupLocked({ wrong, onCode }: { wrong: boolean; onCode: (code: string) => void }) {
  const [code, setCode] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (code.trim()) onCode(code.trim())
  }

  return (
    <div className="relative flex min-h-svh items-center justify-center overflow-hidden bg-background px-6 py-16">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(var(--border)_1px,transparent_1px)] [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_70%)] bg-size-[18px_18px]"
      />
      <form onSubmit={submit} className="relative flex w-full max-w-md flex-col gap-8">
        <Logo className="size-11 rounded-xl [&_svg]:size-5.5" />
        <div className="flex flex-col gap-3">
          <h1 className="text-[2.25rem] leading-[1.1] font-semibold tracking-tight text-balance">
            Open your setup link
          </h1>
          <p className="text-[15px] text-muted-foreground text-pretty">
            You got it when you installed. It keeps this install yours.
          </p>
        </div>
        <Field data-invalid={wrong || undefined}>
          <FieldLabel htmlFor="setup-code">Or paste the setup code</FieldLabel>
          <PasswordInput
            id="setup-code"
            autoFocus
            autoComplete="off"
            value={code}
            aria-invalid={wrong || undefined}
            onChange={(e) => setCode(e.target.value)}
          />
          {wrong ? (
            <FieldError>That code isn’t right. Copy it again from the link.</FieldError>
          ) : (
            <FieldDescription>
              Lost it? On your server, run <code className="font-mono text-foreground">docker compose logs app</code>
            </FieldDescription>
          )}
        </Field>
        <div>
          <Button size="lg" type="submit" disabled={!code.trim()} className="h-11 px-5 text-[15px]">
            <KeyRound data-icon="inline-start" />
            Continue
            <ArrowRight data-icon="inline-end" />
          </Button>
        </div>
      </form>
    </div>
  )
}
