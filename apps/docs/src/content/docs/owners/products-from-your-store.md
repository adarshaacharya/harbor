---
title: Products from your store or sheet
description: Sell what's in your WooCommerce shop or Google Sheet, kept in sync.
sidebar:
  order: 4
---

Keep products where you already keep them. The AI sells from them, and they sync every 15 minutes. Connect one: a WooCommerce store or a Google Sheet. Connecting another replaces it.

## WooCommerce

1. In WordPress, open **WooCommerce → Settings → Advanced → REST API** and choose **Add key**.
2. Give it a name, pick your user, set **Permissions** to **Read/Write**, and press **Generate API key**.
3. In **Settings → Connectors → WooCommerce**, paste your store address and the two keys (`ck_…` and `cs_…`), press **Check store**, then **Connect store**.

Your store needs HTTPS. The keys are kept encrypted and never shown again.

Connecting also adds four webhooks to your store (WooCommerce → Settings → Advanced → Webhooks), so a product or stock change shows up here within seconds. Disconnecting removes them. If this app isn't reachable from the internet, changes arrive with the 15-minute sync instead.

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

## Google Sheets

Paste a link to a sheet anyone with the link can view, or sign in with Google to also write stock and orders back. The page shows the columns it reads. Signing in needs Google set up once by whoever runs this app: see [Connect Google](/self-host/google/).

## Disconnecting

Products stay as they are and become editable here again. Nothing is deleted from your store or sheet.
