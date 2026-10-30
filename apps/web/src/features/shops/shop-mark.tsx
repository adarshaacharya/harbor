import { cn } from '@/lib/utils'

/** A square with the shop's first letter, so shops are told apart at a glance. */
export function ShopMark({ name, logo, className }: { name: string; logo?: string | null; className?: string }) {
  if (logo) return <img src={logo} alt="" className={cn('size-5 shrink-0 rounded-[5px] object-cover', className)} />
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-primary/12 text-[11px] font-semibold text-primary uppercase',
        className,
      )}
    >
      {name.trim().charAt(0) || '·'}
    </span>
  )
}
