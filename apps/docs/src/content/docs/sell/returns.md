---
title: Returns and exchanges
description: The Shop assistant runs returns from your own rules; you decide what it may accept, and every refund waits for you.
sidebar:
  order: 7
---

The Shop assistant handles returns and exchanges in the chat, using **your rules in your own words**. There are no return settings to fill in: change how returns work by editing your Returns skill.

## Your rules: the Returns skill

In **Agents → Skills**, add **Returns and exchanges** from **Start from an example** and make it yours, for example:

```
1. Check the order with check-return.
2. Returns within 7 days of delivery, unworn with tags on.
3. Items bought on sale are final.
4. Size or colour swaps are free; the customer sends the item back.
5. Damaged or wrong item: ask for a photo, then offer a replacement or money back.
6. Start the return with start-return. The owner refunds.
```

New shops get one from **Suggest** in the **Finish setup** card on Home, written from the returns line in **How you sell**. Without a Returns skill the agent still takes requests, but every one comes to you.

## What the agent does

1. Checks the order is really this customer's (their own chat order, or a website order opened with its phone or email).
2. Asks which items, how many and why; asks for a photo if it's damaged or wrong; asks if they want money back, an exchange (for what) or a replacement.
3. Compares it with your rules. Days since the order was sent, and since it arrived (when the customer told the agent), are worked out by the app, not guessed.
4. Accepts it, or asks you (see below), and tells the customer what happens next. It never says a return is accepted, or money is sent, unless that really happened.

## What it may decide

**Agents → Shop assistant → AI permissions → Returns and exchanges**:

| | |
| --- | --- |
| **Ask me** (default) | Every request comes to you as a card in the chat: **Accept** or **Decline** (say why, and the agent tells the customer kindly). |
| **Auto** | The agent accepts requests that fit your Returns skill, after a second check agrees. Anything outside your rules still comes to you. |
| **Never** | The agent takes the details and hands the chat to your team. |

**Refunds always wait for you**, whatever this is set to.

## When the item comes back

Press **Got it back** on the return in the chat's details panel, or tell the Operations agent: "got #1024 back".

- Stock goes back up (products from a sheet or store keep their stock there; Shopify restocks its own).
- **Money back:** a refund card waits for you. Shopify and WooCommerce refund through the store; for other orders you send the money and the agent tells the customer.
- **Exchange or replacement:** the agent confirms the details and places the new order. What they returned counts as paid; if the new item costs more, they pay the rest like any balance, and if it costs less, a refund card for the difference comes to you.

## Keeping an eye on returns

- Each chat's returns show in its details panel, and every step in **Agents → Shop assistant → Activity**.
- Ask the Operations agent: "which returns are open?"
- The **Open returns check** routine tells you each morning about returns waiting for you, items that haven't come back after a week, and returns not settled yet.

## Shopify

Accepted returns are recorded in Shopify too, and restocked there when you press **Got it back**. This needs the `read_returns` and `write_returns` access; a store connected earlier needs them added (see [Products from your store](/connect/store-or-sheet/)).
