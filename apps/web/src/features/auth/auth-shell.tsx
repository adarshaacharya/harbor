import { Check } from 'lucide-react'
import { Logo } from '@/assets/logo'
import { ContactAvatar } from '@/features/inbox/channel'

/**
 * Split auth layout: the form on the left, and on the right one short promise and a single chat the AI
 * answers at night and turns into an order. The names are made up.
 */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-svh bg-background lg:grid-cols-[1fr_1.1fr]">
      <div className="flex flex-col gap-10 p-6 sm:p-10">
        <div className="flex items-center gap-2">
          <Logo className="size-6 rounded-md [&_svg]:size-3.5" />
          <span className="text-sm font-semibold">Omnichannel</span>
        </div>
        <div className="mx-auto flex w-full max-w-[22rem] flex-1 flex-col justify-center gap-6">{children}</div>
        <p className="text-xs text-faint-foreground">Free and open source</p>
      </div>

      <div className="hidden flex-col items-center justify-center gap-12 border-s bg-sidebar p-12 lg:flex xl:p-16">
        <div className="flex w-full max-w-md flex-col gap-3">
          <h2 className="text-[2rem] leading-[1.15] font-semibold tracking-tight text-balance">
            Every chat answered, even while you sleep.
          </h2>
          <p className="text-[15px] text-muted-foreground">
            WhatsApp, Instagram, Messenger and your website, in one inbox.
          </p>
        </div>
        <NightChat />
      </div>
    </div>
  )
}

/** One customer chat at 2 a.m.: a question, the AI's answer, and the order waiting for the morning. */
function NightChat() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none w-full max-w-md overflow-hidden rounded-2xl border bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04),0_16px_40px_-16px_rgb(0_0_0/0.16)] select-none"
    >
      <div className="flex items-center gap-2.5 border-b px-4 py-3">
        <ContactAvatar name="Bikash Shrestha" channel="whatsapp" size="sm" />
        <span className="text-sm font-medium">Bikash Shrestha</span>
        <span className="ms-auto text-xs text-faint-foreground tabular-nums">2:14 AM</span>
      </div>
      <div className="flex flex-col gap-3 p-4 text-[13px] leading-relaxed">
        <p className="max-w-[80%] self-start rounded-2xl rounded-bl-md bg-muted px-3 py-2">
          Do you have the blue kurta in XL?
        </p>
        <div className="flex max-w-[80%] flex-col items-end gap-1 self-end">
          <p className="rounded-2xl rounded-br-md bg-ai-soft px-3 py-2 ring-1 ring-ai/15 ring-inset">
            Yes! Blue, XL is NPR 2,600 and 3 are left. Shall I keep one for you?
          </p>
          <span className="text-[11px] text-faint-foreground">Your AI</span>
        </div>
        <p className="max-w-[80%] self-start rounded-2xl rounded-bl-md bg-muted px-3 py-2">Yes please 🙏</p>
      </div>
      <div className="flex items-center gap-3 border-t bg-sidebar/60 px-4 py-3">
        <span className="flex size-7 items-center justify-center rounded-full bg-success/15 text-success-foreground">
          <Check className="size-3.5" strokeWidth={3} />
        </span>
        <span className="flex flex-col leading-tight">
          <span className="text-sm font-medium">New order · NPR 2,600</span>
          <span className="text-xs text-muted-foreground">Ready for you in the morning</span>
        </span>
      </div>
    </div>
  )
}
