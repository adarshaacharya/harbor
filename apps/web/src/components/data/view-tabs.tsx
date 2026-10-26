import { cn } from '@/lib/utils'

export type ViewTab<T extends string> = { value: T; label: string; count?: number; highlight?: boolean }

/** Segmented views on desktop, scrolling chips on phones (All, Awaiting approval, …). */
export function ViewTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  className,
}: {
  tabs: ViewTab<T>[]
  value: T
  onChange: (value: T) => void
  label: string
  className?: string
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        'no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto md:gap-0.5 md:rounded-lg md:bg-muted md:p-0.5',
        className,
      )}
    >
      {tabs.map((tab) => {
        const active = tab.value === value
        const hot = tab.highlight && (tab.count ?? 0) > 0
        return (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.value)}
            className={cn(
              'flex shrink-0 items-center gap-1.5 font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              // Phone: pill chips
              'h-9 rounded-full border px-3 text-[13px]',
              active ? 'border-foreground bg-foreground text-background' : 'bg-background text-foreground',
              // Desktop: segmented control
              'md:h-7 md:rounded-md md:border-0 md:px-2.5',
              active
                ? 'md:bg-background md:text-foreground md:shadow-[0_1px_2px_oklch(0_0_0/0.08),0_0_0_1px_oklch(0_0_0/0.04)] dark:md:bg-accent'
                : 'md:bg-transparent md:text-muted-foreground md:hover:text-foreground',
            )}
          >
            {tab.label}
            {tab.count !== undefined && tab.count > 0 && (
              <span
                className={cn(
                  'rounded-full px-1.25 text-[11px] leading-4 tabular-nums opacity-80 md:opacity-100',
                  hot ? 'md:bg-primary md:text-primary-foreground' : 'md:text-muted-foreground',
                )}
              >
                {tab.count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
