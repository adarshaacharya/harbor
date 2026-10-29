import { Check, Globe, MessageCircle, PackageCheck, Truck } from 'lucide-react'
import { InstagramIcon, MessengerIcon, WhatsAppIcon } from '@/assets/brand-icons'
import { Logo } from '@/assets/logo'
import { ContactAvatar } from '@/features/inbox/channel'
import { cn } from '@/lib/utils'

/**
 * Split auth layout: the form on the left; on the right one promise and a small scene of the shop's AI at
 * work: a chat it is answering, the order it took, and what the rest of it is doing. The names are made up.
 */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-svh bg-background lg:grid-cols-[1fr_1.15fr]">
      <div className="flex flex-col gap-10 p-6 sm:p-10">
        <div className="flex items-center gap-2">
          <Logo className="size-6 rounded-md [&_svg]:size-3.5" />
          <span className="text-sm font-semibold">Omnichannel</span>
        </div>
        <div className="mx-auto flex w-full max-w-[22rem] flex-1 flex-col justify-center gap-6">{children}</div>
        <p className="text-xs text-faint-foreground">Free and open source</p>
      </div>

      <div className="relative hidden flex-col items-center justify-center gap-14 overflow-hidden border-s bg-sidebar p-12 lg:flex xl:p-16">
        {/* A faint dot grid, fading out toward the edges. */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[radial-gradient(var(--border)_1px,transparent_1px)] [mask-image:radial-gradient(ellipse_at_center,black_30%,transparent_75%)] bg-size-[18px_18px]"
        />
        <div className="relative flex w-full max-w-lg flex-col gap-3">
          <h2 className="text-[2.125rem] leading-[1.1] font-semibold tracking-tight text-balance">
            An AI team for your shop.
          </h2>
          <p className="max-w-md text-[15px] text-muted-foreground text-pretty">
            It answers customers, takes orders and follows up, day and night. You just approve.
          </p>
          <div className="mt-2 flex items-center gap-2">
            {CHANNELS.map(({ label, icon: Icon, className }) => (
              <span
                key={label}
                title={label}
                className={cn('flex size-9 items-center justify-center rounded-xl shadow-xs', className)}
              >
                <Icon className="size-[18px]" aria-label={label} />
              </span>
            ))}
          </div>
        </div>
        <Scene />
      </div>
    </div>
  )
}

const CHANNELS = [
  { label: 'WhatsApp', icon: WhatsAppIcon, className: 'bg-[#25D366] text-white' },
  {
    label: 'Instagram',
    icon: InstagramIcon,
    className: 'bg-[linear-gradient(45deg,#F58529,#DD2A7B_50%,#8134AF)] text-white',
  },
  { label: 'Messenger', icon: MessengerIcon, className: 'bg-[#0084FF] text-white' },
  { label: 'Your website', icon: Globe, className: 'bg-card text-foreground ring-1 ring-border' },
]

/** Not interactive: a chat in the middle, the order it produced on top, and the AI's other work below. */
function Scene() {
  return (
    <div aria-hidden="true" className="pointer-events-none relative h-[25rem] w-full max-w-lg select-none">
      <Card className="absolute inset-x-6 top-6">
        <div className="flex items-center gap-2.5 border-b px-4 py-3">
          <ContactAvatar name="Bikash Shrestha" channel="whatsapp" size="sm" />
          <span className="text-sm font-medium">Bikash Shrestha</span>
          <span className="text-xs text-faint-foreground tabular-nums">2:14 AM</span>
        </div>
        <div className="flex flex-col gap-2.5 p-4 pb-16 text-[13px] leading-relaxed">
          <p className="max-w-[78%] self-start rounded-2xl rounded-bl-md bg-muted px-3 py-2">
            Do you have the blue kurta in XL?
          </p>
          <div className="flex max-w-[78%] flex-col items-end gap-1 self-end">
            <p className="rounded-2xl rounded-br-md bg-ai-soft px-3 py-2 ring-1 ring-ai/15 ring-inset">
              Yes! XL is NPR 2,600 and 3 are left. Shall I keep one for you?
            </p>
            <span className="text-[11px] font-medium text-ai">AI</span>
          </div>
          <p className="max-w-[78%] self-start rounded-2xl rounded-bl-md bg-muted px-3 py-2">Yes please 🙏</p>
        </div>
      </Card>

      {/* The order, waiting for a yes. */}
      <Card className="absolute -top-2 -right-2 w-60 rotate-[1.5deg] p-3.5">
        <div className="flex items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-[oklch(0.62_0.12_250)] text-[10px] font-semibold text-white">
            XL
          </span>
          <span className="flex min-w-0 flex-col leading-tight">
            <span className="truncate text-sm font-medium">Cotton Kurta, Blue</span>
            <span className="text-xs text-muted-foreground">NPR 2,600 · Bikash</span>
          </span>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <span className="flex h-7 flex-1 items-center justify-center gap-1 rounded-md bg-primary text-xs font-medium text-primary-foreground">
            <Check className="size-3.5" strokeWidth={2.5} />
            Approve order
          </span>
        </div>
      </Card>

      {/* What the rest of the team is doing right now. */}
      <Card className="absolute bottom-0 -left-2 w-72 -rotate-[1deg] p-1.5">
        <Task icon={MessageCircle} channel="instagram" who="Priya" text="Answering about delivery" />
        <Task icon={Truck} channel="messenger" who="Sam" text="Sharing his tracking link" />
        <Task icon={PackageCheck} who="Stock" text="Silk Saree is running low" done />
      </Card>
    </div>
  )
}

function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        'overflow-hidden rounded-2xl border bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04),0_18px_40px_-18px_rgb(0_0_0/0.22)]',
        className,
      )}
    >
      {children}
    </div>
  )
}

function Task({
  icon: Icon,
  channel,
  who,
  text,
  done,
}: {
  icon: typeof Truck
  channel?: 'instagram' | 'messenger'
  who: string
  text: string
  done?: boolean
}) {
  return (
    <div className="flex items-center gap-2.5 rounded-xl px-2.5 py-2">
      {channel ? (
        <ContactAvatar name={who} channel={channel} size="sm" />
      ) : (
        <span className="flex size-6 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Icon className="size-3.5" />
        </span>
      )}
      <span className="min-w-0 flex-1 truncate text-[13px]">
        <span className="font-medium">{who}</span> <span className="text-muted-foreground">· {text}</span>
      </span>
      {done ? (
        <Check className="size-3.5 text-muted-foreground" />
      ) : (
        <span className="relative flex size-2">
          <span className="absolute inset-0 animate-ping rounded-full bg-ai/50 motion-reduce:hidden" />
          <span className="relative size-2 rounded-full bg-ai" />
        </span>
      )}
    </div>
  )
}
