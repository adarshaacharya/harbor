---
title: Bargaining and discounts
description: Let the AI bargain in its own words, following your rules, never below your lowest price.
sidebar:
  order: 6
---

The AI can bargain when a customer asks for a lower price. You tell it how in your own words; the app guards a lowest price no message can talk it past. An order placed in the same chat uses the price the AI agreed.

## Turn it on

In **Agents → Shop assistant → Tools** (AI permissions):

| Setting | What it does |
| --- | --- |
| **Largest discount (%)** | How far below the price the AI may go. 0 = fixed prices: the AI never bargains and says politely that prices are fixed. |
| **On orders from** | Lower prices only when the item's total reaches this amount. |
| **Never below cost + (%)** | For items with a cost price: never under cost plus this margin. |

Add **cost prices** on a product's page, under **Cost**. Only you and your admins see them; the AI never does. They work on products from a store or sheet too.

## How it bargains

The AI bargains like a shopkeeper, in its own words and its own prices, following your **Bargaining** skill if you have one. Before it says any lower price, the app checks it against your lowest:

- At or above your lowest: approved, saved with the chat, and used by any order placed in it.
- Below: refused. The AI isn't told how low it can go, only "too low", so it offers higher or something else.
- After three refusals on an item it must hold its last offer, so it can't guess its way down to your lowest.
- It never goes back up in the same chat, and an offer holds for 48 hours.

Your lowest for one item is the higher of: the price less your largest discount, and the cost plus your margin. For a jacket at 5,000 with a cost of 4,000, a 15% largest discount and a 10% margin, it's 4,400 (15% off would be 4,250, but cost plus 10% is 4,400).

## Tell it how to bargain

In **Agents → Shop assistant → Skills**, start from the **Bargaining** example and change it to how you sell, for example: "Come down 5% at a time. Offer 2 for a better price before cutting again. After two steps, say it's my best price. Never go lower for rude customers." The AI follows it; the app still guards your lowest.

## What you see

Each offer is saved with the chat, so you can ask **Ask your shop** things like "How much did we give away in bargaining this week?" The order shows the agreed price on each item.
