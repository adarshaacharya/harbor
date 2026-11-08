import { type AiSettingsRow, type Db, decryptSecret, getAiSettingsCached, savedKeyOf } from '@omni/db'
import { VOICE_PROVIDERS, type VoiceProviderId } from '@omni/shared'
import { recordDirectCall } from './usage.ts'

/** OpenAI-compatible /audio/transcriptions (multipart upload). Vercel AI Gateway has its own endpoint, below. */
const BASE = {
  openai: 'https://api.openai.com/v1',
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
} as const
const defaultModel = (provider: VoiceProviderId) => VOICE_PROVIDERS.find((p) => p.id === provider)?.models[0] ?? ''
/** The providers cap uploads at 25 MB. */
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024

type VoiceSettings = {
  voiceProvider: VoiceProviderId | null
  voiceModel: string | null
  voiceKeyEncrypted: string | null
}

/** The key: the one saved for voice, else the AI model's key when it is the same provider, else the one kept for it. */
function keyFor(
  s: VoiceSettings & Pick<AiSettingsRow, 'savedKeys'> & { provider: string | null; apiKeyEncrypted: string | null },
) {
  const provider = s.voiceProvider
  if (!provider) return undefined
  if (s.voiceKeyEncrypted) return decryptSecret(s.voiceKeyEncrypted)
  if (s.provider === provider && s.apiKeyEncrypted) return decryptSecret(s.apiKeyEncrypted)
  const kept = savedKeyOf(s, provider)
  return kept ? decryptSecret(kept) : undefined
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

/** Speech to text with the provider's API; records what it cost. */
export async function transcribeWith(
  provider: VoiceProviderId,
  model: string,
  apiKey: string,
  audio: { bytes: Uint8Array; mimeType: string; name?: string },
) {
  if (provider === 'vercel') return transcribeOnVercel(model, apiKey, audio)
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
    return await transcribeWith(provider, settings.voiceModel ?? defaultModel(provider), key, audio)
  } catch (err) {
    console.warn('[voice] transcription failed:', err instanceof Error ? err.message : err)
    return undefined
  }
}

/** Vercel AI Gateway's transcription endpoint: base64 audio in JSON, the model in a header. */
async function transcribeOnVercel(model: string, apiKey: string, audio: { bytes: Uint8Array; mimeType: string }) {
  const res = await fetch('https://ai-gateway.vercel.sh/v4/ai/transcription-model', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'ai-gateway-protocol-version': '0.0.1',
      'ai-transcription-model-specification-version': '4',
      'ai-model-id': model,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      audio: Buffer.from(audio.bytes).toString('base64'),
      mediaType: audio.mimeType.split(';')[0],
    }),
    signal: AbortSignal.timeout(60_000),
  })
  const body = (await res.json().catch(() => ({}))) as {
    text?: string
    durationInSeconds?: number
    error?: { message?: string } | string
    message?: string
  }
  if (!res.ok) {
    const message = typeof body.error === 'string' ? body.error : (body.error?.message ?? body.message)
    throw new Error(message ?? `transcription failed (${res.status})`)
  }
  await recordDirectCall({
    source: 'search',
    agent: 'voice',
    provider: 'vercel',
    model,
    audioSeconds: body.durationInSeconds,
  })
  return (body.text ?? '').trim()
}

/** One second of silence as a 16 kHz WAV: enough to check a voice key and model without a real recording. */
export function silentWav() {
  const rate = 16_000
  const data = rate * 2
  const buf = Buffer.alloc(44 + data)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + data, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(rate, 24)
  buf.writeUInt32LE(rate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(data, 40)
  return { bytes: new Uint8Array(buf), mimeType: 'audio/wav', name: 'check.wav' }
}
