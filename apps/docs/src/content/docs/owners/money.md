---
title: Money
description: Check a courier's cash-on-delivery payout, or a wallet's settlement, against your orders.
sidebar:
  order: 9
---

Couriers and wallets collect money for your orders and pay you later, minus their fees. The Operations agent checks their statements for you, so you know who paid and who still owes you.

## Check a payout

1. Download the statement from the courier's or wallet's dashboard (Excel, CSV or PDF), or take a clear photo of a printed one.
2. Attach it in **Ask**, or send it to your Telegram bot, and say who sent it: "Pathao sent this week's payout." A photo is read with your Photos model; if its numbers don't add up to the printed total, the agent asks for a clearer one.
3. The agent reads it and shows what it found:
   - **Will mark paid:** orders on the statement whose amount matches, with the fees taken and what reaches you.
   - **Amount differs**, **already paid** or **no matching order:** left as they are, for you to look at.
   - **Still unpaid:** orders sent with that courier more than 3 days ago that aren't on the statement.
4. Tap **Approve** on the card, and exactly those orders are marked paid. Nothing changes before you approve, and the same statement can't be applied twice when it has its own number or date.

Orders are matched by their tracking number or order number, so add the courier and tracking number when you mark an order sent.

## Who still owes you

- Ask: "How much do couriers owe me?"
- Turn on the **Money check** Autopilot job: every Monday it tells you which courier still owes money for orders sent more than a week ago.
