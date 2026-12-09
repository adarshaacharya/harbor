import type { AiSettings } from '@harbor/shared'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { ModelList } from '@/features/settings/ai-model'
import { DecisionsCard, JobList, OneKeyConnect } from '@/features/settings/ai-model/one-key'
import { AiPreview } from '../preview'
import { StepLayout, type StepProps } from '../step-layout'

export function AiStep({ ai, done, onNext, onBack }: StepProps & { ai: AiSettings; done: boolean }) {
  const [editing, setEditing] = useState(!done)

  if (!editing) {
    return (
      <StepLayout
        title="Your AI is connected"
        desc="These run with your key. You pay your AI provider directly."
        onBack={onBack}
        next={{ onClick: onNext }}
        preview={<AiPreview connected />}
      >
        <JobList settings={ai} />
        <DecisionsCard settings={ai} />
        <Button variant="outline" className="self-start" onClick={() => setEditing(true)}>
          Use a different key
        </Button>
      </StepLayout>
    )
  }

  return (
    <StepLayout
      title="Connect your AI"
      desc="Paste one key and the AI can write replies, read photos and search your products."
      onBack={onBack}
      preview={<AiPreview connected={false} />}
      next={{ onClick: onNext, disabled: !done, hint: done ? undefined : 'Connect a key first' }}
    >
      <OneKeyConnect
        onConnected={() => setEditing(false)}
        extra={{
          id: 'other',
          label: 'My own keys',
          note: 'OpenAI, Gemini, DeepSeek, Anthropic, Groq, your own server and more.',
          content: <ModelList settings={ai} jobs={['writing', 'photos', 'search', 'voice']} />,
        }}
      />
    </StepLayout>
  )
}
