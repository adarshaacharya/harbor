---
title: Ask your shop
description: "The Operations agent in Ask: questions, files, bulk changes, plans for big jobs, practice chats and quality checks."
sidebar:
  order: 2
---

**Ask** (at the top) opens the [Operations agent](/team/agents/). It answers questions about chats, orders, sales and stock, and makes changes after you approve them. It remembers useful things between chats in its **Memory**.

- **Questions:** "How were sales this week?", "Who are my best customers?". Numbers come from your data, never guessed.
- **Files:** "Chart my sales by category", "Export orders to Excel for my accountant", "Make a PDF price list". The file shows under the answer.
- **Your files:** attach a supplier's Excel, a CSV or a PDF with the paperclip. "Compare these prices with mine."
- **Many changes at once:** "Raise all dress prices 5%, round up to the dollar". You get one card listing every change, old and new, to **Approve** or **Decline** with what to change. Nothing changes until you approve. On Telegram the card comes with the same buttons.
- **Big jobs:** "Get my shop ready for Black Friday." It shows a short plan first, and you approve it before anything starts. See [Plans for big jobs](#plans-for-big-jobs).
- **New products from photos:** attach 1–4 photos of one product (or tap **From photos** on Products) and say the price and stock: "Linen shirt, 48, sizes M L XL, 5 each." It drafts the name and description from the photos, never the price, and shows a card to **Approve** or **Decline** with what to change. Works on Telegram too. Shops whose products come from Shopify or WooCommerce add them in the store.
- **Your shop page:** for shops without a website. Turn it on in **Settings → Shop** and put the link in your Instagram or Facebook bio. It shows your products with photos, prices and stock; every button opens a chat (WhatsApp with a ready message, Messenger or the website chat), where the AI takes the order. To change it, ask: "put the new arrivals first", "hide sale items", "write an intro"; you approve each change on a card. Shops with WooCommerce or Shopify don't need it: their store is the shop window.
- **Found by Google and ChatGPT:** the shop page carries the product details search engines and AI shopping agents read, with a sitemap, a Google Merchant Center feed (copy its link from Settings → Shop) and a feed in OpenAI's format. Ask "Can Google and ChatGPT find my products?" and it lists products missing a photo, description, category or clear name, and proposes fixes on cards.
- **Send with a courier:** "Book a courier for order 1042." Connect the courier first in **Settings → Connectors → Couriers** (Pathao for Nepal and Bangladesh, Steadfast and RedX for Bangladesh, Nepal Can Move for Nepal, Shiprocket for India; test mode where the courier has one). Shiprocket also needs the PIN code and state, which it takes from the customer's address. It looks up the area or branch when the courier needs one, then shows a card with the address, phone, cash to collect and parcel. Approve books it: the order is marked sent with the tracking number, and the app checks every few hours, marking it delivered or telling you about a return.
- **Set up for your country:** "How do customers here usually pay?" It checks what shops in your country usually use (like Razorpay and UPI in India, Paystack and mobile money in Kenya, Khalti and eSewa in Nepal, Mollie in Europe), says what you already have, and links to where to set up the rest. It can add a missing skill too, after you approve its card.
- **Connect a service:** "Track my customers' parcels." It suggests a ready-made connection that fits your country (like AfterShip, about 1,100 couriers) and gives you a link to paste your key there, never in the chat. After that, customers asking "where's my order?" get an answer, and you can ask it too. Anything that changes something (like adding a parcel to tracking) shows a card first. **Settings → Connectors → Apps** lists them all; "Your own API" below lets you build one.
- **Jobs:** "Every Sunday, send me a sales PDF on Telegram." It sets up the job; you can edit it on [Routines](/run/routines/).
- **Reports to keep:** after an answer with numbers or a file, "Save this as a report and send it to me every Monday on Telegram." It re-runs the same steps with no AI; see [Your reports](/run/reports/#your-reports). Files it makes on Telegram arrive as documents.

It works on a copy of your data in a locked-down sandbox with no internet. It can't change your shop by itself: every change (prices, stock, orders, returns, messages to customers, the AI switch, jobs, new products) shows a card first, and nothing happens until you tap **Approve**. **Decline** with a note, like "make it 49", and it fixes the card.

## Undo

Changes to prices, stock, product details and the shop page can be undone for 7 days:

- **In Ask:** a card that ran shows **Undo** next to it. One tap puts back everything that card changed, even 50 prices. Then it shows **Redo**.
- **On Products:** after a save, the message at the bottom has **Undo**.
- **On a product's page:** **History** lists each change, who made it and when, with **Undo** for that one line.
- **By asking:** "undo this morning's price change". You get a card listing what goes back.

If something changed again since (a sale took one off stock), that item is left as it is and you're told. Messages already sent, payments, orders and courier bookings can't be undone; their cards say so before you approve.

## Plans for big jobs

Some jobs leave the choices to the agent: "Get my shop ready for Black Friday", "Clean up my catalogue", "Prepare for the holiday sale". For these it doesn't start changing things. It looks at your stock, sales, posts and chats first, then shows you a plan to approve.

**When to use it:** when you know the goal but not every step. When you already know exactly what you want ("set the red shirt to 35", "confirm orders 1042 and 1043"), just say so: you get the change card straight away, with no plan.

**How it works:**

1. Ask for the job in your own words. Saying the date, your budget or what to leave alone helps: "Get ready for Black Friday, no discounts over 20%."
2. A **Plan** card shows what it found in one line, then the steps, each saying what it changes and how much: "Restock 4 jackets that sold out last Black Friday", "Draft 3 Black Friday posts".
3. Tap **Approve plan**, or **Change it** and say what to change: "skip the posts", "only dresses". You get a new plan to approve.
4. Once approved, the steps become a checklist that ticks off as it works.
5. **Every change still asks you first.** Approving the plan only lets it start: prices, stock, orders, posts and messages each come as their own card to **Approve** or **Decline**. Several changes in one step come on one card.

Plans work on Telegram too, with the same **Approve plan** and **Change it** buttons; after **Change it**, reply with what to change.

Tips:

- Keep plans short. If one is too big, ask for part of it: "just the stock and the shop page for now".
- Ignoring a plan changes nothing. To start over, open a **New chat**.
- If a plan can't be prepared (for example the sandbox is down), the agent writes it in the chat instead and waits for you to say go.

## Practice chats

Before going live, and after changing the AI, open **Review → Tests → New test**. Pick a kind of customer (a bargainer, someone upset about a late order, a refund seeker, a trickster, someone writing in another language, a wholesale buyer, a buyer abroad, someone unsure about sizes) and an AI plays them against your sales AI. Nothing is sent. Each chat is scored 1–5 against your products and policies, with what went well and what didn't.

## Quality checks

Half an hour after a chat goes quiet, the AI checks how its replies went: wrong prices or policies, promises your policies don't support, questions left unanswered, missed sales, tone, and passing to a person too late or for no reason. Chats that went wrong show **to check** at the top of the inbox, with what went wrong under each AI reply, and in **Review → To fix**. Mark them **Done**, or **Not a problem** so the check stops flagging the same thing. The cost shows in usage as "Quality checks".
