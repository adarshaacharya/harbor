import type { AgentIcon as AgentIconName } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import {
  BookOpen,
  Bot,
  CalendarDays,
  Clock,
  Coins,
  Compass,
  Gift,
  Globe,
  Heart,
  Image,
  Layers,
  LayoutGrid,
  type LucideIcon,
  Megaphone,
  MessageCircle,
  Package,
  Receipt,
  Ruler,
  Scale,
  Shield,
  Smartphone,
  Tag,
  ThumbsUp,
  Truck,
  Undo2,
  Users,
  Wallet,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { agentsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

const ICONS: Record<AgentIconName, LucideIcon> = {
  bot: Bot,
  'message-circle': MessageCircle,
  'layout-grid': LayoutGrid,
  compass: Compass,
  ruler: Ruler,
  truck: Truck,
  wallet: Wallet,
  undo: Undo2,
  calendar: CalendarDays,
  smartphone: Smartphone,
  package: Package,
  coins: Coins,
  megaphone: Megaphone,
  tag: Tag,
  gift: Gift,
  image: Image,
  layers: Layers,
  scale: Scale,
  'thumbs-up': ThumbsUp,
  heart: Heart,
  shield: Shield,
  clock: Clock,
  receipt: Receipt,
  users: Users,
  book: BookOpen,
  globe: Globe,
}

/** One of the agent icons as a plain line icon, e.g. on a Library card. */
export function AgentIcon({ name, className }: { name: AgentIconName; className?: string }) {
  const Icon = ICONS[name] ?? Bot
  return <Icon aria-hidden className={className} />
}

const SIZES = {
  sm: 'size-5 rounded-[5px]',
  md: 'size-6 rounded-[6px]',
  lg: 'size-8 rounded-[8px]',
  xl: 'size-10 rounded-[10px]',
}

/** A line icon in a quiet square: an agent's mark, or a Library entry's. */
export function IconTile({
  icon,
  size = 'md',
  className,
  children,
}: {
  icon: AgentIconName
  size?: keyof typeof SIZES
  className?: string
  children?: ReactNode
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'relative flex shrink-0 items-center justify-center bg-muted text-foreground ring-1 ring-border ring-inset [&>svg]:size-[58%]',
        SIZES[size],
        className,
      )}
    >
      <AgentIcon name={icon} />
      {children}
    </span>
  )
}

/**
 * An agent's mark: its line icon in a quiet square, the same in chat, on Tasks and on its own page. `working` adds a
 * live dot while it runs. The icon comes from the agent's row, so callers only name the agent.
 */
export function AgentAvatar({
  agentKey,
  icon,
  size = 'md',
  working = false,
  className,
}: {
  agentKey: string
  /** When the caller already has it; otherwise it is looked up from the shop's agents. */
  icon?: AgentIconName
  size?: keyof typeof SIZES
  working?: boolean
  className?: string
}) {
  const { data: agents } = useQuery({ ...agentsQuery, enabled: !icon })
  return (
    <IconTile icon={icon ?? agents?.find((a) => a.id === agentKey)?.icon ?? 'bot'} size={size} className={className}>
      {working && (
        <span className="absolute -end-0.5 -top-0.5 flex size-2">
          <span className="absolute inset-0 animate-ping rounded-full bg-success opacity-60 motion-reduce:animate-none" />
          <span className="relative size-2 rounded-full bg-success ring-2 ring-background" />
        </span>
      )}
    </IconTile>
  )
}
