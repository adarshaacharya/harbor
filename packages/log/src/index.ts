import { env } from '@harbor/env'
import { PinoLogger } from '@mastra/loggers'

/**
 * The app's one logger (Mastra's Pino logger): readable lines in development, one JSON line per entry in production
 * for any log tool. The AI's Mastra instance uses it too, so a line written during an AI run carries that run's
 * trace id, and from warn up it is also saved to Studio's Logs.
 */
export const logger = new PinoLogger({
  name: 'harbor',
  level: env.LOG_LEVEL,
  prettyPrint: env.NODE_ENV !== 'production',
})

/** An error as a proper field (message and stack); a plain object as its fields; anything else as `detail`. */
const fields = (detail: unknown) => {
  if (detail === undefined) return []
  if (detail instanceof Error) return [{ error: detail }]
  if (detail && typeof detail === 'object' && !Array.isArray(detail)) return [detail as Record<string, unknown>]
  return [{ detail }]
}

/**
 * `log.warn('[photos] not read:', err)`, or with fields to search by in production:
 * `log.error('[catalog-sync] failed', { sourceId, error: err })`.
 */
export const log = {
  debug: (message: string, detail?: unknown) => logger.debug(message, ...fields(detail)),
  info: (message: string, detail?: unknown) => logger.info(message, ...fields(detail)),
  warn: (message: string, detail?: unknown) => logger.warn(message, ...fields(detail)),
  error: (message: string, detail?: unknown) => logger.error(message, ...fields(detail)),
}
