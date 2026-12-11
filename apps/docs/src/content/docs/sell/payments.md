---
title: Payments
description: Take money online or by hand, and know exactly what marks an order paid.
sidebar:
  order: 4
---

Customers pay through your own accounts. The app sends the link and records the result. It never holds the money.

Set it up in **Settings → Payments**. Pick the country you sell in and it shows what shops there usually use.

## Online payments

Marked paid by itself.

| Provider | Where |
| --- | --- |
| **Khalti**, **eSewa** | Nepal |
| **Razorpay** | India |
| **Paystack** | Nigeria, Ghana, Kenya, South Africa |
| **Flutterwave** | 11 African countries |
| **Xendit** | Indonesia, Philippines, Vietnam, Thailand, Singapore, Malaysia |
| **Mollie** | Europe |
| **Card (Stripe)** | Worldwide |
| **PayPal** | Worldwide, 25 currencies |

Click **Set up**, paste the key from your provider's dashboard, and turn on **Test mode (no real money)** to try it first. Paystack and Flutterwave need the customer's email.

## Payments you confirm

| Method | You enter |
| --- | --- |
| **QR code** | Your QR image |
| **Bank transfer** | Bank, account name, account number |
| **Wallet or other** | The details customers need |
| **Cash on delivery** | Optionally **Ask for an advance first**, the advance amount, and **Only for orders over** |

For these the AI gives the customer your details, and a person marks the order paid.

## Payment links

The AI sends a payment link when a customer is ready to pay, or you press **Send payment details** on the order. The page shows **Pay with…** buttons for each method you've set up, with a choice of advance or full amount when you ask for an advance.

The AI asks you before each link goes out. To let it send links alone, set **AI permissions → Payment links** to **Auto**.

## What marks an order paid

| How they paid | What happens |
| --- | --- |
| **Online** | The app asks the provider. When it confirms, the order is marked paid and the customer gets "Payment of $48 received for order #1042. Thank you!" |
| **By hand** | A teammate clicks **Mark paid** |

The AI never marks an order paid. That is always a person or the payment provider.

## Payment screenshots

Customers love sending a screenshot as proof. A screenshot is only their word.

The AI reads the amount and reference, thanks the customer and says the team will check. Then it:

- adds a private note: "Check your account before marking the order paid."
- warns you if the reference was used before or the amount doesn't match
- puts a card in front of you: "Mark order #1042 paid?"

You check your account and approve. Nothing is marked paid before that.

## Cash on delivery

- **Check cash-on-delivery orders** (on by default) asks the customer to confirm after the order is confirmed, which cuts refused parcels.
- **Ask for an advance first** takes part of the money before you ship.
- When the courier pays you, **Mark paid**, or upload the courier's statement to the assistant and approve the match. See [Money](/run/money/).

## Refunds

Always your approval, every time. For a Shopify or WooCommerce order the refund goes through the store. For a chat order the app records it and you send the money yourself; the AI then tells the customer.

See also [Returns and exchanges](/sell/returns/).
