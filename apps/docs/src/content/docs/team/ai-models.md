---
title: AI models and costs
description: One key for everything, or a key per job, and what Decisions are.
sidebar:
  order: 8
---

The AI does five jobs: **Writing** replies, reading **Photos**, **Search** by meaning, **Voice notes** and **Decisions**. You pay your AI provider directly; nothing goes through us.

## One key for everything

Pick a gateway in **Settings → Models, keys & usage**, paste one key, and every job runs on it. You can choose each job's model from a dropdown.

| Gateway           | Cost                       | Good to know           |
| ----------------- | -------------------------- | ---------------------- |
| OpenRouter        | About 5% on credit you buy | Easiest sign-up        |
| Vercel AI Gateway | No extra fee               | Needs a Vercel account |

Both run Decisions with TypeSafe's Jev on the same key. Voice notes join when the key can transcribe.

## A key for each job

Use your own OpenAI, Gemini, DeepSeek, Anthropic, Groq, Mistral or other keys, one job at a time.

Or run models yourself with Ollama, LM Studio or vLLM: pick **Other (OpenAI-compatible)** and enter the server's address.

## Decisions

On every customer message the AI decides: does it need a reply, a person, a label? Is it a trick? Jev (by TypeSafe) is recommended: fast and very cheap, so messages like "ok, thanks" skip your costlier model. Without it, your writing model decides, a little slower and dearer.

## What it costs

**Usage** on the same page shows what the AI costs this shop, by job and by model, and lets you set a monthly limit.

## Limits

Still in **Usage**: **Spent this month** against your limit, the pace you're on, and spend by day, by job and by model.

| Limit | Does |
| --- | --- |
| **Monthly AI limit** | None until you set one. You're told at 50%, 80% and 100%. |
| **When it's reached** | **Pause the extras** (routines, follow-ups, background jobs, photo reading) or **Only tell me** |
| **Customer chats at the limit** | **The AI keeps answering**, or **Hand chats to the team** |
| **Per chat** | $1 a day by default, then the chat goes to a person. Clear it for no cap. |
| **Per task** | $0.50 |

Each agent can also have its own monthly limit, on its page. See [What it costs](/start/what-it-costs/) for real numbers.
