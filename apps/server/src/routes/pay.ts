import { type Db, eq, getWorkspace, inShop, payments } from '@harbor/db'
import { log } from '@harbor/log'
import { PaymentError } from '@harbor/payments'
import {
  amountsDue,
  confirmAttempt,
  customerEmail,
  enabledProviders,
  paymentByToken,
  startAttempt,
  supports,
} from '@harbor/payments/service'
import { formatMoney, type OrderView } from '@harbor/shared'
import { Hono } from 'hono'
import { createMiddleware } from 'hono/factory'
import { html, raw } from 'hono/html'
import type { PgBoss } from 'pg-boss'
import { rateLimit } from '../rate-limit.ts'

const brand: Record<string, { bg: string; fg: string }> = {
  khalti: { bg: '#5C2D91', fg: '#fff' },
  esewa: { bg: '#60BB46', fg: '#fff' },
  stripe: { bg: '#635BFF', fg: '#fff' },
  paypal: { bg: '#003087', fg: '#fff' },
  mollie: { bg: '#000000', fg: '#fff' },
  razorpay: { bg: '#0C2451', fg: '#fff' },
  paystack: { bg: '#011B33', fg: '#fff' },
  flutterwave: { bg: '#F5A623', fg: '#111' },
  xendit: { bg: '#4573FF', fg: '#fff' },
}

const lineName = (l: OrderView['lines'][number]) =>
  l.variantLabel === 'Default' ? l.productName : `${l.productName} (${l.variantLabel})`

function page(title: string, body: ReturnType<typeof html>) {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>${title}</title>
        <style>
          :root { color-scheme: light; --fg:#1a1a1a; --muted:#6b6b6b; --line:#ececec; --bg:#f6f6f4; }
          * { box-sizing: border-box; }
          body { margin:0; font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; color:var(--fg); background:var(--bg);
            min-height:100vh; display:flex; align-items:flex-start; justify-content:center; padding:32px 16px; }
          .card { width:100%; max-width:420px; background:#fff; border:1px solid var(--line); border-radius:16px; padding:24px; }
          .shop { font-size:13px; color:var(--muted); margin:0 0 4px; }
          h1 { font-size:20px; margin:0 0 16px; letter-spacing:-0.01em; }
          .row { display:flex; justify-content:space-between; gap:12px; padding:8px 0; border-top:1px solid var(--line); font-size:14px; }
          .row span:last-child { white-space:nowrap; font-variant-numeric:tabular-nums; }
          .total { font-weight:600; font-size:16px; }
          .muted { color:var(--muted); font-size:13px; }
          .pay { margin-top:20px; display:grid; gap:10px; }
          button { width:100%; border:0; border-radius:10px; padding:13px 16px; font:600 15px system-ui,sans-serif; cursor:pointer; }
          .notice { border-radius:10px; padding:12px 14px; font-size:14px; margin:0 0 16px; }
          .ok { background:#e8f6ec; color:#17602f; } .warn { background:#fdf3e1; color:#7a4b00; } .err { background:#fdecec; color:#a12a2a; }
          .big { font-size:40px; text-align:center; margin:4px 0 8px; }
          .choice { border:0; padding:0; margin:0 0 4px; display:grid; gap:8px; }
          .choice label { display:flex; gap:10px; align-items:flex-start; border:1px solid var(--line); border-radius:10px; padding:12px 14px; cursor:pointer; font-size:14px; }
          .choice label:has(input:checked) { border-color:var(--fg); }
          .choice input { margin-top:3px; accent-color:var(--fg); }
          .choice span { display:grid; font-weight:600; } .choice small { font-weight:400; color:var(--muted); font-size:13px; }
          .email { display:grid; gap:6px; font-size:14px; font-weight:600; margin-bottom:4px; }
          .email input { border:1px solid var(--line); border-radius:10px; padding:12px 14px; font:15px system-ui,sans-serif; }
          .email small { font-weight:400; color:var(--muted); font-size:13px; }
        </style>
      </head>
      <body><main class="card">${body}</main></body>
    </html>`
}

/** Public pages customers open from the payment link the AI or a teammate sent them. */
export function payRoutes({ db, boss }: { db: Db; boss: PgBoss }) {
  const app = new Hono()
  const startLimit = rateLimit({ windowMs: 60_000, max: 10 })

  // The link's token says which shop it belongs to; the page then runs inside that shop.
  const inLinkShop = createMiddleware(async (c, next) => {
    const [link] = await db
      .select({ shopId: payments.shopId })
      .from(payments)
      .where(eq(payments.token, c.req.param('token') ?? ''))
    if (!link) return c.html(page('Payment link', html`<h1>This link does not exist</h1>`), 404)
    await inShop(link.shopId, () => next())
  })
  app.use('/:token', inLinkShop)
  app.use('/:token/*', inLinkShop)

  app.get('/:token', async (c) => {
    const found = await paymentByToken(db, c.req.param('token'))
    const shop = (await getWorkspace(db)).name
    if (!found)
      return c.html(page('Payment link', html`<p class="shop">${shop}</p><h1>This link does not exist</h1>`), 404)
    const { payment, order } = found
    const paid = payment.status === 'paid' || order.paymentStatus === 'paid'
    const providers = paid ? [] : (await enabledProviders(db)).filter((p) => supports(p, order.currency))
    const canceled = c.req.query('canceled') === '1'
    const { due, advance, deposit } = await amountsDue(db, order)
    const money = (n: number) => formatMoney(n, order.currency)
    // Some providers send a receipt by email; ask only when one of them is offered and we don't have it.
    const askEmail = providers.some((p) => p.needsEmail) && !(await customerEmail(db, order.contact.id))
    const needing = providers.filter((p) => p.needsEmail).map((p) => p.label)
    return c.html(
      page(
        `Order #${order.number}`,
        html`<p class="shop">${shop}</p>
          <h1>Order #${order.number}</h1>
          ${paid ? html`<p class="notice ok">Paid. Thank you!</p>` : ''}
          ${order.status === 'cancelled' ? html`<p class="notice err">This order was cancelled.</p>` : ''}
          ${canceled && !paid ? html`<p class="notice warn">Payment was not completed. You can try again.</p>` : ''}
          ${order.lines.map(
            (l) =>
              html`<div class="row"><span>${l.quantity} × ${lineName(l)}</span><span>${formatMoney(l.unitPrice * l.quantity, order.currency)}</span></div>`,
          )}
          ${
            order.deliveryFee > 0
              ? html`<div class="row"><span>Delivery</span><span>${formatMoney(order.deliveryFee, order.currency)}</span></div>`
              : ''
          }
          <div class="row total"><span>Total</span><span>${formatMoney(order.total, order.currency)}</span></div>
          ${
            !paid && order.amountPaid > 0
              ? html`<div class="row"><span>Paid</span><span>${money(order.amountPaid)}</span></div>
                <div class="row total"><span>Left to pay</span><span>${money(due)}</span></div>`
              : ''
          }
          ${
            !paid && order.status !== 'cancelled'
              ? providers.length
                ? html`<form method="post" class="pay">
                  ${
                    advance
                      ? html`<fieldset class="choice">
                          <label><input type="radio" name="part" value="advance" checked />
                            <span>Pay ${money(advance)} ${deposit ? 'deposit ' : ''}now<small>The rest, ${money(order.total - advance)}, ${deposit ? 'when it’s ready' : 'on delivery'}</small></span></label>
                          <label><input type="radio" name="part" value="full" />
                            <span>Pay the full ${money(due)}</span></label>
                        </fieldset>`
                      : ''
                  }
                  ${
                    askEmail
                      ? html`<label class="email">Your email
                          <input type="email" name="email" maxlength="254" autocomplete="email" />
                          <small>Needed for ${needing.join(' and ')}</small></label>`
                      : ''
                  }
                  ${providers.map(
                    (p) =>
                      html`<button formaction="/pay/${payment.token}/start/${p.id}" style="background:${brand[p.id]?.bg};color:${brand[p.id]?.fg}">Pay with ${p.label}</button>`,
                  )}
                </form>
                <p class="muted" style="margin-top:14px">You will return here after paying.</p>`
                : html`<p class="notice warn" style="margin-top:16px">Online payment is not available right now. Please reply in your chat.</p>`
              : ''
          }`,
      ),
    )
  })

  app.post('/:token/start/:provider', async (c) => {
    const token = c.req.param('token')
    if (!startLimit(c.req.header('x-forwarded-for') ?? token))
      return c.text('Too many attempts, please wait a minute', 429)
    try {
      const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>)
      const part = form.part === 'advance' ? 'advance' : 'full'
      // Typed by the customer: only used when it looks like an email.
      const typed = typeof form.email === 'string' ? form.email.trim().slice(0, 254) : ''
      const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typed) ? typed : undefined
      const started = await startAttempt(db, token, c.req.param('provider'), part, email)
      if (started.kind === 'redirect') return c.redirect(started.url, 303)
      // eSewa takes a posted form, so the browser submits it straight away.
      return c.html(
        page(
          'Opening eSewa…',
          html`<p>Opening eSewa…</p>
            <form id="pay" method="post" action="${started.action}">
              ${Object.entries(started.fields).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}" />`)}
              <noscript><button>Continue to eSewa</button></noscript>
            </form>
            ${raw('<script>document.getElementById("pay").submit()</script>')}`,
        ),
      )
    } catch (err) {
      const message = err instanceof PaymentError ? err.message : 'Could not start the payment'
      if (!(err instanceof PaymentError)) log.error('[pay] start failed', err)
      return c.html(page('Payment', html`<p class="notice err">${message}</p><a href="/pay/${token}">Back</a>`), 400)
    }
  })

  // Every provider sends the buyer back here; the provider's status API decides whether it was paid.
  app.get('/:token/return/:attempt', async (c) => {
    const token = c.req.param('token')
    try {
      const result = await confirmAttempt(db, boss, c.req.param('attempt'), c.req.query())
      if (!result.paid) return c.redirect(`/pay/${token}?canceled=1`, 303)
      return c.html(
        page(
          'Payment received',
          html`<div class="big">✓</div>
            <h1 style="text-align:center">Payment received</h1>
            <p class="muted" style="text-align:center">Thank you! You can close this page and go back to your chat.</p>`,
        ),
      )
    } catch (err) {
      log.error('[pay] confirm failed', err)
      return c.html(
        page(
          'Payment',
          html`<p class="notice warn">We could not confirm the payment yet. If money left your account, it will show as paid within a few minutes.</p>`,
        ),
      )
    }
  })

  return app
}
