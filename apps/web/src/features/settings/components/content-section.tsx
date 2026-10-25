type ContentSectionProps = {
  title: string
  desc: string
  children: React.ReactNode
  /** Right side of the heading row, e.g. a primary action. */
  action?: React.ReactNode
}

/** One settings page: heading, description and its content. */
export function ContentSection({ title, desc, children, action }: ContentSectionProps) {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
          <h2 className="text-base font-semibold">{title}</h2>
          <p className="text-[13px] text-muted-foreground">{desc}</p>
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}
