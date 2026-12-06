---
title: Onboarding
description: The ten setup steps a new shop walks through, what each one asks and what the AI does with it.
sidebar:
  order: 4
---

The first time anyone opens a fresh install, setup starts. It has ten steps in four parts and takes about ten minutes. You can leave and come back, and everything can be changed later in **Settings**.

A preview beside each step shows what customers will see. A step counts as done from real data, so anything you already set up in Settings is ticked.

## Your shop

### 1. You

Your name, email, password and photo. You become the owner. On a fresh install only the email given to the installer can do this; see [The first visit](/self-host/install/#the-first-visit).

### 2. Your shop

Shop name, logo, kind of shop, currency and time zone. Customers see the name and logo.

**Your website** is optional and worth filling in. Paste the link and the app reads your delivery, returns, payment, about and contact pages. They become what the AI knows about your shop, so you type less in the next step. If the site is a Shopify or WooCommerce store, you're pointed to connect it, so products come from the store.

### 3. How you sell

**Delivery** and **Payment** are required. Returns and exchanges, opening hours, location and a phone or website are optional.

Write them the way you'd tell a new shop assistant: "$5 in the city, $9 elsewhere, free over $75. Card, PayPal or cash on delivery." The AI answers customers with these words and puts the right delivery charge on each order.

## Set up selling

### 4. Connect your AI

One OpenRouter or Vercel AI Gateway key runs everything. Or choose **My own keys** and use OpenAI, Gemini, DeepSeek, Anthropic and others, one job at a time. You pay the provider directly. See [AI models and costs](/team/ai-models/).

### 5. Add your products

The step asks first: **Do you have a website store?**

- **Yes, Shopify or WooCommerce.** Connect it and products, prices and stock come from the store. Your store stays the master copy. See [Your store or sheet](/connect/store-or-sheet/).
- **No, I sell on social media.** Add products one by one, or **Upload a spreadsheet** (CSV). Rows without a name or price are left out and listed, so you can fix them.

The AI only sells what is here, at these prices.

### 6. Connect a channel

Website chat takes about a minute and is the quickest way to see the AI work. WhatsApp, Instagram, Messenger and email are set up here too, or later in **Settings → Channels**. The Meta channels need a public HTTPS address; the step says so when your install doesn't have one yet.

## Make it yours

### 7. Try your AI

Chat as a customer would. Ask for a price, ask for a discount, ask about delivery. The AI answers from your products and your words. Nothing is sent to anyone.

### 8. Tailor your AI

Answer three questions: what you sell and who buys, how the AI should sound, and what takes most of your time. The app looks at your shop and suggests instructions, [skills](/team/skills/) and [routines](/run/routines/) that fit. Untick what you don't want, edit the text, and **Add**. Or skip it. Nothing changes until you press **Add**. See [Suggest setup](/team/agents/#suggest-setup).

### 9. Add your team

Add teammates, or skip. When the install has email set up, they get an invite link.

## Go live

### 10. Turn on AI replies

A summary shows your shop, AI model, products, channels and team. **Turn on AI replies** starts the Shop assistant. You can pause it any time from its page in **Agents**.

Not ready to let it send by itself? Set a channel to **Drafts** in [what wakes the Shop assistant](/team/agents/#what-wakes-an-agent): the AI writes each reply and a teammate sends it.

## When a channel stops working

If WhatsApp, Instagram or Messenger can't send (an expired access token, a removed permission, a restricted account) or a mailbox can't sign in, **Inbox** gets a red dot, the inbox shows which channel and why, and **Fix** opens **Settings → Channels**. Update the token there; the warning clears with the next reply that goes out.
