import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type Stat = {
  label: string
  value: ReactNode
  /** Shown beside the number, e.g. the money it adds up to. */
  aside?: ReactNode
  /** One short line under the number, desktop only. */
  hint?: ReactNode
  /** A shorter line for phones, where `hint` is hidden. */
  phoneHint?: ReactNode
  /** Small chart or bar drawn to the right of the number. */
  chart?: ReactNode
  tone?: 'default' | 'attention' | 'warning' | 'danger'
  onClick?: () => void
}

const dot = { attention: 'bg-primary', warning: 'bg-warning', danger: 'bg-destructive' } as const

/** Headline numbers in one bordered card, split by hairlines. Two by two on phones. */
export function StatStrip({ stats, className }: { stats: Stat[]; className?: string }) {
  return (
    <div
      className={cn(
        'mx-4 mt-3 grid shrink-0 grid-cols-2 overflow-hidden rounded-[10px] border md:mx-7 md:mt-0 lg:grid-cols-4',
        className,
      )}
    >
      {stats.map((stat, i) => {
        const Cell = stat.onClick ? 'button' : 'div'
        return (
          <Cell
            key={stat.label}
            type={stat.onClick ? 'button' : undefined}
            onClick={stat.onClick}
            className={cn(
              'flex min-w-0 items-end gap-3 px-3.5 py-3 text-start md:px-4.5 md:py-3.5',
              i % 2 === 1 && 'border-s',
              i >= 2 && 'border-t lg:border-t-0',
              i === 2 && 'lg:border-s',
              stat.onClick && 'transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none',
            )}
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5 md:gap-1.5">
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                {stat.tone && stat.tone !== 'default' && (
                  <span className={cn('size-1.5 rounded-full', dot[stat.tone])} />
                )}
                {stat.label}
              </span>
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-xl leading-tight font-semibold tracking-[-0.02em] whitespace-nowrap text-foreground tabular-nums md:text-2xl">
                  {stat.value}
                </span>
                {stat.aside && (
                  <span className="text-xs text-foreground tabular-nums md:text-[13px]">{stat.aside}</span>
                )}
              </span>
              {stat.hint && <span className="truncate text-xs text-muted-foreground max-md:hidden">{stat.hint}</span>}
              {stat.phoneHint && (
                <span className="truncate text-xs text-muted-foreground md:hidden">{stat.phoneHint}</span>
              )}
            </span>
            {stat.chart && <span className="hidden shrink-0 md:block">{stat.chart}</span>}
          </Cell>
        )
      })}
    </div>
  )
}
