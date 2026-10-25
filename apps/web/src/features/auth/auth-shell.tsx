import { Bot, Check, Package, UserRound } from 'lucide-react'
import { Logo } from '@/assets/logo'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Message, MessageContent, MessageFooter } from '@/components/ui/message'

/**
 * Split auth layout: the form on the left, a brand panel on the right that shows
 * the product doing its job (a customer DM answered by the AI).
 */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-svh lg:grid-cols-[1fr_1.1fr]">
      <div className="flex flex-col gap-10 p-6 sm:p-10">
        <div className="flex items-center gap-2">
          <Logo />
          <span className="text-lg font-semibold tracking-tight">Omnichannel</span>
        </div>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6">{children}</div>
        <p className="text-xs text-muted-foreground">Free and open source · Self-hosted · Your data stays yours</p>
      </div>

      <div className="relative hidden overflow-hidden bg-primary text-primary-foreground lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div
          aria-hidden
          className="pointer-events-none absolute -top-24 -right-24 size-96 rounded-full bg-primary-foreground/10"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-32 -left-16 size-80 rounded-full bg-primary-foreground/5"
        />

        <div className="relative flex max-w-md flex-col gap-3">
          <h2 className="text-4xl leading-tight font-bold tracking-tight">
            Every customer chat. One inbox. An AI that sells.
          </h2>
          <p className="text-primary-foreground/80">
            WhatsApp, Instagram, Messenger and email in one place. The AI answers from your catalogue, remembers each
            customer and hands over when a human is needed.
          </p>
        </div>

        <div className="relative flex max-w-md flex-col gap-3 rounded-2xl bg-background p-5 text-foreground shadow-2xl">
          <div className="flex items-center gap-2 text-sm font-medium">
            <span className="size-2 rounded-full bg-primary" />
            Bikash · WhatsApp
          </div>
          <Message align="start">
            <MessageContent>
              <Bubble variant="muted">
                <BubbleContent>Blue kurta XL ma cha? Price kati ho?</BubbleContent>
              </Bubble>
              <MessageFooter>
                <UserRound className="me-1 size-3" />
                Customer
              </MessageFooter>
            </MessageContent>
          </Message>
          <Message align="end">
            <MessageContent>
              <Bubble variant="tinted" align="end">
                <BubbleContent>
                  Cha! Cotton Kurta, Blue / XL: NPR 2,600. 3 ota baki. Jhamsikhel mai pathaune?
                </BubbleContent>
              </Bubble>
              <MessageFooter>
                <Bot className="me-1 size-3" />
                AI reply
              </MessageFooter>
            </MessageContent>
          </Message>
          <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-1">
              <Package className="size-3" /> Searched catalogue
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-1">
              <Check className="size-3" /> Remembered size and address
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
