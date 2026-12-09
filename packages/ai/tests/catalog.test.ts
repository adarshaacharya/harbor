/**
 * Catalogue sync: a Google Sheet, WooCommerce or Shopify store mirrored into the dev shop's products (made-up
 * products, removed afterwards).
 *   - pasted links: turned into the address the sync reads; a real public sheet reads; a private or missing one says
 *     what to fix; private addresses are refused (these need the internet);
 *   - WooCommerce and Shopify: products and variations become catalogue items, coupons, checkout, orders, webhooks
 *     (the stores' answers are faked);
 *   - write-back: confirmed orders find their rows by name and SKU or size and change the sheet's stock relative to
 *     what it says now; an order becomes a row of the Orders tab;
 *   - adding, changing, removing and bringing back rows, and an unchanged sheet changing nothing;
 *   - a sheet that suddenly lost most of its rows is not applied on schedule, and a broken sheet changes nothing;
 *   - synced products are locked here (they change in the sheet).
 * The sheet's rows are passed in: talking to Google itself needs a Google app and a signed-in account.
 */
import { createHmac, randomUUID } from 'node:crypto'
import {
  ConnectorProblem,
  fetchSheetLink,
  findShopifyOrder,
  orderRow,
  readShopifyCatalog,
  readWooCatalog,
  refreshStoreStock,
  shopifyCheckout,
  shopifyCoupon,
  stockUpdates,
  syncCatalog,
  syncStoreProduct,
  verifyShopifySignature,
  verifyWooSignature,
  wooCheckout,
  wooCoupon,
  wooDeliveryZones,
  wooRefund,
} from '@harbor/connectors'
import {
  catalogSources,
  catalogSyncRuns,
  desc,
  encryptSecret,
  eq,
  getDb,
  ilike,
  isSyncedProduct,
  products,
  productVariants,
  syncedVariantIds,
} from '@harbor/db'
import { parseCsv, sheetCsvUrl } from '@harbor/shared'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { inDevShop } from './shop.ts'

const P = 'Test Sheet'
const sheet = (rows: string[]) => ['name,size,price,stock,sku,description', ...rows].join('\n')
const TEE_M = `${P} Tee,M,1200,5,,Soft cotton tee`
const TEE_L = `${P} Tee,L,1290,2,,Soft cotton tee`
const MUG = `${P} Mug,,650,10,,`
const CAP = `${P} Cap,,900,4,CAP-01,`

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>
/**
 * The stores' answers, faked for one test. Effect's HTTP client keeps the first `fetch` it sees for good, so one
 * stand-in is put in before any call and hands each call to the test's fake, or to the real fetch (Google).
 */
let fake: Fetch | null = null
const realFetch = globalThis.fetch
vi.stubGlobal('fetch', ((input, init) => (fake ?? realFetch)(input, init)) satisfies Fetch)
const fakeFetch = (f: Fetch) => {
  fake = f
}
afterEach(() => {
  fake = null
})

const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } })

describe('sheet links', () => {
  it('reads a Google Sheets edit link’s tab as CSV', () => {
    expect(sheetCsvUrl('https://docs.google.com/spreadsheets/d/1AbC_d-9/edit#gid=42')).toBe(
      'https://docs.google.com/spreadsheets/d/1AbC_d-9/export?format=csv&gid=42',
    )
  })

  it('reads a published sheet as CSV', () => {
    expect(sheetCsvUrl('https://docs.google.com/spreadsheets/d/e/2PACX-1x/pubhtml')).toBe(
      'https://docs.google.com/spreadsheets/d/e/2PACX-1x/pub?output=csv',
    )
  })

  // These three reach Google over the internet.
  it('reads a real shared Google sheet through its link', async () => {
    // Google's own public sample sheet.
    const sample = await fetchSheetLink(
      'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0',
    )
    expect(sample.startsWith('Student Name')).toBe(true)
  })

  it('says what to fix for a missing or private sheet', async () => {
    const err = await fetchSheetLink(
      'https://docs.google.com/spreadsheets/d/1thisSheetDoesNotExist000000000000000000000/edit',
    ).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ConnectorProblem)
    expect((err as Error).message).toMatch(/shared|No sheet/)
  })

  it('refuses a private address', async () => {
    await expect(fetchSheetLink('https://127.0.0.1/products.csv')).rejects.toBeInstanceOf(ConnectorProblem)
  })
})

describe('WooCommerce catalogue', () => {
  const store = [
    {
      id: 11,
      name: 'Cotton Kurta',
      type: 'variable',
      status: 'publish',
      description: '<p>Hand-block <b>printed</b></p>',
      short_description: '',
      sku: '',
      price: '2400',
      regular_price: '2400',
      manage_stock: false,
      stock_quantity: null,
      stock_status: 'instock',
      categories: [{ name: 'Kurta' }],
      images: [{ src: 'https://example.com/k.jpg' }],
    },
    {
      id: 12,
      name: 'Pashmina Shawl',
      type: 'simple',
      status: 'publish',
      description: '',
      short_description: 'Pure',
      sku: 'PSH-1',
      price: '6500',
      regular_price: '6500',
      manage_stock: true,
      stock_quantity: 4,
      stock_status: 'instock',
      categories: [],
      images: [],
      average_rating: '4.67',
      rating_count: 3,
    },
    {
      id: 13,
      name: 'Gift wrap',
      type: 'simple',
      status: 'publish',
      description: '',
      short_description: '',
      sku: '',
      price: '',
      regular_price: '',
      manage_stock: false,
      stock_quantity: null,
      stock_status: 'instock',
      categories: [],
      images: [],
    },
  ]
  const variations = [
    {
      id: 101,
      sku: 'K-RM',
      price: '2400',
      regular_price: '2400',
      manage_stock: true,
      stock_quantity: 3,
      stock_status: 'instock',
      attributes: [
        { name: 'Colour', option: 'Red' },
        { name: 'Size', option: 'M' },
      ],
    },
    {
      id: 102,
      sku: '',
      price: '2600',
      regular_price: '2600',
      manage_stock: 'parent',
      stock_quantity: null,
      stock_status: 'outofstock',
      attributes: [
        { name: 'Colour', option: 'Blue' },
        { name: 'Size', option: 'XL' },
      ],
    },
  ]
  const keys = { url: 'example.com', key: 'ck_x', secret: 'cs_y' }
  /** The store's answers; `auth` keeps the last authorization header sent. */
  const sent = { auth: '' }
  const fakeStore = () =>
    fakeFetch(async (input, init) => {
      const url = String(input)
      sent.auth = String((init?.headers as Record<string, string>)?.authorization ?? '')
      if (url.includes('/products/11/variations')) return json(variations, { 'x-wp-totalpages': '1' })
      if (url.includes('/wc/v3/products')) return json(store, { 'x-wp-totalpages': '1', 'x-wp-total': '3' })
      return new Response('not found', { status: 404 })
    })

  it('makes a variable product one product with a size per variation, keyed by the store’s ids', async () => {
    fakeStore()
    const read = await readWooCatalog(keys, 100)
    const kurta = read.products.find((p) => p.name === 'Cotton Kurta')
    expect(kurta?.externalId).toBe('11')
    expect(kurta?.variants.map((v) => `${v.externalId}:${v.label}:${v.price}:${v.stock}`)).toEqual([
      '101:Red / M:2400:3',
      '102:Blue / XL:2600:0',
    ])
    expect(kurta?.description).toBe('Hand-block printed')
    expect(kurta?.category).toBe('Kurta')
    expect(kurta?.imageUrls[0]).toBe('https://example.com/k.jpg')
    expect(kurta?.rating).toBeFalsy()
  })

  it('makes a simple product one "Default" size with its counted stock, SKU and rating', async () => {
    fakeStore()
    const shawl = (await readWooCatalog(keys, 100)).products.find((p) => p.name === 'Pashmina Shawl')
    expect(shawl?.variants).toHaveLength(1)
    expect(shawl?.variants[0]).toMatchObject({ label: 'Default', stock: 4, sku: 'PSH-1' })
    expect(shawl?.rating).toEqual({ average: 4.7, count: 3 })
  })

  it('leaves a product without a price out, with a note', async () => {
    fakeStore()
    const read = await readWooCatalog(keys, 100)
    expect(read.products.some((p) => p.name === 'Gift wrap')).toBe(false)
    expect(read.problems.some((p) => p.includes('Gift wrap'))).toBe(true)
  })

  it('signs calls in with the store’s keys (Basic auth)', async () => {
    fakeStore()
    await readWooCatalog(keys, 100)
    expect(sent.auth).toBe(`Basic ${Buffer.from('ck_x:cs_y').toString('base64')}`)
  })

  it('says what to fix for wrong keys', async () => {
    fakeFetch(async () => new Response('{}', { status: 401 }))
    const refused = await readWooCatalog(keys, 100).catch((err: unknown) => err)
    expect(refused).toBeInstanceOf(ConnectorProblem)
    expect((refused as Error).message).toMatch(/refused the keys/)
  })
})

describe('Shopify', () => {
  // A Dev Dashboard app's keys are exchanged for a token once, then products come over GraphQL.
  const variant = (id: number, title: string, price: string, qty: number, extra = {}) => ({
    id: `gid://shopify/ProductVariant/${id}`,
    title,
    price,
    sku: title === 'Default Title' ? 'MUG-1' : null,
    inventoryQuantity: qty,
    inventoryPolicy: 'DENY',
    inventoryItem: { tracked: true },
    selectedOptions:
      title === 'Default Title' ? [{ name: 'Title', value: 'Default Title' }] : [{ name: 'Size', value: title }],
    ...extra,
  })
  const product = (id: number, title: string, variants: unknown[], status = 'ACTIVE') => ({
    id: `gid://shopify/Product/${id}`,
    title,
    status,
    description: 'Soft cotton',
    productType: 'Clothing',
    images: { nodes: [{ url: 'https://cdn.shopify.com/a.jpg' }] },
    variants: { nodes: variants },
  })
  const SITA_ORDER = {
    id: 'gid://shopify/Order/9',
    name: '#1001',
    createdAt: '2026-10-30T10:00:00Z',
    cancelledAt: null,
    displayFinancialStatus: 'PAID',
    displayFulfillmentStatus: 'FULFILLED',
    email: 'sita@example.com',
    phone: null,
    shippingAddress: { city: 'Pokhara', phone: '+9779800000001' },
    billingAddress: null,
    totalPriceSet: { shopMoney: { amount: '40.0', currencyCode: 'USD' } },
    lineItems: { nodes: [{ title: 'Tee', quantity: 2 }] },
    fulfillments: [{ trackingInfo: [{ company: 'DHL', number: 'X1', url: 'https://dhl.example/X1' }] }],
  }
  const SAVE15 = {
    codeDiscount: {
      __typename: 'DiscountCodeBasic',
      status: 'ACTIVE',
      endsAt: '2026-12-31T00:00:00Z',
      usageLimit: 100,
      asyncUsageCount: 3,
      customerSelection: { __typename: 'DiscountCustomerAll' },
      customerGets: {
        value: { __typename: 'DiscountPercentage', percentage: 0.15 },
        items: { __typename: 'AllDiscountItems' },
      },
      minimumRequirement: {
        __typename: 'DiscountMinimumSubtotal',
        greaterThanOrEqualToSubtotal: { amount: '50.0', currencyCode: 'USD' },
      },
    },
  }

  /** The store's answers, with what it was sent. Each test signs in with its own app, so no token is cached yet. */
  function fakeShopify() {
    const seen = { exchanges: 0, token: '', drafts: [] as unknown[] }
    fakeFetch(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input)
      if (url.endsWith('/admin/oauth/access_token')) {
        seen.exchanges++
        const form = new URLSearchParams(String(init?.body))
        if (form.get('client_secret') !== 'shh') return new Response('{}', { status: 400 })
        return new Response(JSON.stringify({ access_token: 'tok_1', expires_in: 86399 }))
      }
      seen.token = new Headers(init?.headers).get('x-shopify-access-token') ?? ''
      const sent = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, unknown> }
      const ok = (data: unknown) => new Response(JSON.stringify({ data }))
      if (sent.query.includes('codeDiscountNodeByCode'))
        return ok({ codeDiscountNodeByCode: sent.variables.code === 'SAVE15' ? SAVE15 : null })
      if (sent.query.includes('draftOrderCreate')) {
        seen.drafts.push(sent.variables.input)
        return ok({
          draftOrderCreate: {
            draftOrder: {
              name: '#D7',
              invoiceUrl: 'https://demo-shop.myshopify.com/invoices/abc',
              totalPriceSet: { shopMoney: { amount: '34.0', currencyCode: 'USD' } },
            },
            userErrors: [],
          },
        })
      }
      if (sent.query.includes('orders(first: 1'))
        return ok({ orders: { nodes: sent.variables.q === 'name:#1001' ? [SITA_ORDER] : [] } })
      if (sent.query.includes('shop {')) return ok({ shop: { name: 'Demo', currencyCode: 'USD' } })
      return ok({
        products: {
          nodes: [
            product(1, 'Tee', [
              variant(11, 'M', '20.00', 3),
              variant(12, 'L', '20.00', 0, { inventoryItem: { tracked: false } }),
            ]),
            product(2, 'Mug', [variant(21, 'Default Title', '8.50', 5)]),
            product(3, 'Free sticker', [variant(31, 'Default Title', '0.00', 9)]),
          ],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      })
    })
    return { seen, store: { domain: 'demo-shop', clientId: `cid-${randomUUID()}`, clientSecret: 'shh' } }
  }

  it('makes options sizes; untracked stock reads as in stock', async () => {
    const { store } = fakeShopify()
    const tee = (await readShopifyCatalog(store, 100)).products.find((p) => p.name === 'Tee')
    expect(tee?.variants.map((v) => `${v.label}:${v.stock}`)).toEqual(['M:3', 'L:99'])
  })

  it('makes a product without options one "Default" size with its SKU and price', async () => {
    const { store } = fakeShopify()
    const mug = (await readShopifyCatalog(store, 100)).products.find((p) => p.name === 'Mug')
    expect(mug?.variants).toHaveLength(1)
    expect(mug?.variants[0]).toMatchObject({ label: 'Default', sku: 'MUG-1', price: 8.5 })
  })

  it('leaves a product with no price out, with a note', async () => {
    const { store } = fakeShopify()
    const read = await readShopifyCatalog(store, 100)
    expect(read.products.some((p) => p.name === 'Free sticker')).toBe(false)
    expect(read.problems.some((p) => p.includes('Free sticker'))).toBe(true)
  })

  it('exchanges the app’s keys once and reuses the token', async () => {
    const { store, seen } = fakeShopify()
    await readShopifyCatalog(store, 100)
    await readShopifyCatalog(store, 100)
    expect(seen.exchanges).toBe(1)
    expect(seen.token).toBe('tok_1')
  })

  it('says what to fix for wrong app keys', async () => {
    fakeShopify()
    const refused = await readShopifyCatalog({ domain: 'demo-shop', clientId: 'cid2', clientSecret: 'bad' }, 10).catch(
      (err: unknown) => err,
    )
    expect(refused).toBeInstanceOf(ConnectorProblem)
    expect((refused as Error).message).toMatch(/client ID and secret/)
  })

  it('reads a discount code as % off, minimum spend and expiry; a made-up code is not found', async () => {
    const { store } = fakeShopify()
    expect(await shopifyCoupon(store, ' SAVE15 ')).toMatchObject({
      found: true,
      valid: true,
      discount: '15% off',
      minimumSpend: 'USD 50',
      expires: '2026-12-31',
    })
    expect((await shopifyCoupon(store, 'FREE100')).found).toBe(false)
  })

  it('checks out as a draft order with the code applied, giving back its invoice link and total', async () => {
    const { store, seen } = fakeShopify()
    const pay = await shopifyCheckout(store, {
      lines: [{ variantId: 'gid://shopify/ProductVariant/11', quantity: 2 }],
      coupon: 'SAVE15',
      customer: { email: 'sita@example.com' },
      note: 'Chat checkout',
    })
    const draft = seen.drafts[0] as { discountCodes?: string[]; lineItems?: unknown[] }
    expect(pay.url).toContain('/invoices/')
    expect(pay.total).toBe(34)
    expect(draft?.discountCodes?.[0]).toBe('SAVE15')
    expect(draft?.lineItems).toHaveLength(1)
  })

  it('finds a website order by number, with its owner and a safe view with tracking', async () => {
    const { store } = fakeShopify()
    const found = await findShopifyOrder(store, 1001)
    expect(found?.email).toBe('sita@example.com')
    expect(found?.phone).toBe('+9779800000001')
    expect(found?.view).toMatchObject({ status: 'sent', payment: 'paid', tracking: { number: 'X1' } })
    expect(JSON.stringify(found?.view)).not.toContain('sita@')
    expect(await findShopifyOrder(store, 4242)).toBeNull()
  })

  it('accepts webhooks only with the client secret’s signature', () => {
    const body = '{"id":1}'
    const sig = createHmac('sha256', 'shh').update(body).digest('base64')
    expect(verifyShopifySignature(body, sig, 'shh')).toBe(true)
    expect(verifyShopifySignature(body, sig, 'other')).toBe(false)
  })
})

describe('sheet write-back', () => {
  const table = parseCsv(sheet([TEE_M, TEE_L, MUG, CAP]))

  it('finds a confirmed order’s rows by size or SKU and takes stock off what the sheet says now', () => {
    const { cells, missing } = stockUpdates(table, [
      { product: `${P.toLowerCase()} tee`, variant: 'l', delta: -1 },
      { product: `${P.toLowerCase()} cap`, variant: 'CAP-01', delta: -6 },
      { product: `${P.toLowerCase()} mug`, variant: 'default', delta: 2 },
      { product: 'gone product', variant: 'default', delta: -1 },
    ])
    expect(cells).toEqual([
      { cells: 'D3', values: [[1]] },
      { cells: 'D5', values: [[0]] },
      { cells: 'D4', values: [[12]] },
    ])
    // A row that isn't in the sheet is reported, not guessed.
    expect(missing).toEqual(['gone product'])
  })

  it('leaves a sheet without a stock column alone', () => {
    expect(
      stockUpdates(parseCsv('name,price\nTee,100'), [{ product: 'tee', variant: 'default', delta: -1 }]).cells,
    ).toHaveLength(0)
  })

  it('makes an order one readable row of the Orders tab', () => {
    const row = orderRow(
      {
        number: 1042,
        createdAt: new Date('2026-10-30T09:00:00Z'),
        status: 'confirmed',
        paymentStatus: 'unpaid',
        paymentMethod: 'Cash on delivery',
        customerName: 'Sita',
        phone: '9800000000',
        address: 'Jhamsikhel',
        city: 'Lalitpur',
        total: 2490,
        currency: 'NPR',
      } as Parameters<typeof orderRow>[0],
      [
        { productName: `${P} Tee`, variantLabel: 'L', quantity: 2 },
        { productName: `${P} Mug`, variantLabel: 'Default', quantity: 1 },
      ],
    )
    expect(row).toEqual([
      '#1042',
      '2026-10-30',
      'Confirmed',
      'Unpaid (Cash on delivery)',
      'Sita',
      '9800000000',
      'Jhamsikhel, Lalitpur',
      `2 × ${P} Tee (L); 1 × ${P} Mug`,
      2490,
      'NPR',
    ])
  })
})

/** Coupons, delivery zones, refunds and website checkout, against the dev shop's connected WooCommerce store. */
describe('WooCommerce store in use', () => {
  const day = 86_400_000
  const coupon = (code: string, values: Record<string, unknown>) => ({
    code,
    amount: '5',
    discount_type: 'fixed_cart',
    date_expires: null,
    usage_count: 0,
    usage_limit: null,
    minimum_amount: '0',
    maximum_amount: '0',
    free_shipping: false,
    email_restrictions: [],
    product_ids: [],
    ...values,
  })
  const coupons: Record<string, unknown> = {
    save10: coupon('save10', { amount: '10', discount_type: 'percent', minimum_amount: '20' }),
    old: coupon('old', { date_expires: new Date(Date.now() - day).toISOString() }),
    gone: coupon('gone', { usage_count: 3, usage_limit: 3 }),
  }
  type Posted = { line_items?: unknown[]; coupon_lines?: { code: string }[]; status?: string }
  const reply = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'x-wp-totalpages': '1' } })

  /** The store's answers, with what it was sent. */
  function fakeWoo() {
    const seen = { refunds: [] as boolean[], order: null as Posted | null }
    fakeFetch(async (input, init) => {
      const url = String(input)
      if (url.includes('/data/currencies/current')) return reply({ code: 'USD' })
      if (url.includes('/coupons?code=')) {
        const code = decodeURIComponent(url.split('code=')[1] ?? '')
        return reply(coupons[code] ? [coupons[code]] : [])
      }
      if (url.endsWith('/shipping/zones'))
        return reply([
          { id: 1, name: 'Kathmandu Valley' },
          { id: 0, name: 'Rest' },
        ])
      if (url.includes('/shipping/zones/1/locations')) return reply([{ code: 'NP', type: 'country' }])
      if (url.includes('/shipping/zones/1/methods')) {
        return reply([
          { method_id: 'flat_rate', title: 'Flat rate', enabled: true, settings: { cost: { value: '3' } } },
          {
            method_id: 'free_shipping',
            title: 'Free shipping',
            enabled: true,
            settings: { min_amount: { value: '100' } },
          },
          { method_id: 'local_pickup', title: 'Pickup', enabled: false, settings: {} },
        ])
      }
      if (url.includes('/shipping/zones/0/')) return reply([])
      if (url.includes('/orders/500/refunds')) {
        const body = JSON.parse(String(init?.body))
        seen.refunds.push(body.api_refund)
        return body.api_refund
          ? new Response(
              JSON.stringify({ message: 'The payment gateway for this order does not support automatic refunds.' }),
              { status: 400 },
            )
          : reply({ id: 1 })
      }
      if (url.endsWith('/wc/v3/orders') && init?.method === 'POST') {
        seen.order = JSON.parse(String(init.body))
        return reply({
          id: 900,
          number: '900',
          total: '99.00',
          currency: 'USD',
          payment_url: 'https://example.com/pay/900',
        })
      }
      return new Response('{}', { status: 404 })
    })
    return seen
  }

  /** Runs `fn` in the dev shop when its catalogue comes from a WooCommerce store; skips the test otherwise. */
  const inWooShop = (skip: () => void, fn: (sourceId: string) => Promise<void>) =>
    inDevShop(async () => {
      const [src] = await getDb().select().from(catalogSources).where(eq(catalogSources.enabled, true))
      if (src?.kind !== 'woocommerce') return skip()
      await fn(src.id)
    })

  it('reads a working coupon’s discount and minimum spend from the store; expired, used-up and made-up codes say so', ({
    skip,
  }) =>
    inWooShop(skip, async () => {
      const db = getDb()
      fakeWoo()
      const ok = await wooCoupon(db, ' SAVE10 ')
      expect(ok).toMatchObject({ found: true, valid: true, discount: '10% off' })
      expect(ok.minimumSpend).toContain('20')
      const expired = await wooCoupon(db, 'old')
      expect(expired).toMatchObject({ found: true, valid: false })
      expect(expired.reason).toMatch(/expired/)
      const usedUp = await wooCoupon(db, 'gone')
      expect(usedUp).toMatchObject({ found: true, valid: false })
      expect(usedUp.reason).toMatch(/used up/)
      expect((await wooCoupon(db, 'FREE100')).found).toBe(false)
    }))

  it('reads delivery zones as words, leaving out switched-off and empty ones', ({ skip }) =>
    inWooShop(skip, async () => {
      fakeWoo()
      const zones = await wooDeliveryZones(getDb())
      expect(zones).toHaveLength(1)
      expect(zones?.[0]?.name).toBe('Kathmandu Valley')
      expect(zones?.[0]?.areas[0]).toBe('Nepal')
      expect(zones?.[0]?.options.join(' | ')).toBe('Flat rate: USD 3 | Free shipping: free on orders over USD 100')
    }))

  it('records a refund the gateway can’t do in the store instead', ({ skip }) =>
    inWooShop(skip, async () => {
      const seen = fakeWoo()
      const refund = await wooRefund(getDb(), { storeOrderId: 500, amount: 55, reason: 'Changed mind' })
      expect(refund.via).toBe('recorded')
      expect(seen.refunds).toEqual([true, false])
    }))

  it('checks out on the website as a pending store order with the coupon, giving back its link and total', ({ skip }) =>
    inWooShop(skip, async (sourceId) => {
      const db = getDb()
      const [v] = await db
        .select({ id: productVariants.id })
        .from(productVariants)
        .innerJoin(products, eq(products.id, productVariants.productId))
        .where(eq(products.sourceId, sourceId))
        .limit(1)
      if (!v) return skip()
      const seen = fakeWoo()
      const out = await wooCheckout(db, {
        items: [{ variantId: v.id, quantity: 2 }],
        coupon: 'SAVE10',
        customer: { name: 'Asha Rai', phone: '9800000000' },
        note: 'test',
      })
      expect(out.url).toBe('https://example.com/pay/900')
      expect(out.total).toBe(99)
      expect(seen.order?.status).toBe('pending')
      expect(seen.order?.coupon_lines?.[0]?.code).toBe('save10')
      expect(seen.order?.line_items).toHaveLength(1)
    }))
})

/**
 * Syncing a sheet into the dev shop, then switching it to a store: one source through every test, in order. Skipped
 * when the shop already has a catalogue source.
 */
describe('sync', () => {
  let source: typeof catalogSources.$inferSelect | undefined

  beforeAll(() =>
    inDevShop(async () => {
      const db = getDb()
      if ((await db.select().from(catalogSources)).length) return
      ;[source] = await db
        .insert(catalogSources)
        .values({ credentialsEncrypted: encryptSecret('test'), externalId: 'test-sheet', title: 'Test' })
        .returning()
    }),
  )
  afterAll(() =>
    inDevShop(async () => {
      const db = getDb()
      await db.delete(products).where(ilike(products.name, `${P}%`))
      if (source) await db.delete(catalogSources).where(eq(catalogSources.id, source.id))
    }),
  )

  /** Runs a step in the dev shop with the test source; skips it when the shop already had one. */
  const step = (name: string, fn: (sourceId: string) => Promise<void>) =>
    it(name, ({ skip }) =>
      inDevShop(async () => {
        if (!source) return skip()
        await fn(source.id)
      }),
    )

  const mine = async () => {
    const db = getDb()
    const rows = await db
      .select()
      .from(products)
      .where(ilike(products.name, `${P}%`))
    const variants = await db.select().from(productVariants)
    return rows.map((p) => ({ ...p, variants: variants.filter((v) => v.productId === p.id) }))
  }
  const named = async (name: string) => (await mine()).find((p) => p.name === `${P} ${name}`)
  const active = async () => (await mine()).filter((p) => p.active).length
  const sync = (sourceId: string, rows: string[], trigger: 'schedule' | 'manual' = 'manual') =>
    syncCatalog(getDb(), sourceId, trigger, { rows: parseCsv(sheet(rows)) })
  const TEE_M_NEW = TEE_M.replace('1200', '1350')

  step('adds the products on the first sync; rows with one name become variants, keeping SKUs', async (id) => {
    const r = await sync(id, [TEE_M, TEE_L, MUG, CAP])
    expect(r?.status).toBe('ok')
    expect(r?.counts.added).toBe(3)
    expect((await named('Tee'))?.variants).toHaveLength(2)
    expect((await named('Cap'))?.variants[0]?.sku).toBe('CAP-01')
  })

  step('changes nothing for an unchanged sheet', async (id) => {
    const r = await sync(id, [TEE_M, TEE_L, MUG, CAP])
    expect(r?.counts).toMatchObject({ unchanged: 3, updated: 0 })
  })

  step('saves a changed price, adds a new row and hides (not deletes) a removed one', async (id) => {
    const r = await sync(id, [TEE_M_NEW, TEE_L, CAP, `${P} Bag,,2500,3,,`])
    expect(r?.counts).toMatchObject({ updated: 1, added: 1, hidden: 1 })
    expect((await named('Tee'))?.variants.find((v) => v.label === 'M')?.price).toBe(1350)
    expect((await named('Mug'))?.active).toBe(false)
  })

  step('shows a product again when its row comes back', async (id) => {
    await sync(id, [TEE_M_NEW, TEE_L, CAP, `${P} Bag,,2500,3,,`, MUG])
    expect((await named('Mug'))?.active).toBe(true)
  })

  step('doesn’t apply a sheet that lost most of its rows on schedule', async (id) => {
    const lots = Array.from({ length: 12 }, (_, i) => `${P} Item ${i},,100,1,,`)
    await sync(id, lots)
    const r = await sync(id, lots.slice(0, 2), 'schedule')
    expect(r?.status).toBe('failed')
    expect(await active()).toBe(12)
  })

  step('fails a sheet without a price column, changing nothing, and records it for the owner', async (id) => {
    const db = getDb()
    const r = await syncCatalog(db, id, 'manual', {
      rows: [
        ['product', 'colour'],
        ['Tee', 'red'],
      ],
    })
    expect(r?.status).toBe('failed')
    expect(r?.error).toMatch(/price/)
    expect(await active()).toBe(12)
    const [run] = await db.select().from(catalogSyncRuns).orderBy(desc(catalogSyncRuns.startedAt)).limit(1)
    const [saved] = await db.select().from(catalogSources).where(eq(catalogSources.id, id))
    expect(run?.status).toBe('failed')
    expect(saved?.lastError).toBeTruthy()
  })

  step('locks synced products and their variants here', async (id) => {
    const db = getDb()
    await sync(id, [TEE_M_NEW, TEE_L, CAP])
    const locked = await named('Tee')
    if (!locked) throw new Error('No tee')
    expect(await isSyncedProduct(db, locked.id)).toBe(true)
    expect(
      (
        await syncedVariantIds(
          db,
          locked.variants.map((v) => v.id),
        )
      ).size,
    ).toBe(2)
  })

  // Switching the same source from the sheet to a WooCommerce store takes products and sizes over by name, keeping
  // their ids (orders point at them), instead of hiding them and adding them again.
  const TEE_501 = {
    id: 501,
    name: `${P} Tee`,
    type: 'variable',
    status: 'publish',
    description: '',
    short_description: '',
    sku: '',
    price: '1300',
    regular_price: '1300',
    manage_stock: false,
    stock_quantity: null,
    stock_status: 'instock',
    categories: [],
    images: [],
  }
  const teeSizes = (mStock: number) =>
    ['M', 'L'].map((size, i) => ({
      id: 600 + i,
      sku: '',
      price: size === 'M' ? '1400' : '1300',
      regular_price: '',
      manage_stock: true,
      stock_quantity: size === 'M' ? mStock : 5,
      stock_status: 'instock',
      attributes: [{ name: 'Size', option: size }],
    }))
  const page = (body: unknown) => json(body, { 'x-wp-totalpages': '1' })

  step('keeps the product and its sizes when switched to a store, now keyed by the store’s ids', async (id) => {
    const db = getDb()
    const before = await named('Tee')
    await db
      .update(catalogSources)
      .set({
        kind: 'woocommerce',
        externalId: 'https://example.com',
        credentialsEncrypted: encryptSecret(JSON.stringify({ url: 'example.com', key: 'ck_x', secret: 'cs_y' })),
      })
      .where(eq(catalogSources.id, id))
    fakeFetch(async (input) => {
      const url = String(input)
      if (url.includes('/products/501/variations')) return page(teeSizes(5))
      if (url.includes('/wc/v3/products')) return page([TEE_501])
      return new Response('not found', { status: 404 })
    })
    const r = await syncCatalog(db, id, 'manual')
    const switched = await named('Tee')
    const m = switched?.variants.find((v) => v.label === 'M')
    expect(r?.status).toBe('ok')
    expect(switched?.id).toBe(before?.id)
    expect(switched?.externalId).toBe('501')
    expect(m?.id).toBe(before?.variants.find((v) => v.label === 'M')?.id)
    expect(m).toMatchObject({ externalId: '600', price: 1400 })
    // Products not in the store are hidden.
    expect((await named('Cap'))?.active).toBe(false)
  })

  step(
    'syncs only the product that changed in the store, asks stock fresh before an order, hides a deleted one',
    async (id) => {
      const db = getDb()
      const store = { mStock: 1, tee: 'live' as 'live' | 'gone' }
      fakeFetch(async (input) => {
        const url = String(input)
        if (url.includes('/products/501/variations')) return page(teeSizes(store.mStock))
        if (url.includes('/products/501'))
          return store.tee === 'gone' ? new Response('{}', { status: 404 }) : page(TEE_501)
        return new Response('not found', { status: 404 })
      })
      const m = (await named('Tee'))?.variants.find((v) => v.label === 'M')
      // Its webhook.
      await syncStoreProduct(db, id, '501')
      const one = (await named('Tee'))?.variants.find((v) => v.label === 'M')
      expect(one?.stock).toBe(1)
      expect(one?.id).toBe(m?.id)

      store.mStock = 0
      await refreshStoreStock(db, one ? [one.id] : [])
      expect((await named('Tee'))?.variants.find((v) => v.label === 'M')?.stock).toBe(0)

      store.tee = 'gone'
      await syncStoreProduct(db, id, '501')
      expect((await named('Tee'))?.active).toBe(false)
    },
  )
})

it('accepts store webhooks only with the right signature', () => {
  const raw = '{"id":501}'
  const signed = createHmac('sha256', 'shh').update(raw).digest('base64')
  expect(verifyWooSignature(raw, signed, 'shh')).toBe(true)
  expect(verifyWooSignature(raw, signed, 'other')).toBe(false)
  expect(verifyWooSignature('{"id":502}', signed, 'shh')).toBe(false)
})
