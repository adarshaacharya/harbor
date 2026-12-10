import type { ComponentProps, ReactNode } from 'react'
import { DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

/**
 * The one shell for "make something" dialogs (new skill, agent, artifact, from a file): wide, with a header and footer
 * that stay put while the body scrolls, so a long form never hides its buttons. Put a flex-column `<form>` between the
 * content and its parts when the dialog submits.
 */
export function FormDialogContent({ className, ...props }: ComponentProps<typeof DialogContent>) {
  return (
    <DialogContent
      className={cn(
        'flex max-h-[min(85svh,60rem)] flex-col gap-0 overflow-hidden p-0 text-[13px] sm:max-w-4xl',
        className,
      )}
      {...props}
    />
  )
}

/** The title and one short line under it; `children` sits at the header's end (a switch, a link). */
export function FormDialogHeader({
  title,
  description,
  children,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <DialogHeader
      className={cn('shrink-0 gap-1.5 border-b px-5 pt-6 pb-5 pe-14 text-start sm:px-8', className)}
    >
      <DialogTitle className="text-lg font-semibold tracking-[-0.01em] text-foreground">{title}</DialogTitle>
      {description ? (
        <DialogDescription className="text-[13px] text-muted-foreground">{description}</DialogDescription>
      ) : (
        <DialogDescription className="sr-only">{title}</DialogDescription>
      )}
      {children}
    </DialogHeader>
  )
}

/** The part that scrolls. */
export function FormDialogBody({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="form-dialog-body"
      className={cn('flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto px-5 py-6 sm:px-8', className)}
      {...props}
    />
  )
}

/** One part of the form, with a clear heading and an optional line under it. */
export function FormDialogSection({
  title,
  hint,
  action,
  children,
  className,
}: {
  title: ReactNode
  hint?: ReactNode
  /** At the heading's end, e.g. a remove button. */
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn('flex flex-col gap-3', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          {hint && <p className="text-[13px] text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

/** Always in view: a secondary action or note on the left, the buttons on the right. */
export function FormDialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="form-dialog-footer"
      className={cn(
        'flex shrink-0 flex-wrap items-center justify-end gap-2 border-t bg-muted/40 px-5 py-3.5 sm:px-8',
        className,
      )}
      {...props}
    />
  )
}
