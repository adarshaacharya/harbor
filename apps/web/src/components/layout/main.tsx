import { cn } from '@/lib/utils'

type MainProps = React.HTMLAttributes<HTMLElement> & {
  /** Use the full panel width instead of a readable column. */
  fluid?: boolean
  ref?: React.Ref<HTMLElement>
}

/** The scrolling body of a page, below its PageHeader. */
export function Main({ className, fluid, children, ...props }: MainProps) {
  return (
    <main className="min-h-0 flex-1 overflow-y-auto" {...props}>
      <div className={cn('px-4 py-5 md:px-6 md:py-6', !fluid && 'mx-auto w-full max-w-5xl', className)}>{children}</div>
    </main>
  )
}
