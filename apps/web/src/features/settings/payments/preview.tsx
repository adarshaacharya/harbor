import { advanceFor, formatMoney, type PaymentSettings } from '@harbor/shared'
import { ImageIcon, Link2 } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { KIND } from './methods'
import { ProviderMark } from './providers'

const ease = [0.22, 1, 0.36, 1] as const

/** What a customer gets when they ask how to pay, drawn live from the settings. An illustration only. */
export function PaymentPreview({ settings, currency }: { settings: PaymentSettings; currency: string }) {
  const methods = settings.methods.filter((m) => m.enabled)
  const online = settings.providers.filter((p) => p.enabled)
  const qrs = methods.filter((m) => m.qrImage)
  const empty = methods.length === 0 && online.length === 0
  // A typical order of this shop's, raised to show an advance that only applies to larger orders. A shop with
  // no orders or prices yet gets the reply without figures.
  const rule = methods.find((m) => m.kind === 'cash')?.advance
  const sample = settings.sampleTotal ?? rule?.minTotal ?? null
  const total = sample === null ? null : Math.max(sample, rule?.minTotal ?? 0)
  const advance = total === null ? null : advanceFor(total, rule)
  const money = (n: number) => formatMoney(n, currency)

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">What customers get</p>
      <div className="flex flex-col gap-2.5 rounded-3xl border bg-muted/40 p-4 text-sm leading-relaxed">
        <span className="self-end rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-primary-foreground">
          How do I pay?
        </span>
        <motion.div
          layout
          transition={{ duration: 0.3, ease }}
          className="flex max-w-[94%] flex-col gap-3 self-start rounded-2xl rounded-bl-md border bg-background px-4 py-3 shadow-xs"
        >
          {empty ? (
            <span className="text-muted-foreground">A teammate will send you the payment details.</span>
          ) : (
            <>
              {total === null ? (
                <span>{rule ? 'Please pay an advance now and the rest on delivery:' : 'You can pay:'}</span>
              ) : advance ? (
                <span>
                  Order #1042 is {money(total)}. Please pay{' '}
                  <span className="font-semibold tabular-nums">{money(advance)}</span> now as an advance and{' '}
                  {money(total - advance)} on delivery:
                </span>
              ) : (
                <span>
                  Order #1042 is <span className="font-semibold tabular-nums">{money(total)}</span>. You can pay:
                </span>
              )}
              <AnimatePresence initial={false}>
                {qrs.length > 0 && (
                  <motion.div
                    key="qrs"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="flex gap-2"
                  >
                    {qrs.slice(0, 3).map((m) => (
                      <img
                        key={m.id}
                        src={m.qrImage ?? ''}
                        alt=""
                        className="size-32 rounded-xl border bg-white object-contain p-1.5"
                      />
                    ))}
                  </motion.div>
                )}
                {online.length > 0 && (
                  <motion.span
                    key="online"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="flex items-center gap-2 rounded-xl border px-3 py-2"
                  >
                    <Link2 className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-primary underline underline-offset-2">
                      Pay online
                    </span>
                    <span className="flex -space-x-1">
                      {online.map((p) => (
                        <ProviderMark
                          key={p.provider}
                          provider={p.provider}
                          className="size-5 rounded-full p-0.5 ring-2 ring-background"
                        />
                      ))}
                    </span>
                  </motion.span>
                )}
                {methods.map((m) => {
                  const Icon = KIND[m.kind].icon
                  return (
                    <motion.span
                      key={m.id}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="flex items-start gap-2.5"
                    >
                      <Icon className="mt-1 size-4 shrink-0 text-muted-foreground" />
                      <span className="flex min-w-0 flex-col">
                        <span className="font-medium">{m.name}</span>
                        {[m.holder, m.account, m.instructions].some(Boolean) && (
                          <span className="line-clamp-2 text-muted-foreground">
                            {[m.holder, m.account, m.instructions].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </span>
                    </motion.span>
                  )
                })}
              </AnimatePresence>
            </>
          )}
        </motion.div>
        {methods.length > 0 && (
          <span className="flex items-center gap-1.5 self-end rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-primary-foreground">
            <ImageIcon className="size-4" /> Payment screenshot
          </span>
        )}
        {methods.length > 0 && (
          <span className="mx-auto mt-1 rounded-full bg-background px-3 py-1.5 text-center text-xs text-muted-foreground shadow-xs">
            You check the money arrived, then tap <span className="font-medium text-foreground">Mark paid</span>
          </span>
        )}
      </div>
    </div>
  )
}
