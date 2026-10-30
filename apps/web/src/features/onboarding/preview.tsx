import { type Channel, formatMoney, type InboxItem, type ProductItem, type ShopTeammate } from '@omni/shared'
import { Check } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import type { ReactNode } from 'react'
import { InstagramIcon, MessengerIcon, WhatsAppIcon } from '@/assets/brand-icons'
import { Logo } from '@/assets/logo'
import { ContactAvatar } from '@/features/inbox/channel'
import { ProductThumb } from '@/features/products/product-thumb'
import { cn } from '@/lib/utils'

/**
 * What a step's answers look like to customers and teammates, drawn live from the form as the owner types.
 * Illustrations only: nothing here calls the AI or sends anything.
 */

const ease = [0.22, 1, 0.36, 1] as const

/** A caption and the picture, centred in the preview column. */
export function PreviewFrame({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="flex w-full max-w-sm flex-col gap-4">
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{caption}</p>
      {children}
    </div>
  )
}

function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        'overflow-hidden rounded-2xl border bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04),0_18px_40px_-20px_rgb(0_0_0/0.2)]',
        className,
      )}
    >
      {children}
    </div>
  )
}

/** The shop's logo, or its first letter until there is one. */
function ShopMark({ logo, name, className }: { logo: string | null; name: string; className?: string }) {
  if (logo) return <img src={logo} alt="" className={cn('shrink-0 rounded-full border object-cover', className)} />
  if (!name.trim()) return <Logo className={cn('shrink-0 rounded-full [&_svg]:size-1/2', className)} />
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full bg-primary font-semibold text-primary-foreground uppercase',
        className,
      )}
    >
      {name.trim().charAt(0)}
    </span>
  )
}

type Line = { from: 'customer' | 'ai'; text?: string; empty?: string }

/** A chat thread. A line with no text yet shows what to fill in, so the picture fills up as the form does. */
function Thread({ lines }: { lines: Line[] }) {
  return (
    <div className="flex flex-col gap-2.5 p-4 text-[13px] leading-relaxed">
      <AnimatePresence initial={false}>
        {lines.map((line, i) => (
          <motion.div
            // biome-ignore lint/suspicious/noArrayIndexKey: lines are fixed per step; only their text changes.
            key={i}
            layout
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.35, ease }}
            className={cn('flex max-w-[85%] flex-col gap-1', line.from === 'ai' ? 'items-end self-end' : 'self-start')}
          >
            <p
              className={cn(
                'rounded-2xl px-3 py-2 break-words whitespace-pre-line',
                line.from === 'ai' ? 'rounded-br-md bg-muted ring-1 ring-border ring-inset' : 'rounded-bl-md bg-muted',
                !line.text && 'text-faint-foreground italic',
              )}
            >
              {line.text || line.empty}
            </p>
            {line.from === 'ai' && line.text && (
              <span className="text-[11px] font-medium text-muted-foreground">AI</span>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}

const clip = (text: string | undefined, max = 220) => {
  const t = text?.trim()
  if (!t) return undefined
  return t.length > max ? `${t.slice(0, max).trimEnd()}…` : t
}

/** Step "You": how teammates see them when they step into a chat. */
export function YouPreview({ name, image }: { name: string; image: string | null }) {
  const shown = name.trim() || 'You'
  return (
    <PreviewFrame caption="Your teammates see">
      <Card>
        <div className="flex items-center gap-2.5 border-b px-4 py-3">
          <ContactAvatar name="Priya Gurung" channel="instagram" size="sm" />
          <span className="text-sm font-medium">Priya Gurung</span>
        </div>
        <Thread lines={[{ from: 'customer', text: 'Can I talk to someone about a bulk order?' }]} />
        <div className="flex items-center justify-center gap-2 px-4 pb-4 text-xs text-muted-foreground">
          {image ? (
            <img src={image} alt="" className="size-5 rounded-full object-cover" />
          ) : (
            <ContactAvatar name={shown} size="sm" className="[&>span:first-child]:size-5" />
          )}
          <span>
            <span className="font-medium text-foreground">{shown}</span> joined the chat
          </span>
        </div>
      </Card>
    </PreviewFrame>
  )
}

/** Step "Your shop": the website chat as a visitor opens it, with the shop's name and logo. */
export function ShopPreview({ logo, name, category }: { logo: string | null; name: string; category: string }) {
  const shown = name.trim() || 'Your shop'
  return (
    <PreviewFrame caption="Customers see">
      <Card>
        <div className="flex items-center gap-3 bg-primary px-4 py-3.5 text-primary-foreground">
          <ShopMark logo={logo} name={name} className="size-9 border-primary-foreground/20 text-sm" />
          <span className="flex min-w-0 flex-col leading-tight">
            <span className="truncate font-semibold">{shown}</span>
            <span className="text-xs opacity-80">Replies in seconds</span>
          </span>
        </div>
        <Thread
          lines={[
            {
              from: 'ai',
              text: `Hi! Welcome to ${shown}. ${category ? `Looking for anything in ${category.toLowerCase()}?` : 'How can I help?'}`,
            },
          ]}
        />
        <div className="mx-4 mb-4 rounded-full border px-3.5 py-2 text-[13px] text-faint-foreground">
          Write a message…
        </div>
      </Card>
      <div className="flex justify-end">
        <ShopMark logo={logo} name={name} className="size-12 shadow-lg ring-4 ring-background" />
      </div>
    </PreviewFrame>
  )
}

/** Step "How you sell": the questions customers ask most, answered with the owner's own words. */
export function SellingPreview({
  delivery,
  payments,
  returns,
}: {
  delivery: string
  payments: string
  returns: string
}) {
  const lines: Line[] = [
    { from: 'customer', text: 'How much is delivery?' },
    { from: 'ai', text: clip(delivery), empty: 'Fill in Delivery to see the answer' },
    { from: 'customer', text: 'How can I pay?' },
    { from: 'ai', text: clip(payments), empty: 'Fill in Payment to see the answer' },
  ]
  if (returns.trim()) lines.push({ from: 'customer', text: 'Can I exchange it?' }, { from: 'ai', text: clip(returns) })
  return (
    <PreviewFrame caption="The AI answers with your words">
      <Card>
        <div className="flex items-center gap-2.5 border-b px-4 py-3">
          <ContactAvatar name="Bikash Shrestha" channel="whatsapp" size="sm" />
          <span className="text-sm font-medium">Bikash Shrestha</span>
        </div>
        <Thread lines={lines} />
      </Card>
    </PreviewFrame>
  )
}

/** Step "Connect AI": what each job looks like once a key covers it. */
export function AiPreview({ connected }: { connected: boolean }) {
  return (
    <PreviewFrame caption={connected ? 'Your AI is ready' : 'Once connected'}>
      <Card className={cn('transition-opacity', !connected && 'opacity-60')}>
        <div className="flex items-center gap-2.5 border-b px-4 py-3">
          <ContactAvatar name="Sam Lee" channel="widget" size="sm" />
          <span className="text-sm font-medium">Sam Lee</span>
        </div>
        <Thread
          lines={[
            { from: 'customer', text: 'Is this shawl real pashmina? 📷' },
            {
              from: 'ai',
              text: connected ? 'Yes, that’s real pashmina, the grey one. Want me to keep one for you?' : undefined,
              empty: 'Connect AI to see it reply',
            },
          ]}
        />
      </Card>
    </PreviewFrame>
  )
}

/** Step "Products": a customer asking for the first product, and the AI answering from the catalogue. */
export function ProductsPreview({ products, currency }: { products: ProductItem[]; currency: string }) {
  const first = products[0]
  const price = first ? formatMoney(Math.min(...first.variants.map((v) => v.price)), first.currency || currency) : ''
  const options = first?.variants.map((v) => v.label).filter(Boolean) ?? []
  return (
    <PreviewFrame caption="The AI sells from your list">
      <Card>
        <div className="flex items-center gap-2.5 border-b px-4 py-3">
          <ContactAvatar name="Anisha Rai" channel="messenger" size="sm" />
          <span className="text-sm font-medium">Anisha Rai</span>
        </div>
        <Thread
          lines={[
            { from: 'customer', text: first ? `Do you have the ${first.name.toLowerCase()}?` : 'What do you sell?' },
            {
              from: 'ai',
              text: first
                ? `Yes! ${first.name} is ${price}.${options.length > 1 ? ` It comes in ${options.slice(0, 3).join(', ')}.` : ''}`
                : undefined,
              empty: 'Add a product to see the answer',
            },
          ]}
        />
        {first && (
          <div className="mx-4 mb-4 flex items-center gap-3 rounded-xl border p-2.5">
            <ProductThumb name={first.name} src={first.images[0]} className="size-11 rounded-lg" />
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="truncate text-sm font-medium">{first.name}</span>
              <span className="text-xs text-muted-foreground">{price}</span>
            </span>
          </div>
        )}
      </Card>
    </PreviewFrame>
  )
}

const CHANNEL_MARKS: { channel: Channel; label: string; mark: ReactNode; on: string }[] = [
  { channel: 'whatsapp', label: 'WhatsApp', mark: <WhatsAppIcon className="size-5" />, on: 'bg-[#25D366] text-white' },
  {
    channel: 'instagram',
    label: 'Instagram',
    mark: <InstagramIcon className="size-5" />,
    on: 'bg-[linear-gradient(45deg,#F58529,#DD2A7B_50%,#8134AF)] text-white',
  },
  {
    channel: 'messenger',
    label: 'Messenger',
    mark: <MessengerIcon className="size-5" />,
    on: 'bg-[#0084FF] text-white',
  },
  {
    channel: 'widget',
    label: 'Website',
    mark: <Logo className="size-5 bg-transparent" />,
    on: 'bg-primary text-white',
  },
  {
    channel: 'email',
    label: 'Email',
    mark: <span className="text-sm font-semibold">@</span>,
    on: 'bg-foreground text-background',
  },
]

/** Step "Channel": every place customers can write from, lit up once connected. */
export function ChannelPreview({ inboxes }: { inboxes: InboxItem[] }) {
  const live = new Set(inboxes.filter((i) => !i.config.disconnectedAt).map((i) => i.channel))
  return (
    <PreviewFrame caption="All in one inbox">
      <Card className="p-2">
        {CHANNEL_MARKS.map(({ channel, label, mark, on }) => {
          const connected = live.has(channel)
          return (
            <div key={channel} className="flex items-center gap-3 rounded-xl px-2.5 py-2">
              <span
                className={cn(
                  'flex size-9 items-center justify-center rounded-xl transition-colors duration-500',
                  connected ? on : 'bg-muted text-faint-foreground',
                )}
              >
                {mark}
              </span>
              <span className={cn('flex-1 text-sm', connected ? 'font-medium' : 'text-muted-foreground')}>{label}</span>
              {connected && (
                <motion.span
                  initial={{ scale: 0.4, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  className="flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground"
                >
                  <Check className="size-3" strokeWidth={3} />
                </motion.span>
              )}
            </div>
          )
        })}
      </Card>
    </PreviewFrame>
  )
}

/** Step "Team": chats shared out, the AI on most and teammates on the rest. */
export function TeamPreview({ team }: { team: ShopTeammate[] }) {
  const people = team.slice(0, 3)
  const rows = [
    { customer: 'Bikash Shrestha', channel: 'whatsapp' as const, text: 'Order confirmed, thank you!', who: null },
    { customer: 'Priya Gurung', channel: 'instagram' as const, text: 'Bulk order for a wedding', who: people[0] },
    { customer: 'Sam Lee', channel: 'widget' as const, text: 'Where is my parcel?', who: people[1] ?? null },
  ]
  return (
    <PreviewFrame caption="Who's on each chat">
      <Card>
        {rows.map((row) => (
          <div key={row.customer} className="flex items-center gap-3 border-b px-4 py-3 last:border-b-0">
            <ContactAvatar name={row.customer} channel={row.channel} size="sm" />
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="truncate text-sm font-medium">{row.customer}</span>
              <span className="truncate text-xs text-muted-foreground">{row.text}</span>
            </span>
            {row.who ? (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                {row.who.image ? (
                  <img src={row.who.image} alt="" className="size-5 rounded-full object-cover" />
                ) : (
                  <ContactAvatar
                    name={row.who.name || row.who.email}
                    size="sm"
                    className="[&>span:first-child]:size-5"
                  />
                )}
                {row.who.name.split(' ')[0]}
              </span>
            ) : (
              <span className="rounded-[5px] bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                AI
              </span>
            )}
          </div>
        ))}
      </Card>
    </PreviewFrame>
  )
}
