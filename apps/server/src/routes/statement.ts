import { customerBalance, type Db, getWorkspace, inShop, statementContact } from '@harbor/db'
import { PaymentError } from '@harbor/payments'
import { paymentOptions } from '@harbor/payments/service'
import { describePaymentMethod, formatMoney } from '@harbor/shared'
import { Hono } from 'hono'
import { createMiddleware } from 'hono/factory'
import { html } from 'hono/html'

function page(title: string, body: ReturnType<typeof html>) {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>${title}</title>
        <style>
          :root { color-scheme: light; --fg:#1a1a1a; --muted:#6b6b6b; --line:#ececec; --bg:#f6f6f4; --warn:#7a4b00; --ok:#17602f; }
          * { box-sizing: border-box; }
          body { margin:0; font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; color:var(--fg); background:var(--bg);
            display:flex; justify-content:center; padding:32px 16px; }
          .sheet { width:100%; max-width:460px; background:#fff; border:1px solid var(--line); border-radius:16px; overflow:hidden; }
          section { padding:16px 20px; border-bottom:1px solid var(--line); }
          section:last-child { border-bottom:0; }
          .muted { color:var(--muted); font-size:13px; }
          .big { font-size:30px; font-weight:600; letter-spacing:-0.01em; margin:2px 0; font-variant-numeric:tabular-nums; }
          .late { color:var(--warn); }
          .row { display:flex; justify-content:space-between; gap:12px; padding:6px 0; font-variant-numeric:tabular-nums; }
          .paid { color:var(--ok); }
          .pay { display:block; text-align:center; text-decoration:none; background:#c2410c; color:#fff; border-radius:10px;
            padding:11px 16px; font-weight:600; margin-top:6px; }
          .method { white-space:pre-wrap; padding:8px 0; }
          .method img { display:block; max-width:180px; margin-top:6px; border-radius:8px; border:1px solid var(--line); }
          h2 { font-size:12px; font-weight:500; color:var(--muted); margin:0 0 4px; }
          .print { border:1px solid var(--line); background:#fff; border-radius:10px; padding:8px 14px; font:inherit; cursor:pointer; }
          @media print { body { background:#fff; padding:0; } .sheet { border:0; } .print, .pay { display:none; } }
        </style>
      </head>
      <body>
        ${body}
      </body>
    </html>`
}

const day = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short' }).format(new Date(iso))

/**
 * What a customer owes the shop, at a private link (a khata statement): the orders still due, what they paid toward
 * them, and how to pay. The token says which shop; the page then reads inside it. Built from the orders, so it
 * always matches the team's own view.
 */
export function statementRoutes({ db }: { db: Db }) {
  const app = new Hono<{ Variables: { contact: { id: string; name: string | null; phone: string | null } } }>()

  app.use(
    '/:token',
    createMiddleware(async (c, next) => {
      const found = await statementContact(db, c.req.param('token') ?? '')
      if (!found)
        return c.html(
          page('Statement', html`<main class="sheet"><section><h1>This link does not exist</h1></section></main>`),
          404,
        )
      c.set('contact', found)
      await inShop(found.shopId, () => next())
    }),
  )

  app.get('/:token', async (c) => {
    const contact = c.get('contact')
    const shop = await getWorkspace(db)
    const balance = await customerBalance(db, contact.id)
    const name = contact.name || contact.phone || ''
    if (balance.owed <= 0 || !balance.currency) {
      return c.html(
        page(
          `${shop.name}`,
          html`<main class="sheet"><section><div class="muted">${shop.name}</div><div class="big paid">Nothing to pay</div><div class="muted">Thank you${name ? `, ${name}` : ''}.</div></section></main>`,
        ),
      )
    }
    const currency = balance.currency
    const money = (n: number) => formatMoney(n, currency)
    const days = balance.orders.flatMap((o) => (o.payBy ? [o.payBy] : [])).sort()
    // Ways to pay, from the oldest order still due: its online link, and the shop's own methods (same for every order).
    // Cash on delivery is for a parcel on its way; what's owed now is paid by link, QR or transfer.
    const options = await paymentOptions(db, balance.orders[0]?.id ?? '').catch((err) => {
      if (err instanceof PaymentError) return null
      throw err
    })
    const payments = balance.history.filter((h) => h.kind === 'paid' && h.amount)
    return c.html(
      page(
        `${shop.name} · ${money(balance.owed)}`,
        html`<main class="sheet">
          <section>
            <div class="muted">${shop.name}</div>
            <div style="margin-top:10px" class="muted">${name ? `${name}, you owe` : 'You owe'}</div>
            <div class="big">${money(balance.owed)}</div>
            ${days[0] ? html`<div class="muted ${balance.overdue > 0 ? 'late' : ''}">${balance.overdue > 0 ? 'Was due' : 'Pay by'} ${day(`${days[0]}T12:00:00Z`, shop.timezone)}</div>` : ''}
          </section>
          <section>
            <h2>Orders</h2>
            ${balance.orders.map((o) => html`<div class="row"><span>#${o.number}${o.payBy ? html` <span class="muted">· by ${day(`${o.payBy}T12:00:00Z`, shop.timezone)}</span>` : ''}</span><span>${money(o.due)}</span></div>`)}
          </section>
          ${
            payments.length
              ? html`<section>
                  <h2>Paid</h2>
                  ${payments.map((p) => html`<div class="row"><span>#${p.orderNumber} <span class="muted">· ${day(p.at, shop.timezone)}</span></span><span class="paid">− ${money(p.amount ?? 0)}</span></div>`)}
                </section>`
              : ''
          }
          ${
            options
              ? html`<section>
                  <h2>How to pay</h2>
                  ${options.link ? html`<a class="pay" href="${options.link.url}">Pay ${money(options.order.due)} for #${options.order.number}</a>` : ''}
                  ${options.methods.filter((m) => m.kind !== 'cash').map((m) => html`<div class="method">${describePaymentMethod(m)}${m.qrImage ? html`<img src="${m.qrImage}" alt="QR code" />` : ''}</div>`)}
                </section>`
              : ''
          }
          <section><button class="print" type="button" onclick="window.print()">Print or save as PDF</button></section>
        </main>`,
      ),
    )
  })

  return app
}
