---
title: Connect other apps
description: Give the AI more to work with, like parcel tracking or your own system, with money kept behind your approval.
sidebar:
  order: 2
---

**Settings → Connectors** is where the AI gets new abilities from services you already use.

| Section | What |
| --- | --- |
| **Where your products come from** | Added here, Google Sheets, WooCommerce or Shopify. See [Your store or sheet](/connect/store-or-sheet/). |
| **Apps** | Ready-made connections |
| **Couriers** | See [Delivery and couriers](/sell/delivery/) |
| **Webhooks** | See [Send events to other apps](/connect/webhooks/) |
| **Add your own** | Your own API, or an MCP address |

## Ready-made apps

Paste a key and the AI can use the service.

| For | Apps |
| --- | --- |
| **Tracking and shipping** | AfterShip, Shippo, EasyPost, ShipStation |
| **Payments** | Stripe, Razorpay |
| **Returns** | Loop Returns |
| **Loyalty** | Smile.io, LoyaltyLion |

Or just ask: "Track my customers' parcels." The assistant suggests a connection that fits your country and gives you a link to paste the key. Keys never go in the chat.

## Each tool has a switch

A connected app gives the AI several tools: "look up a parcel", "create a label". Each one is set to **Auto**, **Ask me** or **Never**, with a switch per agent. Tools that only read start on **Auto**. Tools that change something start on **Ask me**.

### Tools that move money

When you connect a service, each of its tools is judged: does this move money? If the answer is yes or unsure, the tool can't be set to **Auto**. "Money always asks you."

## Your own API

Have your own system, like a warehouse or a booking tool? **Your own API** teaches the AI to call it, in three steps.

1. **What it does.** Describe it, and choose **Reads** or **Changes, asks first**.
2. **Connect.** The address, GET or POST, up to 10 inputs, and how to sign in.
3. **Try it.**

It must be an HTTPS address on the public internet. A tool that changes something always shows you a card first. Up to 20 can be switched on.

These are the only connected tools the Shop assistant can use, alongside your products. So "check our warehouse for size L" can be answered in a customer's chat.

## An MCP address

For services that speak MCP, **MCP address** takes a **Name**, a **Server address** and how to sign in. Its tools appear with the same switches.

The AI that talks to customers never uses MCP apps. They're for the agents that work for you.

## In routines

A job that runs with nobody watching only uses tools set to **Auto**, and each call is checked against what the job was asked to do. See [Only what you wrote](/run/routines/#only-what-you-wrote).
