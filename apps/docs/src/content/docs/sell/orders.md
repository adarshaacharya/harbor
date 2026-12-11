---
title: Orders
description: How an order moves from chat to delivered, what the AI may do with it, and what always comes to you.
sidebar:
  order: 3
---

## An order's life

| Status | Means |
| --- | --- |
| **To confirm** | Placed in a chat, waiting for a yes |
| **To ship** | Confirmed. Stock has come off. |
| **Shipped** | With the courier, tracking number attached |
| **Delivered** | Arrived |
| **Came back** | Returned by the courier |
| **Cancelled** | |

**Orders** has tabs for **To confirm**, **To ship**, **Shipped**, **Cancelled** and **All**. Delivered and returned orders show under **Shipped**.

Payment is shown beside it: **Paid**, **Part paid** or **Unpaid**.

## What the AI does

The Shop assistant places the order when a customer says yes. It then waits **To confirm** until someone confirms it.

Who confirms is your choice, in **AI permissions → Confirming and cancelling orders**:

| | |
| --- | --- |
| **Ask me** (default) | A card for each order |
| **Auto** | The AI confirms orders that fit your **Orders** skill |
| **Never** | Your team confirms all of them |

Your **Orders** skill sets the line in your own words: "Confirm anything under $100 with a full address. Leave bigger ones for me."

### Some things ask you even on Auto

- Cancelling an order that has money paid on it
- A change that would send money back
- A customer who proved the order only by typing its number and phone
- A delivery charge a second check isn't sure about

## Delivery charges

Two places feed the charge.

- **Settings → Shop → Usual delivery charge:** one flat amount you can change per order.
- **Delivery areas and times** in Shop basics: your rule in your own words, like "$5 in the city, $9 elsewhere, free over $75".

The AI puts the right charge on each order and names the rule it used, which you see when you confirm. A connected Shopify or WooCommerce store's own rates are used for its orders.

## Changing an order

Customers can ask the AI to change a confirmed order: another size or colour, how many, add or remove an item, a new address or phone, or switching to cash on delivery.

- It tells the customer exactly what changes and the new total, and changes it only once they say yes.
- Prices come from your catalogue, and stock moves with the change.
- It works only while the order is **To confirm** or **To ship**. Once booked with a courier, or if the order came from your website, it can't be changed here.
- After 3 changes to one order, the next goes to you.
- When a confirmed order changes, the bell tells you, in case it's already packed.

## Approvals don't wait forever

A card nobody answers counts as no.

| Card | Waits |
| --- | --- |
| Payment link | 2 hours |
| Draft reply | 24 hours |
| Order change | 2 days, then the chat goes to your team |
| Return | 3 days |
| Refund | 7 days |

## Invoices

Every order has an invoice link you can send. It shows your shop's details, the items, discount, tax, delivery, the total, and whether it's paid, with **Print or save as PDF**.

## From the assistant

Tell the Operations agent "confirm 1042 and 1043", "mark 1024 sent" or "cancel 1024". You get a card for each.

## Who can do what

Owners, admins and agents can confirm, cancel, change, ship and mark paid. Profit on an order is shown only to owners and admins. Orders are never deleted.
