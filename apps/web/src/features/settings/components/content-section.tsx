import { cn } from '@/lib/utils'

type ContentSectionProps = {
  /** Left out where the page already names it, e.g. a tab. */
  title?: string
  desc: string
  children: React.ReactNode
  /** Right side of the heading row, e.g. a primary action. */
  action?: React.ReactNode
}

/** One settings page: heading, description and its content. */
export function ContentSection({ title, desc, children, action }: ContentSectionProps) {
  return (
    <section className="flex flex-col gap-5.5">
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-0.75">
          {title && (
            <h2 className="text-base font-semibold tracking-[-0.01em] text-foreground md:text-[17px]">{title}</h2>
          )}
          <p className="text-pretty text-muted-foreground">{desc}</p>
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

/** The bordered box settings lists sit in, with an optional column header row. */
export function SettingsBox({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('overflow-hidden rounded-xl border', className)}>{children}</div>
}
