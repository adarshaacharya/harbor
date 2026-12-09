# Mastra storage and shop isolation

Checked 2026-11-08 against `@mastra/core` 1.82.0 and `@mastra/pg` 1.35.0.

## The short version

Our own tables keep shops apart **in the database**: every shop table has a `shop_id` with row-level security, and code inside `inShop()` runs as the `harbor_tenant` role, so Postgres refuses another shop's rows even if the code has a bug (`packages/db/src/tenant.ts`, `harbor_scope_to_shop`).

Mastra's tables (schema `mastra`, created and migrated by Mastra itself) have **no database walls**. Mastra keeps tenants apart **in code**: records carry an owner ID and its queries filter by it. Its own Postgres storage opens its own connection pool as the table owner, so our walls don't apply to it.

## What lives in Mastra's tables today

Measured in the dev database:

| Table                                                                                        | What                                     | Holds shop data        |
| -------------------------------------------------------------------------------------------- | ---------------------------------------- | ---------------------- |
| `mastra_ai_spans`                                                                            | AI traces (every step, input and output) | Yes, customer messages |
| `mastra_threads`, `mastra_messages`, `mastra_observational_memory`, `mastra_resources`       | Chat and agent memory                    | Yes                    |
| `mastra_workflow_snapshot`, `mastra_schedules`, …                                            | Workflow runs, routine schedules         | Some                   |
| `mastra_scorers`                                                                             | Score records                            | Some                   |
| `mastra_datasets`, `mastra_dataset_items`, `mastra_experiments`, `mastra_experiment_results` | The triage eval's test cases and runs    | No (made-up dev cases) |

So customer data in Mastra's tables is kept apart only by our code passing the right owner (`resourceId`, `organizationId`).

## What Mastra documents

- **Memory** is scoped by an owner ID (`resourceId`), and Mastra filters memory and thread operations by it. The docs suggest composite IDs such as `${workspaceId}:${projectId}:${userId}`. See [Authentication & identity](https://mastra.ai/docs/guides/authentication-identity).
- **Datasets and experiments** have `organizationId` and `projectId` columns. `list()` describes `filters.organizationId` as a "tenancy filter". See [`.list()`](https://mastra.ai/reference/datasets/list) and [DatasetsManager](https://mastra.ai/reference/datasets/datasets-manager).
- **Saved resources** (stored agents, skills, prompt blocks…) can be scoped with `server.storedResources.scope`, which saves the owner in record metadata and filters every read and write. Fine-grained authorization "doesn't automatically filter stored records that live in shared storage". See [Fine-Grained Authorization](https://mastra.ai/docs/auth/fga).
- **Fine-grained authorization (FGA)** needs a Mastra Enterprise Edition license in production ([license](https://mastra.ai/docs/license)). It only guards Mastra's own built-in HTTP routes and Studio, which we don't expose; our app uses its own server and auth (Hono, Better Auth). We don't import Mastra `ee/` code. **Keeping shops apart needs nothing paid**: our row-level security is plain Postgres, and Mastra's owner fields (`resourceId`, `organizationId`) are free.
- **Row-level security on Mastra's tables** is not documented. A search of the docs and GitHub found no guidance or issue about it.

## Could we put our walls on Mastra's tables?

Technically yes. `PostgresStore` accepts a `pool`, so it could be given our shop-scoped pool (`scopePoolToShops`), and the dataset tables already have `organizationId` to write a policy against.

But it's unsupported: every Mastra query made inside a shop would then run as `harbor_tenant`, which needs grants on all of Mastra's tables, and a future Mastra release could add a table or query that breaks under the limited role. Mastra doesn't plan for this.

## Decisions so far

- **New shop data** (for example the planned test chats) goes in **our own tables** with `shop_id` and row-level security, not in Mastra's tables.
- **Mastra's tables** stay as they are for now. Code that touches them must always pass the shop as the owner (`resourceId` / `organizationId`).
- **Open question:** whether to move customer memory and traces somewhere walled, or put walls on them. That is a separate security task; recheck Mastra's docs first, since this may change.

## Long-run plan

We keep Mastra's tables: memory, traces, workflows, schedules and evals are built on them, and rebuilding that would cost months and Mastra's future improvements. Risk today is low: memory is keyed by unique contact and conversation IDs that our code only reads from walled tables.

When many shops share one install (a hosted service):

1. **Shop in every Mastra owner ID** (Mastra's documented pattern, e.g. `${shopId}:${contactId}` as the memory `resourceId`, `organizationId` on datasets), plus a test that one shop's code can't reach another's records. Small; keeps every Mastra feature. Needs a one-time move of existing memory to the new IDs.
2. **A dedicated database or schema per shop** for customers who need the strongest separation: each gets its own `PostgresStore`. Most work to run; offer it as an option, not the default.
3. **Not planned:** row-level security on Mastra's tables (unsupported by Mastra, likely to break on upgrades).

General background on why row-level security is the standard for pooled multi-tenant Postgres: [AWS prescriptive guidance](https://docs.aws.amazon.com/prescriptive-guidance/latest/saas-multitenant-managed-postgresql/rls.html).
