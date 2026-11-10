import { fileURLToPath } from 'node:url'

/** Where `pnpm eval` keeps each run's full output (local, not in git). Runs themselves are kept by Mastra. */
export const EVAL_DIR = fileURLToPath(new URL('../../../data/evals/', import.meta.url))

/** Evals print their verdict after this, for `pnpm eval`; Studio keeps and compares the runs. */
export const EXPERIMENT_PREFIX = 'EXPERIMENT '
