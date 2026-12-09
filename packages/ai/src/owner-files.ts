import { publicUrl } from '@harbor/env'
import { readUpload, uploadName } from '@harbor/storage'
import { type MastraModelConfig, ModelRouterLanguageModel } from '@mastra/core/llm'
import type { ProcessLLMRequestArgs, Processor } from '@mastra/core/processors'

/**
 * Files the owner attaches (in the app chat or on Telegram) are saved in our file storage and sent to the assistant
 * as links to them. Mastra's FileUploadProcessor puts each in the teammate's sandbox and gives the model a note with
 * its path. Two small pieces make that work for our links:
 *
 * - Mastra downloads a link the model can't open itself, but refuses local and private addresses (where a
 *   self-hosted shop often runs). So the model is said to open our links (`opensOwnUploads`): Mastra leaves them in
 *   the prompt...
 * - ...and `OwnUploads` swaps each for the file's bytes, read straight from storage, before FileUploadProcessor
 *   runs. The model never gets the link itself.
 *
 * The chat keeps the link, so a reopened chat shows the file, and a sandbox that was recycled gets it again.
 */
const escaped = publicUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const UPLOAD_LINK = new RegExp(`^${escaped}/uploads/[A-Za-z0-9_-]+\\.[a-z0-9]+$`)

/** The link to send for an upload ("/uploads/ab12….xlsx"); throws for anything that isn't one of ours. */
export const ownUploadLink = (path: string) => `${publicUrl}/uploads/${uploadName(path)}`

export const isOwnUpload = (url: string) => UPLOAD_LINK.test(url)

/** The same model, saying it opens our own upload links (see above). */
export function opensOwnUploads(config: MastraModelConfig): MastraModelConfig {
  // Read as plain data: narrowing the model config's own type (every model id there is) is too much for TypeScript.
  const given: unknown = config
  if (typeof given !== 'object' || given === null) return config
  const model =
    given instanceof ModelRouterLanguageModel || !('providerId' in given)
      ? given
      : new ModelRouterLanguageModel(given as ConstructorParameters<typeof ModelRouterLanguageModel>[0])
  return new Proxy(model, {
    get(target, key) {
      if (key === 'supportedUrls') {
        return Promise.resolve(Reflect.get(target, key, target) as Record<string, RegExp[]> | undefined).then(
          (urls) => ({ ...urls, '*/*': [...(urls?.['*/*'] ?? []), UPLOAD_LINK] }),
        )
      }
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  }) as unknown as MastraModelConfig
}

/** Our own upload links in the prompt become the files themselves, for FileUploadProcessor to place in the sandbox. */
export class OwnUploads implements Processor<'own-uploads'> {
  readonly id = 'own-uploads'
  readonly name = 'Own uploads'

  async processLLMRequest({ prompt }: ProcessLLMRequestArgs) {
    const own = (data: unknown) => {
      const url = data instanceof URL ? data.href : typeof data === 'string' ? data : ''
      return isOwnUpload(url) ? url : null
    }
    if (!prompt.some((m) => m.role === 'user' && m.content.some((p) => p.type === 'file' && own(p.data)))) return
    return {
      prompt: await Promise.all(
        prompt.map(async (m) =>
          m.role !== 'user'
            ? m
            : {
                ...m,
                content: await Promise.all(
                  m.content.map(async (p) => {
                    const url = p.type === 'file' ? own(p.data) : null
                    if (!url || p.type !== 'file') return p
                    // A file gone from storage: the chat goes on without it, as Mastra does for one it can't download.
                    return readUpload(url).then(
                      ({ bytes }) => ({ ...p, data: bytes }),
                      () => ({ type: 'text' as const, text: `[Attachment unavailable: ${p.filename ?? 'file'}]` }),
                    )
                  }),
                ),
              },
        ),
      ),
    }
  }
}
