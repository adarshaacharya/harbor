import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { ScrollRow } from './scroll-row'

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

/**
 * Headline numbers in one bordered card, split by hairlines: one row that scrolls sideways on phones (a 2×2 grid took a
 * third of the screen), two by two on tablets, one row of any length on desktop.
 */
export function StatStrip({ stats, className }: { stats: Stat[]; className?: string }) {
  return (
    <ScrollRow
      className={cn(
        'mx-4 mt-3 flex shrink-0 rounded-[10px] border md:mx-7 md:mt-0 md:grid md:grid-cols-2 md:overflow-hidden lg:grid-flow-col lg:grid-cols-none lg:auto-cols-fr',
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
              'flex min-w-[42%] flex-[1_0_auto] items-start gap-3 px-3.5 py-2.5 text-start md:min-w-0 md:px-4.5 md:py-3.5',
              // Phones: a line before each tile. Wider, a grid of any shape: every tile draws its start and top line,
              // pulled 1px out so the card's edge clips the ones on its outer rows and columns.
              i > 0 && 'max-md:border-s',
              'md:-ms-px md:-mt-px md:border-s md:border-t',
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
                <span className="text-xl leading-tight font-medium tracking-[-0.02em] whitespace-nowrap text-foreground tabular-nums md:text-2xl">
                  {stat.value}
                </span>
                {stat.aside && (
                  <span className="text-xs text-muted-foreground tabular-nums md:text-[13px]">{stat.aside}</span>
                )}
              </span>
              {stat.hint && <span className="truncate text-xs text-muted-foreground max-md:hidden">{stat.hint}</span>}
              {stat.phoneHint && (
                <span className="truncate text-xs text-muted-foreground md:hidden">{stat.phoneHint}</span>
              )}
            </span>
            {stat.chart && <span className="hidden shrink-0 self-end md:block">{stat.chart}</span>}
          </Cell>
        )
      })}
    </ScrollRow>
  )
}
