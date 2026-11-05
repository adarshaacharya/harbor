---
title: Ask your shop
description: "The Operations agent in Ask: questions, files, bulk changes, practice chats and quality checks."
sidebar:
  order: 5
---

**Ask** (at the top) opens the [Operations agent](/owners/agents/). It answers questions about chats, orders, sales and stock, and makes changes after you approve them. It remembers useful things between chats in its **Memory**.

- **Questions:** "How were sales this week?", "Who are my best customers?". Numbers come from your data, never guessed.
- **Files:** "Chart my sales by category", "Export orders to Excel for my accountant", "Make a PDF price list". The file shows under the answer.
- **Your files:** attach a supplier's Excel, a CSV or a PDF with the paperclip. "Compare these prices with mine."
- **Many changes at once:** "Raise all saree prices 5%, round to 50". You get one card listing every change, old and new, to **Approve** or **Decline** with what to change. Nothing changes until you approve. On Telegram the card comes with the same buttons.
- **Big jobs:** "Get my shop ready for Eid." It looks at your stock, sales and posts first, then shows a short plan. Tap **Approve plan**, or **Change it** and say what to change ("no discounts") for a new plan. Approving the plan only lets it start: it works through the steps as a checklist, and each change still shows its own card. On Telegram the plan comes with the same buttons.
- **New products from photos:** attach 1–4 photos of one product (or tap **From photos** on Products) and say the price and stock: "Kurta, 1800, sizes M L XL, 5 each." It drafts the name and description from the photos, never the price, and shows a card to **Approve** or **Decline** with what to change. Works on Telegram too. Shops whose products come from Shopify or WooCommerce add them in the store.
- **Your shop page:** for shops without a website. Turn it on in **Settings → Shop** and put the link in your Instagram or Facebook bio. It shows your products with photos, prices and stock; every button opens a chat (WhatsApp with a ready message, Messenger or the website chat), where the AI takes the order. To change it, ask: "put the new kurtas first", "hide sale items", "write an intro"; you approve each change on a card. Shops with WooCommerce or Shopify don't need it: their store is the shop window.
- **Found by Google and ChatGPT:** the shop page carries the product details search engines and AI shopping agents read, with a sitemap, a Google Merchant Center feed (copy its link from Settings → Shop) and a feed in OpenAI's format. Ask "Can Google and ChatGPT find my products?" and it lists products missing a photo, description, category or clear name, and proposes fixes on cards.
- **Send with a courier:** "Send order 1042 with Pathao." Connect the courier first in **Settings → Connectors → Couriers** (Pathao for Nepal and Bangladesh, Steadfast and RedX for Bangladesh, Nepal Can Move for Nepal, Shiprocket for India; test mode where the courier has one). Shiprocket also needs the PIN code and state, which it takes from the customer's address. It looks up the area or branch when the courier needs one, then shows a card with the address, phone, cash to collect and parcel. Approve books it: the order is marked sent with the tracking number, and the app checks every few hours, marking it delivered or telling you about a return.
- **Set up for your country:** "How do customers here usually pay?" It checks what shops in your country usually use (like Razorpay and UPI in India, Paystack and mobile money in Kenya, Khalti and eSewa in Nepal, Mollie in Europe), says what you already have, and links to where to set up the rest. It can add a missing skill too, after you approve its card.
- **Connect a service:** "Track my customers' parcels." It suggests a ready-made connection that fits your country (like AfterShip, about 1,100 couriers) and gives you a link to paste your key there, never in the chat. After that, customers asking "where's my order?" get an answer, and you can ask it too. Anything that changes something (like adding a parcel to tracking) shows a card first. **Settings → Connectors → Apps** lists them all; "Your own API" below lets you build one.
- **Jobs:** "Every Sunday, send me a sales PDF on Telegram." It sets up the job; you can edit it on [Routines](/owners/routines/).

It works on a copy of your data in a locked-down sandbox with no internet. It can't change your shop by itself: every change (prices, stock, orders, returns, messages to customers, the AI switch, jobs, new products) shows a card first, and nothing happens until you tap **Approve**. **Decline** with a note, like "make it 1900", and it fixes the card.

## Practice chats

Before going live, and after changing the AI, open **Agents → Sales agent → Practice chats**. Pick a kind of customer (a bargainer, someone upset about a late order, a refund seeker, a trickster, a Nepali speaker, a wholesale buyer, a buyer abroad, someone unsure about sizes) and an AI plays them against your sales AI. Nothing is sent. Each chat is scored 1–5 against your products and policies, with what went well and what didn't.

## Quality checks

Half an hour after a chat goes quiet, the AI checks how its replies went: wrong prices or policies, promises your policies don't support, questions left unanswered, missed sales, tone, and passing to a person too late or for no reason. Chats that went wrong show **to check** at the top of the inbox, with what went wrong under each AI reply, and in **Needs you** on the Sales agent's Activity. Mark them **Done**, or **Not a problem** so the check stops flagging the same thing. The cost shows in usage as "Quality checks".
