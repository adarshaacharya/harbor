import { remindToPay } from '@harbor/ai'
import {
  addExpense,
  customersOwing,
  type Db,
  eq,
  expenses,
  getPayout,
  getWorkspace,
  moneyLedger,
  moneyOverview,
  ordersToCollect,
  PurchaseOrderError,
} from '@harbor/db'
import { csvCell, expenseBody, MONEY_PERIODS, type MoneyPeriodKey } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** The calendar range a period picker value covers, in the server's time; "to" is exclusive. */
function rangeOf(key: MoneyPeriodKey) {
  const now = new Date()
  const monthStart = (offset: number) => new Date(now.getFullYear(), now.getMonth() + offset, 1)
  if (key === 'last-month') return { from: monthStart(-1), to: monthStart(0) }
  if (key === '3-months') return { from: monthStart(-2), to: monthStart(1) }
  return { from: monthStart(0), to: monthStart(1) }
}

const periodQuery = z.object({ period: z.enum(MONEY_PERIODS).catch('this-month') })

/** The Money page: what's still to come in, what came in, and fees and refunds. Owners and admins only. */
export function moneyRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()
  app.use('*', can('read', 'Money'))

  app.get('/', zValidator('query', periodQuery), async (c) => {
    const { period } = c.req.valid('query')
    const { currency } = await getWorkspace(db)
    return c.json(await moneyOverview(db, rangeOf(period), currency))
  })

  // Something the shop spent outside its orders; it comes off what's left after costs.
  app.post('/expenses', can('update', 'Workspace'), zValidator('json', expenseBody), async (c) => {
    const { currency } = await getWorkspace(db)
    try {
      const id = await addExpense(
        db,
        { ...c.req.valid('json'), currency },
        { createdBy: 'user', userId: c.get('user').id },
      )
      return c.json({ id }, 201)
    } catch (err) {
      if (err instanceof PurchaseOrderError) return c.json({ error: err.message }, 409)
      throw err
    }
  })
  app.delete(
    '/expenses/:id',
    can('update', 'Workspace'),
    zValidator('param', z.object({ id: z.uuid() })),
    async (c) => {
      const [gone] = await db
        .delete(expenses)
        .where(eq(expenses.id, c.req.valid('param').id))
        .returning({ id: expenses.id })
      return gone ? c.body(null, 204) : c.json({ error: 'Expense not found' }, 404)
    },
  )

  app.get('/to-collect', zValidator('query', z.object({ source: z.string().min(1).max(100) })), async (c) =>
    c.json(await ordersToCollect(db, c.req.valid('query').source)),
  )

  // Every customer who owes the shop (the khata across the shop), and reminding the ones the team picks.
  app.get('/customers-owe', async (c) => c.json(await customersOwing(db)))
  app.post(
    '/remind',
    can('update', 'Order'),
    zValidator('json', z.object({ contactIds: z.array(z.uuid()).min(1).max(50) })),
    async (c) => c.json(await remindToPay(c.req.valid('json').contactIds, { id: c.get('user').id })),
  )

  app.get('/payouts/:id', zValidator('param', z.object({ id: z.uuid() })), async (c) => {
    const payout = await getPayout(db, c.req.valid('param').id)
    return payout ? c.json(payout) : c.json({ error: 'Payout not found' }, 404)
  })

  // Every money movement in the period, for the shop's accountant; opens in Excel or Google Sheets.
  app.get('/export', zValidator('query', periodQuery), async (c) => {
    const { period } = c.req.valid('query')
    const range = rangeOf(period)
    const [rows, { currency }] = await Promise.all([moneyLedger(db, range), getWorkspace(db)])
    const header = ['Date', 'Type', 'From', 'Order', 'Orders', 'Money in', 'Fee', 'Money out', 'Net', 'Currency']
    const lines = rows.map((r) =>
      [
        new Date(r.at).toISOString().slice(0, 10),
        r.type,
        r.source,
        r.order ?? '',
        r.orders,
        r.moneyIn,
        r.fee,
        r.moneyOut,
        r.net,
        r.currency || currency,
      ]
        .map(csvCell)
        .join(','),
    )
    c.header('Content-Type', 'text/csv; charset=utf-8')
    c.header('Content-Disposition', `attachment; filename="money-${range.from.toISOString().slice(0, 7)}.csv"`)
    return c.body(`${[header.join(','), ...lines].join('\n')}\n`)
  })

  return app
}
