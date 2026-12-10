---
title: Use it from your AI apps
description: Ask about your shop and make changes from ChatGPT, Claude, Gemini, Cursor and other AI apps.
sidebar:
  order: 4
---

If you already live in an AI app, your shop can live there too. Ask "how were sales this week?" in that app and it asks your shop.

## Connect

Go to **Settings → MCP & message apps** and pick your app under **MCP**. Each card opens that app's own steps:

| App | How it connects |
| --- | --- |
| **ChatGPT** | **Plugins → + → Add custom MCP server**, paste your shop's address, choose **OAuth**. Business and Enterprise plans. |
| **Claude** (web, desktop, phone) | **Add to Claude** opens Claude's connector form with your shop filled in. On Team and Enterprise an owner adds it once. |
| **Claude Code** | One `claude mcp add` command, then `/mcp` to sign in. |
| **Codex** | `codex mcp add` and `codex mcp login`, or **MCP servers → Add server** in the code editor. |
| **Gemini** | **Settings → Connected Apps → Add a custom app** (personal accounts in the US for now), or one `agy mcp add` command in Antigravity. |
| **Cursor** (now Grok Build) | **Add to Cursor** installs it in one click. |
| **GitHub Copilot** in VS Code | **Add to VS Code** installs it in one click. |
| **Windsurf** (now Devin Desktop) | A few lines in its MCP settings file. |
| **Any MCP app** | Any app that adds a remote MCP server (Perplexity, Le Chat, Zed and more) works with your shop's address. |

Every app sends you back here to sign in. Choose the **Shop**, tick **Allow changes** if you want more than questions, and **Allow**.

From then on that app acts as you, in that shop, with your role. Its card shows **Connected**, and opening it lets you **Disconnect**, which cuts it off at once.

ChatGPT, Claude and the Gemini app reach your shop over the internet, so they need it on a public HTTPS address. Apps on your own computer (Claude Code, Codex, Cursor, VS Code) also work on a shop running locally.

## What it can do

- **Ask anything** the assistant can answer from your data.
- **Look things up:** sales numbers, orders, customers, chats, stock, posts.
- **Make changes**, when you allowed them: stock, a price, an order, the AI switch, a message to a customer, marking a return received, scheduling a post.

## Changes are confirmed there

Inside the app, a change happens in two steps. It first shows you exactly what will change. Only after you agree in that app does it go through.

That confirmation happens in the AI app, not on an approval card here. Leave **Allow changes** unticked if you want that app to be read-only.

## Personal tokens

For an app that can't sign in, open **Any MCP app** and make a **Personal token**, either **Look things up** or **Look up and make changes**. Send it as a Bearer token.

## Telegram

**Message apps** on the same page is where you connect your shop's Telegram bot: ask about your shop, get alerts for new orders and handovers, and a morning summary. See [On your phone](/run/on-your-phone/).
