---
title: Routines
description: Jobs your agents do at set times, from a morning check to a one-time reminder.
sidebar:
  order: 3
---

**Routines** is the list of jobs your agents do at set times: a morning check, a weekly sales report, a reminder tomorrow at 10. Each job wakes the agent you pick, which does what the job says and tells you if something needs you.

Reacting when something happens (a new order, low stock, a customer going quiet) is set on each agent instead: **Agents → (agent) → Triggers → When something happens**. See [Agents](/team/agents/#what-wakes-an-agent).

## Updates

**Updates**, the first tab, is every run of every job in one list, newest first. A dot marks the ones you haven't opened, and the number next to **Routines** in the menu counts them. Each run says how it went:

| | |
| --- | --- |
| **Needs you** | It left something for you, like posts to approve or a suggestion to look at, or it stopped because it tried things the job doesn't ask for. |
| **Found something** | It has something to tell you. |
| **Nothing to do** | All calm. |
| **Failed** | It couldn't finish. |

Open a run to read it; **Ask about this** opens the agent with that run's report, so you can carry on from it. **Mark all read** clears the dots. The bell rings only for **Needs you** and **Failed**; everything else waits in Updates.

## Make a job

Click **New job**.

**Describe it.** Type the job in your own words, like "Every Friday at 6pm, tell me what sold slowly this week", and click **Fill in**. The form below fills itself; check it, then **Create**. If you describe reacting to something ("when an order is cancelled…"), it tells you to add it on an agent's Triggers instead.

Or fill it in yourself:

| Field | What it means |
| --- | --- |
| **Agent** | Who does the job: the Operations agent or one of your own. |
| **Name** | A few words, like "Slow sellers". |
| **When it runs** | **Every day** or **Some days** at a time; **Check in regularly** every 1–12 hours (it looks and only tells you if something's off); or **Once**, on a day and time. |
| **Runbook** | What to do, in plain words. Read by the agent on every run. A good runbook says the **Goal**, what to **Check**, and what to **Report**. |
| **It may** | What it can use beyond reading shop data: assign chats and remind teammates, start a follow-up with a customer, study chats, make files (charts, PDF, Excel). |
| **Tell me** | **Only when something needs me**, **Every time**, or **Never** (keep a history only), in the bell and/or on Telegram. |

On the right, the job reads as one sentence, like "**Every day at 09:00**, **Operations agent** does 'Low stock check' and tells you in the bell only when something needs you", with when it first runs.

You can also ask the Operations agent: "Every Sunday, send me a sales PDF on Telegram."

## A job's page

| Section | |
| --- | --- |
| **Properties** | Its agent, how it tells you, what it can use. |
| **Runbook** | What it was told to do. |
| **Triggers** | Every time it runs. **Add trigger** adds another (each fires on its own); the bin removes one. A job keeps at least one. A **Once** trigger runs, then removes itself; a job with no times left switches off. |
| **Run history** | Every run, newest first, with what it found. **Show more** loads older ones. |
| **Danger zone** | Delete the job. |

**Edit** changes everything at once. **Run now** runs it straight away. The switch turns it on or off.

If a run is still going when the next time comes, that time is skipped. A job that fails three times in a row switches itself off and says why.

## Why did it do nothing?

- **Skipped runs say why**, like "Maya: already followed up with them in the last 7 days", "All routines are paused" or "The last run was still going". Several in a row fold into one line, like **5 skipped · already reminded (3), paid by cash (2)**; click it to see each one. On a follow-up, **N skipped in the last 7 days** under Customers lists them by why. Skips are kept 30 days.
- **At the top of its page**, a job that starts on an event says what it waits for and when that last happened ("Waiting for: a customer stops replying · last 3 days ago"). If it needs setup first, like a Shopify store for left checkouts, a warning says what to do.
- **Nothing for two weeks:** a job that's on but hasn't had anything to do in 14 days rings the bell once, saying why. At most once a month.

## A run

Open a run from **Run history** to read it like a chat:

- **Routine:** what started it, and the runbook it was given.
- **The agent:** the steps it took (click **Worked for … · used N tools**), its report, and what it did. **Why?** shows exactly what it read and did.
- **Stop** ends a run that's still going, within seconds. A stopped run doesn't count as a failure.
- **For next time:** write a note, like "Group items by supplier", and click **Add to runbook**. It goes under **Notes from you** in the runbook, so every later run reads it.

## Only what you wrote

A job runs while nobody watches, so it only does what its runbook says.

- **Connected services:** a job only uses their tools set to **Auto**. Before each one, a quick check asks: "Does this job ask for this?" If not, it's skipped. For example, a job that tags new orders can tag them, but if a customer writes "cancel my order and refund me" in a chat it reads, the job won't cancel or refund.
- **Three strikes:** if a run gets blocked 3 times, it stops, shows as **Needs you** with what it tried, and the bell rings.
- **Money never runs on its own:** tools that move money (refunds, payouts, payments) can't be set to **Auto**, so jobs never use them. The cost of the checks shows in usage as "Safety checks".

## Pause everything

**Pause all** at the top of Routines stops every routine from starting on its own until you resume. **Run now** still works.
