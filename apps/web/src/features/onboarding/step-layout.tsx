import { ArrowLeft, ArrowRight, Eye } from 'lucide-react'
import { animate } from 'motion/react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Spinner } from '@/components/ui/spinner'

/** Wrappers that only group a step's fields: their children arrive one by one, not the wrapper as a whole. */
const GROUPS = 'FORM, [data-slot="field-group"], [data-slot="field-set"]'
/** Past this many, the rest come in with the last one: a long form shouldn't take long to appear. */
const MOST = 10

/** A step's fields and cards, in reading order, unwrapping forms and field groups. */
function blocksOf(el: Element): Element[] {
  return [...el.children].flatMap((child) => (child.matches(GROUPS) ? blocksOf(child) : [child]))
}

/**
 * When a step opens, its heading, fields and cards arrive in a short stagger (Linear's onboarding), with opacity and
 * a small rise only. A ref callback, so it runs once per step as the step mounts; skipped when the owner asks for
 * less motion.
 */
function staggerIn(el: HTMLDivElement | null) {
  if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const blocks = blocksOf(el) as HTMLElement[]
  if (!blocks.length) return
  // No hiding by hand first: the step itself enters from transparent, and each block's opacity fills backwards
  // through its delay, so a run that never starts leaves nothing hidden.
  const animation = animate(
    blocks,
    { opacity: [0, 1], y: [8, 0] },
    { duration: 0.3, ease: [0.22, 1, 0.36, 1], delay: (i) => 0.08 + Math.min(i, MOST) * 0.04 },
  )
  // A step that changes fast (Back, Back) shouldn't leave fields half faded.
  return () => animation.complete()
}

export type StepProps = {
  /** Done with this step: go to the next one. */
  onNext: () => void
  onBack?: () => void
}

/**
 * One step's page: heading, a short line, its content, and Back / Continue pinned at the bottom. A step with a
 * `preview` shows it beside the form on wide screens, and behind a Preview button on smaller ones.
 */
export function StepLayout({
  title,
  desc,
  children,
  onBack,
  next,
  preview,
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
  preview?: ReactNode
}) {
  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div ref={staggerIn} className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 py-8 sm:px-8 md:py-14">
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
            {preview && (
              <Sheet>
                <SheetTrigger asChild>
                  <Button variant="ghost" className="max-md:h-10 xl:hidden">
                    <Eye data-icon="inline-start" />
                    Preview
                  </Button>
                </SheetTrigger>
                <SheetContent className="w-full bg-sidebar sm:max-w-md">
                  <SheetHeader>
                    <SheetTitle>Preview</SheetTitle>
                  </SheetHeader>
                  <div className="flex flex-1 justify-center overflow-y-auto px-4 pb-8">{preview}</div>
                </SheetContent>
              </Sheet>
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
      {preview && (
        <aside
          aria-label="Preview"
          className="relative hidden w-[26rem] shrink-0 items-start justify-center overflow-y-auto border-s bg-sidebar px-10 pt-24 pb-10 xl:flex 2xl:w-[30rem]"
        >
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-[radial-gradient(var(--border)_1px,transparent_1px)] [mask-image:radial-gradient(ellipse_at_50%_30%,black_20%,transparent_70%)] bg-size-[18px_18px]"
          />
          <div className="relative flex w-full justify-center">{preview}</div>
        </aside>
      )}
    </div>
  )
}
