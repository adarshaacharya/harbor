---
title: Money
description: Check a courier's cash-on-delivery payout, or a wallet's settlement, against your orders.
sidebar:
  order: 4
---

Couriers and wallets collect money for your orders and pay you later, minus their fees. The Operations agent checks their statements for you, so you know who paid and who still owes you.

## Online payments

**Settings → Payments → Online payments** lists the payment apps for where you sell first: Khalti and eSewa (Nepal), Razorpay (India), Paystack and Flutterwave (Africa), Xendit (Southeast Asia), Mollie (Europe), plus Stripe and PayPal almost everywhere. Paste the keys from the app's dashboard; test keys take test payments.

The AI sends the customer a payment link, and an order is marked paid only after the payment app confirms the full amount. Paystack and Flutterwave send a receipt by email, so the payment page asks for the customer's email when you don't have it.

## The Money page

**Money** in the sidebar (owners and admins) shows your cash for this month, last month or the last 3 months, in tabs:

- **To collect:** orders not paid yet, by who holds the money: each courier, orders not sent yet, or online payments still waiting. The oldest is marked when it's over a week. Tap a line for its orders.
- **Received:** payouts, online payments and orders marked paid. Tap a payout to see every line of its statement: which order it paid, the fee, and lines that matched no order.
- **Costs:** what couriers and wallets kept, refunds you approved, and expenses you add with **Add expense**.
- **Customers owe:** shows when you sell on credit. What each customer owes, by when.

At the top, **Left after costs** is what stays once costs come off. The download button gets the period's money in and out for your accountant, as a CSV that opens in Excel or Google Sheets.

Money in another currency (a store selling in USD) is shown apart from your shop's currency, never added to it.

## Check a payout

1. Download the statement from the courier's or wallet's dashboard (Excel, CSV or PDF), or take a clear photo of a printed one.
2. Attach it in **Ask**, or send it to your Telegram bot, and say who sent it: "The courier sent this week's payout." A photo is read with your Photos model; if its numbers don't add up to the printed total, the agent asks for a clearer one.
3. The agent reads it and shows what it found:
   - **Will mark paid:** orders on the statement whose amount matches, with the fees taken and what reaches you.
   - **Amount differs**, **already paid** or **no matching order:** left as they are, for you to look at.
   - **Still unpaid:** orders sent with that courier more than 3 days ago that aren't on the statement.
4. Tap **Approve** on the card, and exactly those orders are marked paid. Nothing changes before you approve, and the same statement can't be applied twice when it has its own number or date.

Orders are matched by their tracking number or order number, so add the courier and tracking number when you mark an order sent.

## Who still owes you

- Ask: "How much do couriers owe me?"
- Turn on the **Money check** routine: every Monday it tells you which courier still owes money for orders sent more than a week ago.
