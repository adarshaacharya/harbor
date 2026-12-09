import type { SetupProposal } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  choiceFrom,
  keptCount,
  type SetupChoice,
  SetupChoices,
  SetupQuestions,
  useApplySetup,
  useProposing,
} from '@/features/agents/setup'
import { onboardingQuery, passTailorStep } from '@/lib/api'
import { StepLayout, type StepProps } from '../step-layout'

/** The setup agent: three questions, then suggestions to keep or skip. Skipping counts as done. */
export function TailorStep({ onNext, onBack }: StepProps) {
  const queryClient = useQueryClient()
  const [proposal, setProposal] = useState<SetupProposal | null>(null)
  const [choice, setChoice] = useState<SetupChoice | null>(null)
  const apply = useApplySetup(onNext)
  const proposing = useProposing()
  const skip = useMutation({
    mutationFn: passTailorStep,
    onSuccess: (status) => {
      queryClient.setQueryData(onboardingQuery.queryKey, status)
      onNext()
    },
    onError: (err) => toast.error(err.message),
  })
  const skipButton = (
    <Button variant="link" className="h-auto self-start p-0 text-muted-foreground" onClick={() => skip.mutate()}>
      Skip for now
    </Button>
  )

  if (proposal && choice) {
    return (
      <StepLayout
        title="Here’s what I suggest"
        desc="Untick what you don’t want. You can change all of it later in Agents."
        onBack={() => setProposal(null)}
        next={{
          label: `Add ${keptCount(choice)}`,
          pending: apply.isPending,
          disabled: keptCount(choice) === 0,
          onClick: () => apply.mutate({ proposal, choice }),
        }}
      >
        <SetupChoices proposal={proposal} choice={choice} onChange={setChoice} />
        {skipButton}
      </StepLayout>
    )
  }
  return (
    <StepLayout
      title="Tailor your AI"
      desc="Three questions, then I’ll suggest instructions, skills and jobs for your shop."
      onBack={onBack}
      next={{ label: 'Suggest', form: 'tailor-step', pending: proposing }}
    >
      <SetupQuestions
        formId="tailor-step"
        onProposal={(p) => {
          setProposal(p)
          setChoice(choiceFrom(p))
        }}
      />
      {skipButton}
    </StepLayout>
  )
}
