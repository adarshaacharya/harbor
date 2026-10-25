import { Bot, ShoppingBag, Sparkles, UserRound } from 'lucide-react'
import { Logo } from '@/assets/logo'
import { ContactAvatar } from '@/features/inbox/channel'

/**
 * Split auth layout: the form on the left, and on the right a small, static picture of the inbox
 * at work (a customer chat the AI answers and turns into an order). The names are made up.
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
        <p className="text-xs text-faint-foreground">Free and open source · Self-hosted · Your data stays yours</p>
      </div>

      <div className="relative hidden flex-col justify-center gap-10 overflow-hidden border-s bg-sidebar p-12 lg:flex xl:p-16">
        <div className="flex max-w-md flex-col gap-3">
          <h2 className="text-3xl font-semibold tracking-tight text-balance">
            Every customer chat in one inbox, with an AI that sells.
          </h2>
          <p className="text-[15px] text-muted-foreground text-pretty">
            WhatsApp, Instagram, Messenger, email and your website. The AI answers from your products, remembers each
            customer and hands over when a person is needed.
          </p>
        </div>

        <InboxPreview />
      </div>
    </div>
  )
}

/** A non-interactive miniature of the inbox in the app's own visual language. */
function InboxPreview() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none grid max-w-xl grid-cols-[11rem_1fr] overflow-hidden rounded-xl border bg-card shadow-[0_24px_48px_-12px_rgb(0_0_0/0.18)] select-none"
    >
      <div className="flex flex-col border-e">
        <div className="flex h-9 items-center gap-1.5 border-b px-3 text-xs font-semibold">
          Inbox
          <span className="size-1.5 rounded-full bg-success" />
        </div>
        {[
          { name: 'Bikash Shrestha', channel: 'whatsapp' as const, text: 'Blue kurta XL ma cha?', active: true },
          { name: 'Priya Gurung', channel: 'instagram' as const, text: 'AI: Yes, we deliver to…' },
          { name: 'Sam Lee', channel: 'widget' as const, text: 'AI: The shawl is NPR…' },
        ].map((row) => (
          <div key={row.name} className={`flex gap-2 px-2.5 py-2 ${row.active ? 'bg-accent' : ''}`}>
            <ContactAvatar name={row.name} channel={row.channel} size="sm" />
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-[11px] font-medium">{row.name}</span>
              <span className="truncate text-[10px] text-muted-foreground">{row.text}</span>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-col">
        <div className="flex h-9 items-center gap-2 border-b px-3">
          <span className="text-xs font-semibold">Bikash Shrestha</span>
          <span className="ms-auto flex items-center gap-1 rounded-full bg-ai-soft px-1.5 py-0.5 text-[10px] font-medium text-ai">
            <Bot className="size-3" />
            AI replying
          </span>
        </div>
        <div className="flex flex-col gap-2 p-3 text-[11px] leading-relaxed">
          <div className="flex flex-col items-start">
            <span className="max-w-[85%] rounded-2xl rounded-bl-md bg-muted px-2.5 py-1.5">
              Blue kurta XL ma cha? Price kati ho?
            </span>
            <span className="mt-0.5 flex items-center gap-1 text-[9px] text-faint-foreground">
              <UserRound className="size-2.5" />
              Customer
            </span>
          </div>
          <div className="flex flex-col items-end">
            <span className="max-w-[85%] rounded-2xl rounded-br-md bg-ai-soft px-2.5 py-1.5 ring-1 ring-ai/15 ring-inset">
              Cha! Cotton Kurta, Blue / XL: NPR 2,600. 3 ota baki. Order garne?
            </span>
            <span className="mt-0.5 flex items-center gap-1 text-[9px] text-faint-foreground">
              <Sparkles className="size-2.5 text-ai" />
              AI · searched products
            </span>
          </div>
          <div className="my-1 flex justify-center">
            <span className="flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[9px] text-muted-foreground">
              <ShoppingBag className="size-2.5" />
              Order #1042 placed by AI · awaiting approval
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
