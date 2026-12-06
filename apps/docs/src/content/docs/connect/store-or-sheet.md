---
title: Products from your store or sheet
description: Sell what's in your WooCommerce or Shopify store, or a Google Sheet, kept in sync.
sidebar:
  order: 1
---

Keep products where you already keep them. The AI sells from them, at their prices and stock. One is in use at a time: a WooCommerce store, a Shopify store or a Google Sheet.

| | WooCommerce | Shopify | Google Sheet |
| --- | --- | --- | --- |
| Products, sizes, stock, photos | ✓ | ✓ | ✓ |
| Changes arrive within seconds | ✓ (webhooks) | ✓ (webhooks) | every 15 minutes |
| Stock checked again before an order | ✓ | ✓ | |
| Confirmed chat orders go to it | ✓ | ✓ | with Google sign-in |
| AI finds website orders | ✓ | ✓ | |
| AI checks coupon / discount codes | ✓ | ✓ | |
| AI sends the store's own checkout | ✓ | ✓ | |
| AI quotes delivery fees | ✓ | ✓ | |
| AI asks you for refunds | ✓ | ✓ | |
| Ratings from reviews | ✓ | | |

## WooCommerce

### Connect

**1. Make a key.** In WordPress, open **WooCommerce → Settings → Advanced → REST API keys** and choose **Add key**. Give it a description (like "Shop inbox"), pick your own user, set **Permissions** to **Read/Write**, and press **Generate API key**.

![Adding a REST API key with Read/Write permissions](../../../assets/woocommerce/1-add-key.png)

**2. Copy both keys.** WooCommerce shows the **Consumer key** (`ck_…`) and **Consumer secret** (`cs_…`) once. Copy them now; if you lose them, make a new key. The key then appears in the list.

![The REST API keys list](../../../assets/woocommerce/2-keys-list.png)

**3. Connect.** In **Settings → Connectors → WooCommerce**, paste your store address and the two keys, press **Check store**, then **Connect store**.

Your store needs HTTPS. The keys are kept encrypted. Owners and admins can show them again on the store's page after confirming their password; each look is recorded in **Settings → Audit log**.

### What syncs

| From the store | Here |
| --- | --- |
| Published products with a price | Products, with their photos, category and description |
| Variations (Red / XL) | Sizes, each with its own price, stock and SKU |
| Stock the store counts | The same stock |
| "In stock" without a count | 99, so the AI can still sell it |
| Review ratings | The rating, which the AI can mention |
| Drafts, products without a price, grouped and external products | Left out, listed in the activity feed |

Change products in WooCommerce; here they're locked so the two never disagree. Right before the AI places an order, and before you confirm one, stock is checked with the store again, so nothing sells that just ran out.

### Instant updates (webhooks)

Connecting adds four webhooks to your store, named **Shop inbox: product.created / updated / deleted / restored** (see them in **WooCommerce → Settings → Advanced → Webhooks**).

![WooCommerce's Webhooks page](../../../assets/woocommerce/3-webhooks.png)

You don't add these by hand; the list is where to check they're there and **Active**. They're signed with a secret only this app knows, and a product or stock change shows up here within seconds. Switching to another store or disconnecting removes them.

They need this app to be reachable from the internet. If it isn't, changes arrive with the 15-minute sync, and the store's page says so. Once it is reachable, reconnect (change nothing, press **Check store**, then **Use these keys**) to add them. WooCommerce turns a webhook off after several failed deliveries; reconnecting turns it back on.

### Orders

When you confirm a chat order, it's created in the store as **Processing**, so the store takes the stock off. Marking it shipped here sets it to **Completed** there; cancelling cancels it there; marking it paid marks it paid. Items that didn't come from the store are left out of the store's order.

### In chats

- **Website orders**: the customer gives the order number and the phone or email on it. Wrong guesses are limited, like for chat orders.
- **Coupons**: the AI checks a code before saying anything about it (whether it works, how much off, minimum spend, expiry). Make coupons in **Marketing → Coupons**.

  ![WooCommerce coupons](../../../assets/woocommerce/4-coupons.png)
- **Store checkout**: the AI creates the order in your store (with the coupon), and sends your store's own payment page; your store works out the total. Only when the AI may send payment links without asking (**Agents → Shop assistant → Tools**).
- **Delivery fees**: quoted from your shipping zones (**WooCommerce → Settings → Shipping**): flat rates, free delivery over an amount, and pickup. These win over the general delivery details in your shop profile. A zone covers regions (a country, state or postcodes) and lists its methods; set each method's cost or minimum with **Edit**.

  ![Shipping zones](../../../assets/woocommerce/5-shipping-zones.png)

  ![One zone with flat rate and free shipping](../../../assets/woocommerce/6-shipping-zone.png)
- **Ratings**: from your product reviews (turn on reviews and star ratings in **WooCommerce → Settings → Products**).

  ![Review settings](../../../assets/woocommerce/7-reviews.png)
- **Refunds**: when a customer wants their money back, the AI can ask you, only for an order this chat has proved is theirs. You see an approval with the amount and reason. When you approve, the store refunds through its payment gateway if it can (card payments usually can); otherwise, like cash on delivery, it records the refund and you pay it back yourself. The AI never says a refund is done before you approve.

### Trying it without a real store

1. Make a free temporary WordPress site on [TasteWP](https://tastewp.com) (no sign-up; it expires after a couple of days).
2. In its WordPress admin, go to **Plugins → Add New**, install and activate **WooCommerce**, and skip its setup wizard.
3. Add sample products: **Products → Import**, then choose `sample_products.csv` from the WooCommerce plugin's `sample-data` folder, or add two or three products by hand.

   ![Importing products from a CSV file](../../../assets/woocommerce/8-import.png)
4. Optional: a coupon (**Marketing → Coupons**) and a shipping zone with a flat rate (**WooCommerce → Settings → Shipping**).
5. Make the keys (steps above) and connect.

To test webhooks on your own computer, the app needs a public address: see [Install](/self-host/install/#reach-it-from-the-internet-while-testing).

## Shopify

### Connect

Shopify connects through a small app you create once in Shopify's **Dev Dashboard**. It takes about ten minutes. Create it with the same Shopify account that owns the store, or Shopify refuses the keys.

**1. Open the Dev Dashboard.** Go to [dev.shopify.com/dashboard](https://dev.shopify.com/dashboard). If it says your account isn't linked to any stores or organizations, choose **Create a new Partner organization** (free).

**2. Create the app.** Choose **Create app** (under **Apps**, or **Get API credentials** at the bottom) and give it a name, like "Shop inbox". Leave the app URL as it is.

![Apps page with Create app at the bottom](../../../assets/shopify/2-create-app.png)

**3. Give it access.** In the app's new version, set the access scopes to the list below, then **Release**. The version shows as **Active**.

```
read_products,read_inventory,read_orders,write_orders,write_draft_orders,read_discounts,read_merchant_managed_fulfillment_orders,write_merchant_managed_fulfillment_orders,read_shipping,read_returns,write_returns
```

![A released version with the scopes](../../../assets/shopify/3-scopes.png)

**4. Choose custom distribution.** On the app's **Overview**, open **Distribution** ("Select distribution method").

![App overview: Installs, Credentials, Distribution](../../../assets/shopify/4-overview.png)

Choose **Custom distribution**, then **Select**, and confirm. This is what lets the app read orders (customer names, phones, addresses); without it, Shopify answers "This app is not approved to access the Order object". It can't be undone, which is fine: the app is only for your store.

![Choosing Custom distribution](../../../assets/shopify/5-distribution.png)

![Confirming custom distribution](../../../assets/shopify/6-custom-confirm.png)

Enter your store's address (`your-shop.myshopify.com`) and press **Generate link**. Leave **Allow multi-store install** unticked unless you run several stores in one Shopify Plus organization.

![Your store's domain](../../../assets/shopify/7-store-domain.png)

![The install link](../../../assets/shopify/8-install-link.png)

**5. Install it on your store.** Open the install link, or on the app's **Overview** choose **Test app** under **Installs** and pick your store. Your store admin shows what the app needs; press **Install** (or **Update**).

![Your store approving the access](../../../assets/shopify/9-approve.png)

The app's page in your store admin then shows an empty placeholder page. That's expected: this app works in the background.

![The placeholder page in your store admin](../../../assets/shopify/10-placeholder.png)

**6. Copy the keys.** On the app's **Overview**, under **Credentials**, copy the **Client ID** and the **Client secret** (`shpss_…`).

**7. Connect.** In **Settings → Connectors → Shopify**, paste your store address, the client ID and the secret, press **Check store**, then **Connect store**.

Already have an older custom app with an Admin API token (`shpat_…`)? Choose **Have an Admin API token?** and paste that instead. Shopify stopped letting stores make new ones in 2026, but existing ones still work. Such a store syncs every 15 minutes, without webhooks.

**What each scope is for**

| Scope | Lets this app |
| --- | --- |
| `read_products`, `read_inventory` | Read products, sizes and stock, and hear about their changes |
| `read_orders` | Find website orders when a customer asks; see checkouts left unpaid, for **Finish your order** |
| `write_orders` | Create confirmed chat orders, mark them paid or cancelled, refund orders you approve |
| `read_merchant_managed_fulfillment_orders`, `write_merchant_managed_fulfillment_orders` | Mark chat orders shipped |
| `write_draft_orders` | Make a checkout link for the customer |
| `read_discounts` | Check discount codes |
| `read_shipping` | Quote your delivery fees |
| `read_returns`, `write_returns` | Record returns you accept in Shopify, and restock them when they come back |

**Adding scopes later** (for example after an update of this app):

1. In the app's **Versions**, create a new version with the full scope list above and **Release** it. It shows as **Active**.
2. Approve it on your store: on the app's **Overview**, choose **Test app** and pick your store. Your store admin opens a screen titled **"… needs access to"** listing the new access (customer data, edit orders, view discounts). Press **Update**.

Releasing alone isn't enough: until you press **Update**, Shopify keeps the old access and those features say "Access denied".

Shopify lets the app see the last 60 days of orders, so the AI can't find website orders older than that.

### What syncs

Active products with a price come in with their photos, type and description. Options (Size / Color) become sizes, each with its own price, stock and SKU. Stock Shopify doesn't track, or that may oversell, shows as 99. Right before an order, stock is checked with the store again.

### Instant updates (webhooks)

Connecting subscribes this app to **products create / update / delete** and **inventory levels update**, so product and stock changes show up within seconds. Shopify signs each one with your app's client secret, so nobody else can send fake changes. Switching to another store or disconnecting removes the subscriptions. Like WooCommerce, this needs the app to be reachable from the internet; otherwise changes arrive every 15 minutes.

### Orders

A confirmed chat order is created in Shopify, tagged `chat-order`, and takes the stock off there (respecting the product's "continue selling when out of stock" setting). Marking it paid, shipped or cancelled here does the same in Shopify; cancelling restocks it. Items that didn't come from the store are left out.

### In chats

- **Website orders**: order number (like `#1001` or `1001`) plus the phone or email on it.
- **Discount codes**: the AI checks a code before saying anything about it. Make them in **Discounts** in your store admin.
- **Store checkout**: the AI makes a draft order with the code applied and sends Shopify's own checkout link; the customer picks delivery and pays there. Only when the AI may send payment links without asking.
- **Delivery fees**: quoted from your shipping zones (**Settings → Shipping and delivery**): each zone's rates, including free delivery over an amount. Rates worked out at checkout (carrier rates) are quoted as "worked out at checkout". Needs the `read_shipping` scope; a store connected before it was added needs it added (see **Adding scopes later**).
- **Refunds**: as with WooCommerce, the AI only asks you; nothing is refunded until you approve. When you approve, Shopify refunds the payment the way the customer paid. If the order was paid manually (cash on delivery, bank transfer), Shopify records it and you pay it back yourself. Each approval refunds once, even if it's retried.
- Ratings are WooCommerce-only for now.

### Checkouts left unpaid

Add **Finish your order** from the routines gallery. When a customer who has chatted with you starts a checkout on your store and leaves without paying, they get one friendly message in that chat about an hour later, with what was in their cart and Shopify's link to finish:

> "Hi Maya! Your Red shirt (M) is still waiting. Need help with size or delivery? Finish here: …"

- Only customers who have written to you before, matched by the phone or email on the checkout. Nobody else is ever messaged; Shopify's own abandoned checkout email covers them.
- One message per checkout, and never more than one in 7 days per customer. Customers who asked not to be messaged are skipped.
- The store is checked every 15 minutes, only while the routine is on. Checkouts older than two days are let go.
- On WhatsApp, more than 24 hours after their last message it needs a message template, like any follow-up.
- Shopify only for now; WooCommerce has no built-in list of left carts.

### Trying it without a real store

In the Dev Dashboard, go to **Stores → Create store**, choose **Dev**, and tick **Generate test data**. It's free, full of sample products and discount codes, and can't take real payments. Then follow the steps above with that store.

![Creating a free dev store with test data](../../../assets/shopify/1-create-store.png)

## Google Sheets

Paste a link to a sheet anyone with the link can view, or sign in with Google to also write stock and orders back. The page shows the columns it reads. Signing in needs Google set up once by whoever runs this app: see [Connect Google](/self-host/google/).

## Switching and disconnecting

Connecting another store or sheet asks first. The one you switch away from stays **saved**: its keys are kept and its products hidden. Its page shows **Use again** to switch back in one click (its products come back on the next sync), **Details** to see the saved address and keys, and **Remove** to delete the saved keys for good.

Disconnecting the one in use keeps its products as they are, editable here again. Nothing is deleted from your store or sheet.

## No website? Add products from photos

On **Products → From photos** (or in setup), pick up to 30 photos from your phone, a few of each product if you like. The AI sorts them into products and writes each name and description from what the photos show; you add the price, sizes and stock, then save. It never guesses a price, and anything it isn't sure of (like the material) is marked "Check".

## Product cards on WhatsApp

When a customer is choosing, the AI can show a few products as cards: photo, name, price and one button. For a product on your store's website, the button opens its page there; otherwise it's a reply, and the AI takes the order in the chat. Customers swipe through several cards.

Cards need this app on a public web address (WhatsApp fetches the photos by link); until then, and on other channels, the AI sends the photos with their name and price instead.

## When something's wrong

| You see | Do this |
| --- | --- |
| "Shopify refused the app's keys" | Check the client ID and secret, that the app is installed on the store, and that the app and store are in the same Shopify organization (create the store from the Dev Dashboard). |
| "Access denied for …" (Shopify) | A scope is missing or not approved yet: see **Adding scopes later**. |
| "This app is not approved to access the Order object" (Shopify) | Choose **Custom distribution** for the app (step 4). |
| "WooCommerce refused the keys" | Make a new key with **Read/Write** permissions. |
| The store's page says changes arrive every 15 minutes | This app isn't reachable from the internet yet. Once it is, reconnect to add the webhooks. |
| An order "didn't reach the store" in the activity feed | It retries on its own. If it keeps failing, the message says why (often a product deleted in the store). |
