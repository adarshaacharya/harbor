import type { Channel } from '@harbor/shared'
import { differenceInCalendarDays, format, isToday } from 'date-fns'
import { Globe, Mail } from 'lucide-react'
import type { ComponentType, CSSProperties } from 'react'
import { InstagramIcon, MessengerIcon, WhatsAppIcon } from '@/assets/brand-icons'
import { cn, getDisplayNameInitials } from '@/lib/utils'

type ChannelIcon = ComponentType<{ className?: string; strokeWidth?: number }>

/** Each channel's name, mark and colour. WhatsApp, Instagram and Messenger use their own brand marks. */
export const channelMeta: Record<Channel, { label: string; icon: ChannelIcon; className: string }> = {
  whatsapp: { label: 'WhatsApp', icon: WhatsAppIcon, className: 'bg-[#25D366] text-white' },
  instagram: {
    label: 'Instagram',
    icon: InstagramIcon,
    className: 'bg-[linear-gradient(45deg,#F58529,#DD2A7B_50%,#8134AF)] text-white',
  },
  messenger: { label: 'Messenger', icon: MessengerIcon, className: 'bg-[#0084FF] text-white' },
  email: { label: 'Email', icon: Mail, className: 'bg-muted-foreground text-background' },
  widget: { label: 'Website chat', icon: Globe, className: 'bg-primary text-primary-foreground' },
}

export function contactLabel(contact: { name: string | null; phone: string | null }) {
  return contact.name ?? contact.phone ?? 'Unknown'
}

/** Stable hue per name, so a customer keeps the same avatar colour everywhere. */
export function hueFor(name: string) {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) % 360
  return hash
}

const sizes = {
  sm: { box: 'size-6 text-[10px]', badge: 'size-3 [&_svg]:size-2' },
  md: { box: 'size-9 text-xs', badge: 'size-4 [&_svg]:size-2.5' },
  lg: { box: 'size-11 text-sm', badge: 'size-4.5 [&_svg]:size-2.5' },
}

/** Initials avatar in the customer's colour, with the channel they wrote from in the corner. */
export function ContactAvatar({
  name,
  channel,
  size = 'md',
  className,
}: {
  name: string
  channel?: Channel
  size?: keyof typeof sizes
  className?: string
}) {
  const meta = channel ? channelMeta[channel] : undefined
  return (
    <span className={cn('relative inline-flex h-fit shrink-0', className)}>
      <span
        style={{ '--avatar-h': hueFor(name) } as CSSProperties}
        className={cn(
          'flex items-center justify-center rounded-full font-semibold',
          'bg-[oklch(0.93_0.04_var(--avatar-h))] text-[oklch(0.42_0.1_var(--avatar-h))]',
          'dark:bg-[oklch(0.33_0.05_var(--avatar-h))] dark:text-[oklch(0.86_0.07_var(--avatar-h))]',
          sizes[size].box,
        )}
        aria-hidden="true"
      >
        {getDisplayNameInitials(name)}
      </span>
      {meta && (
        <span
          title={meta.label}
          className={cn(
            'absolute -end-0.5 -bottom-0.5 flex items-center justify-center rounded-full ring-2 ring-background',
            meta.className,
            sizes[size].badge,
          )}
        >
          <meta.icon strokeWidth={2.5} />
        </span>
      )}
    </span>
  )
}

/** Compact list timestamps: "now", "5m", "3h", "Yesterday", "Mon", "12 Oct". */
export function shortTime(iso: string) {
  const date = new Date(iso)
  const minutes = Math.floor((Date.now() - date.getTime()) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  if (isToday(date)) return `${Math.floor(minutes / 60)}h`
  const days = differenceInCalendarDays(new Date(), date)
  if (days === 1) return 'Yesterday'
  if (days < 7) return format(date, 'EEE')
  return format(date, 'd MMM')
}
