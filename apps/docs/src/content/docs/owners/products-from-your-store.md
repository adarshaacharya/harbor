---
title: Products from your store or sheet
description: Sell what's in your WooCommerce or Shopify store, or a Google Sheet, kept in sync.
sidebar:
  order: 4
---

Keep products where you already keep them. The AI sells from them, and they sync every 15 minutes. Connect one: a WooCommerce store, a Shopify store or a Google Sheet. Connecting another replaces it, after you confirm; products the new one doesn't have are hidden.

## WooCommerce

1. In WordPress, open **WooCommerce → Settings → Advanced → REST API** and choose **Add key**.
2. Give it a name, pick your user, set **Permissions** to **Read/Write**, and press **Generate API key**.
3. In **Settings → Connectors → WooCommerce**, paste your store address and the two keys (`ck_…` and `cs_…`), press **Check store**, then **Connect store**.

Your store needs HTTPS. The keys are kept encrypted and never shown again.

Connecting also adds four webhooks to your store (WooCommerce → Settings → Advanced → Webhooks), so a product or stock change shows up here within seconds. Disconnecting removes them. If this app isn't reachable from the internet, changes arrive with the 15-minute sync instead.

If you connected while the app wasn't reachable, open the store's page here after it is and change nothing: reconnecting (Check store, then Use these keys) adds the webhooks. The page says **within seconds** once they work. WooCommerce turns a webhook off after several failed deliveries; reconnecting turns it back on.

Right before the AI places an order, and before you confirm one, stock is checked with the store again, so nothing sells that just ran out.

**What syncs**

| From the store                     | Here                                                     |
| ---------------------------------- | -------------------------------------------------------- |
| Published products with a price    | Products, with their photos, category and description     |
| Variations (Red / XL)              | Sizes, each with its own price, stock and SKU             |
| Stock the store counts             | The same stock                                            |
| "In stock" without a count         | 99, so the AI can still sell it                           |
| Drafts, products without a price   | Left out, listed in the sync history                      |

Change products in WooCommerce; here they're locked so the two never disagree.

**Orders**

When you confirm a chat order, it's created in the store as **Processing**, so the store takes the stock off. Marking it shipped here sets it to **Completed** there; cancelling cancels it there; marking it paid marks it paid. Items that didn't come from the store are left out of the store's order.

**In chats, the AI can also**

- Find **orders placed on your website**: the customer gives the order number and the phone or email on it. Wrong guesses are limited, like for chat orders.
- **Check coupon codes** against your store before saying anything about them: whether it works, how much off, minimum spend.
- Send your store's own **payment page**: it creates the order in your store (with the coupon), and your store works out the total. Only when the AI may send payment links without asking (Settings → AI permissions).
- Quote **delivery fees** from your store's shipping zones (WooCommerce → Settings → Shipping): flat rates, free delivery over an amount, and pickup.
- Mention **ratings** from your store's product reviews.
- **Ask you for a refund** when a customer wants their money back, only for an order this chat has proved is theirs. You see it as an approval with the amount and reason. When you approve, the store refunds through its payment gateway if it can; otherwise it records the refund and you pay it back yourself.

**Trying it without a real store**

1. Make a free temporary WordPress site on [TasteWP](https://tastewp.com) (no sign-up; it expires after a couple of days).
2. In its WordPress admin, go to **Plugins → Add New**, install and activate **WooCommerce**, and skip its setup wizard.
3. Add sample products: **Products → Import**, then choose `sample_products.csv` from the WooCommerce plugin's `sample-data` folder, or add two or three products by hand.
4. Make the keys (steps above) and connect.

To test webhooks on your own computer, the app needs a public address. See [Install](/self-host/install/) for running it behind a tunnel such as Cloudflare Tunnel.

## Shopify

Shopify connects through a small app you create once in Shopify's **Dev Dashboard**. Create it with the same Shopify account that owns the store, or Shopify refuses the keys.

1. Open [dev.shopify.com/dashboard](https://dev.shopify.com/dashboard). If it says your account isn't linked to any organization, choose **Create a new Partner organization** (free).
2. Choose **Create app** (Apps, or **Get API credentials** at the bottom) and give it a name. Leave the app URL as it is.
3. In the new version, set the access scopes to **`read_products,read_inventory`**, then **Release**.
4. On the app's **Overview**, under **Installs**, choose **Test app**, pick your store and **Install**. (The app page that opens in your store admin is an empty placeholder; that's fine.)
5. On the same **Overview**, under **Credentials**, copy the **Client ID** and **Client secret** (`shpss_…`).
6. In **Settings → Connectors → Shopify**, paste your store address (`your-shop.myshopify.com`), the client ID and the secret, press **Check store**, then **Connect store**.

Already have an older custom app with an Admin API token (`shpat_…`)? Choose **Have an Admin API token?** and paste that instead. Shopify stopped letting stores make new ones in 2026, but existing ones still work.

Active products with a price come in with their photos, type and description. Options (Size / Color) become sizes, each with its own price, stock and SKU. Products sync every 15 minutes, and stock is checked with the store again right before an order. Chat orders stay in this app for now.

**Trying it without a real store**

In the Dev Dashboard, go to **Stores → Create store**, choose **Dev**, and tick **Generate test data**. It's free, full of sample products, and can't take real payments. Then follow the steps above with that store.

## Google Sheets

Paste a link to a sheet anyone with the link can view, or sign in with Google to also write stock and orders back. The page shows the columns it reads. Signing in needs Google set up once by whoever runs this app: see [Connect Google](/self-host/google/).

## Disconnecting

Products stay as they are and become editable here again. Nothing is deleted from your store or sheet.
