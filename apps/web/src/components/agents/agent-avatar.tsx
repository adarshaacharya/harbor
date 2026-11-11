import { cn } from '@/lib/utils'

/**
 * Each agent's colour, so it reads the same in the chat, on Tasks and on its own page. The starter specialists have
 * their own; agents the owner makes get one from their key.
 */
const COLORS: Record<string, string> = {
  assistant: 'bg-primary',
  sales: 'bg-[oklch(0.62_0.13_250)] dark:bg-[oklch(0.72_0.11_250)]',
  marketing: 'bg-[oklch(0.62_0.15_300)] dark:bg-[oklch(0.72_0.13_300)]',
  stock: 'bg-[oklch(0.6_0.12_200)] dark:bg-[oklch(0.72_0.11_200)]',
  money: 'bg-[oklch(0.6_0.13_155)] dark:bg-[oklch(0.72_0.12_155)]',
}
const OTHERS = [
  'bg-[oklch(0.62_0.14_350)] dark:bg-[oklch(0.72_0.12_350)]',
  'bg-[oklch(0.64_0.13_80)] dark:bg-[oklch(0.74_0.12_80)]',
  'bg-[oklch(0.6_0.12_225)] dark:bg-[oklch(0.72_0.1_225)]',
  'bg-[oklch(0.6_0.1_120)] dark:bg-[oklch(0.72_0.1_120)]',
]
const colorOf = (key: string) =>
  COLORS[key] ?? OTHERS[[...key].reduce((sum, c) => sum + c.charCodeAt(0), 0) % OTHERS.length]

const SIZES = { sm: 'size-5 text-[10px]', md: 'size-6 text-[11px]', lg: 'size-8 text-[13px]' }

/** An agent's round initial in its colour; `working` adds a turning ring while it runs. */
export function AgentAvatar({
  agentKey,
  name,
  size = 'md',
  working = false,
  className,
}: {
  agentKey: string
  name: string
  size?: keyof typeof SIZES
  working?: boolean
  className?: string
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'relative flex shrink-0 items-center justify-center rounded-full font-semibold text-white',
        SIZES[size],
        colorOf(agentKey),
        className,
      )}
    >
      {working && (
        <span className="absolute -inset-[3px] animate-spin rounded-full border-2 border-primary border-r-transparent motion-reduce:animate-none" />
      )}
      {name.trim().charAt(0).toUpperCase() || 'A'}
    </span>
  )
}
