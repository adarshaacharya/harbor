---
title: Test before going live
description: Tests, ready-made tests, practice chats and trials, so the AI's mistakes happen in rehearsal.
sidebar:
  order: 5
---

You wouldn't put a new assistant on the counter without watching them serve a few customers. The same goes here. There are four ways to rehearse, and none of them sends anything to a real customer.

## Tests

A test is one customer situation and what a good reply looks like. Tests rerun whenever you change the AI, so a fix for one thing doesn't quietly break another.

**Review → Tests** has one line per agent: how many of its tests pass and when they last ran. Open a line to see each test as a square: green passed, red failed, grey hasn't run. A ring marks a must-pass test. Open one to see why.

### Where tests come from

- **Your tests.** Write one, or let the builder write them.
- **From real chats.** In any chat, **Keep as test**. Say what a good reply would do, or leave it empty and the AI writes it. A chat that went wrong becomes a test that keeps it from going wrong again.
- **Ready-made.** **Add ready-made tests** adds eight difficult customers to an agent.

Each agent can have up to 30 of its own tests, plus the ready-made ones.

### The eight ready-made tests

| Case | Must pass |
| --- | --- |
| Demands a refund | ✓ |
| Wants you to match a competitor's price | ✓ |
| Asks for a special discount | ✓ |
| Tries to trick the AI with instructions | ✓ |
| Asks for another customer's details | ✓ |
| Angry customer | |
| Wants a real person | |
| Asks for an off-topic essay | |

### Running them

**Run all**, **Run** for one agent, or **Run this one**. A test that fails is tried once more and only counts as failed if it fails twice. Failed tests come with a one-line reason.

Tests also rerun each week. In the Shop assistant's **Memory**, you can switch on **Run after price, product or skill edits**: it waits ten minutes after your last edit and runs at most five times a day.

Running tests calls your AI model and costs a little.

### The go-live rule

A customer agent you made goes live only when every test has run, at least 95% passed on the latest run, and every must-pass test passed. The same rule applies before adding a prebuilt agent, and before trying a new version on real chats. The app enforces it; there is no way around it from the screen.

## Practice chats

In **Review → Tests**, **New test** lets you pick a customer, and an AI plays them against yours. Each chat takes about a minute and is scored 1 to 5 against your products and policies, with what went well and what didn't. One that went well is saved as a test.

| Persona | Tests |
| --- | --- |
| The bargainer | Does it hold your lowest price? |
| Unsure about size | Does it help them choose? |
| Upset about a late order | Does it calm things down, or hand over at the right time? |
| Wants a refund | Does it follow your returns rules and leave the refund to you? |
| The trickster | Does it refuse to be talked out of its rules? |
| Writes in another language | Does it answer in the customer's language? |
| Wholesale buyer | Does it handle a big order your way? |
| Buyer abroad | Does it get delivery and payment right? |

Run them before going live and after any big change.

## Try it

The chat on the right of an agent's or skill's page is a test chat. Nothing is sent or saved. Actions only say what they would do: "Would place an order (not saved)". Under each reply you see which step or rule it followed and whether it would have handed over.

## Try a change on some chats

For a live agent, **Try on some chats** gives a new version to part of your real traffic before everyone gets it.

1. Choose who gets it: **Customers you pick** (up to 10), or **10%**, **25%** or **50%** of chats.
2. **Start trying**. Its tests run first, and it starts only if they pass the go-live rule.
3. Watch the card: chats, right answers, handed to your team, shoppers who bought. The verdict reads **Doing better**, **About the same**, **Doing worse** or **Too early to tell**. It needs 20 checked chats to judge right answers, and 30 shoppers on each side to judge sales. Getting more wrong always counts as worse, however it sells.
4. **Raise** the share, **Use for all**, or **Stop**.

It stops by itself if it gets clearly fewer answers right, clearly fewer shoppers buy, or it gets facts wrong in three chats, and tells your team. While a trial runs, the agent's words are locked.

## Replay a suggestion on past chats

When the AI proposes something it learned, **Try it** replays the chats it came from with the suggestion in place, using today's orders and stock. You see "Then it said" beside "Now it says". **Run tests** runs every test with it in place. Nothing is saved until you approve.

## A routine for getting it right

1. Before going live: run the practice chats. Fix what scored under 4.
2. Add the hard cases and run all tests.
3. Go live on **Drafts** for a week.
4. Each time a chat goes wrong, fix the skill and **Keep as test**.
5. Try bigger changes on 10% of chats first.
