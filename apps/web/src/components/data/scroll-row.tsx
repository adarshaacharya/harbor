import { type ComponentProps, useCallback, useState } from 'react'
import { cn } from '@/lib/utils'

type Edges = { start: boolean; end: boolean }

const FADE = {
  start: 'linear-gradient(to right, transparent, black 24px)',
  end: 'linear-gradient(to left, transparent, black 24px)',
}

/**
 * A row that scrolls sideways without a scrollbar, fading at an edge while there's more past it (chips, stat
 * tiles on a phone). The selected item (`aria-selected` or `aria-current`) starts in view.
 */
export function ScrollRow({
  as: Tag = 'div',
  className,
  style,
  children,
  ...props
}: ComponentProps<'div'> & { as?: 'div' | 'nav' }) {
  const [edges, setEdges] = useState<Edges>({ start: false, end: false })
  // Stable, so the row is measured and scrolled to its selected item once when it attaches, not on every render.
  const measure = useCallback((el: HTMLElement) => {
    const start = el.scrollLeft > 1
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    setEdges((e) => (e.start === start && e.end === end ? e : { start, end }))
  }, [])
  // Measured again whenever the row or its items change size (React 19 ref cleanup).
  const attach = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return
      el.querySelector<HTMLElement>('[aria-selected="true"],[aria-current="page"]')?.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
      })
      measure(el)
      const observer = new ResizeObserver(() => measure(el))
      observer.observe(el)
      for (const child of el.children) observer.observe(child)
      return () => observer.disconnect()
    },
    [measure],
  )
  const mask = [edges.start && FADE.start, edges.end && FADE.end].filter(Boolean).join(', ')
  return (
    <Tag
      {...props}
      ref={attach}
      onScroll={(e) => measure(e.currentTarget)}
      className={cn('no-scrollbar overflow-x-auto', className)}
      style={mask ? { ...style, maskImage: mask, maskComposite: 'intersect' } : style}
    >
      {children}
    </Tag>
  )
}
