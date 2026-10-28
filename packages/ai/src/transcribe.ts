import { type Db, decryptSecret, getAiSettingsCached } from '@omni/db'
import { recordDirectCall } from './usage.ts'

const BASE = { openai: 'https://api.openai.com/v1', groq: 'https://api.groq.com/openai/v1' } as const
const DEFAULT_MODEL = { openai: 'gpt-4o-mini-transcribe', groq: 'whisper-large-v3-turbo' } as const
const ENV_KEY = { openai: 'OPENAI_API_KEY', groq: 'GROQ_API_KEY' } as const
/** Both providers cap uploads at 25 MB. */
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024

type VoiceSettings = {
  voiceProvider: 'openai' | 'groq' | null
  voiceModel: string | null
  voiceKeyEncrypted: string | null
}

/** The key: the one saved for voice, else the AI model's key when it is the same provider, else the env var. */
function keyFor(s: VoiceSettings & { provider: string | null; apiKeyEncrypted: string | null }) {
  const provider = s.voiceProvider
  if (!provider) return undefined
  if (s.voiceKeyEncrypted) return decryptSecret(s.voiceKeyEncrypted)
  if (s.provider === provider && s.apiKeyEncrypted) return decryptSecret(s.apiKeyEncrypted)
  return process.env[ENV_KEY[provider]]
}

type TranscriptionBody = {
  text?: string
  error?: { message?: string }
  /** OpenAI: tokens for the gpt-4o models, seconds of audio for whisper-1. */
  usage?: { type: 'tokens'; input_tokens?: number; output_tokens?: number } | { type: 'duration'; seconds?: number }
  /** verbose_json: the audio's length in seconds. */
  duration?: number
  segments?: { end?: number }[]
}

/** Speech to text through an OpenAI-compatible /audio/transcriptions endpoint; records what it cost. */
export async function transcribeWith(
  provider: 'openai' | 'groq',
  model: string,
  apiKey: string,
  audio: { bytes: Uint8Array; mimeType: string; name?: string },
) {
  const form = new FormData()
  const extension = audio.mimeType.split('/')[1]?.split(';')[0]?.replace('mpeg', 'mp3') ?? 'ogg'
  form.append(
    'file',
    new Blob([audio.bytes as Uint8Array<ArrayBuffer>], { type: audio.mimeType }),
    audio.name ?? `voice.${extension}`,
  )
  form.append('model', model)
  // Groq bills by audio length but only reports it in verbose_json; OpenAI's json reply carries its usage.
  form.append('response_format', provider === 'groq' ? 'verbose_json' : 'json')
  const res = await fetch(`${BASE[provider]}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(60_000),
  })
  const body = (await res.json().catch(() => ({}))) as TranscriptionBody
  if (!res.ok) throw new Error(body.error?.message ?? `transcription failed (${res.status})`)
  const usage = body.usage
  await recordDirectCall({
    source: 'search',
    agent: 'voice',
    provider,
    model,
    inputTokens: usage?.type === 'tokens' ? usage.input_tokens : undefined,
    outputTokens: usage?.type === 'tokens' ? usage.output_tokens : undefined,
    audioSeconds:
      usage?.type === 'duration' ? usage.seconds : (body.duration ?? body.segments?.at(-1)?.end ?? undefined),
  })
  return (body.text ?? '').trim()
}

/** Transcribes a voice note with the saved settings; undefined when voice notes are off or it fails. */
export async function transcribe(db: Db, audio: { bytes: Uint8Array; mimeType: string; name?: string }) {
  const settings = await getAiSettingsCached(db)
  const provider = settings.voiceProvider
  const key = keyFor(settings)
  if (!provider || !key || audio.bytes.byteLength > MAX_AUDIO_BYTES) return undefined
  try {
    return await transcribeWith(provider, settings.voiceModel ?? DEFAULT_MODEL[provider], key, audio)
  } catch (err) {
    console.warn('[voice] transcription failed:', err instanceof Error ? err.message : err)
    return undefined
  }
}
