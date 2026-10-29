import { ArrowLeft, ArrowRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

export type StepProps = {
  /** Done with this step: go to the next one. */
  onNext: () => void
  onBack?: () => void
}

/** One step's page: heading, a short line, its content, and Back / Continue pinned at the bottom. */
export function StepLayout({
  title,
  desc,
  children,
  onBack,
  next,
}: {
  title: string
  desc: ReactNode
  children: ReactNode
  onBack?: () => void
  /** The forward button: a form's submit, or a plain click. */
  next: {
    label?: string
    disabled?: boolean
    pending?: boolean
    onClick?: () => void
    form?: string
    hint?: ReactNode
  }
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 py-8 sm:px-8 md:py-14">
          <header className="flex flex-col gap-1.5">
            <h1 className="text-2xl font-semibold tracking-tight text-balance">{title}</h1>
            <p className="text-[15px] text-muted-foreground text-pretty">{desc}</p>
          </header>
          {children}
        </div>
      </div>
      <footer className="border-t bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-3 px-4 py-3 sm:px-8">
          {onBack && (
            <Button variant="ghost" onClick={onBack} className="max-md:h-10">
              <ArrowLeft data-icon="inline-start" />
              Back
            </Button>
          )}
          {next.hint && <span className="ms-auto hidden text-sm text-muted-foreground sm:block">{next.hint}</span>}
          <Button
            type={next.form ? 'submit' : 'button'}
            form={next.form}
            onClick={next.onClick}
            disabled={next.disabled || next.pending}
            className={next.hint ? 'max-sm:ms-auto max-md:h-10' : 'ms-auto max-md:h-10'}
          >
            {next.pending && <Spinner data-icon="inline-start" />}
            {next.label ?? 'Continue'}
            {!next.pending && <ArrowRight data-icon="inline-end" />}
          </Button>
        </div>
      </footer>
    </div>
  )
}
