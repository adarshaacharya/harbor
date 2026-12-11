import { playbookBody, type RuleDraft, type RuleDraftBody } from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useQuery } from '@tanstack/react-query'
import { createStore, useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useCheckedSkillSave } from '@/features/settings/playbooks/checked-save'
import { BrokenTests } from '@/features/settings/playbooks/test-check'
import { draftRule, playbooksQuery } from '@/lib/api'

/**
 * "Keep this as a rule?" after a teammate corrects the AI (Decagon's and Intercom Fin's corrections that become
 * procedures; every change approved by the team, like Manifest's Auditor). The rule waiting for the owner here, until
 * they keep it or close it: closing changes nothing.
 */
export const ruleOffer = createStore({ offer: null as RuleDraft | null }, ({ setState }) => ({
  put: (offer: RuleDraft) => setState(() => ({ offer })),
  clear: () => setState(() => ({ offer: null })),
}))

/** A rule drafted from a correction, or null when it's a fact or the draft failed (the correction is saved anyway). */
export const ruleFrom = (body: RuleDraftBody) =>
  draftRule(body)
    .then((r) => r.draft)
    .catch(() => null)

/** After an edited draft is sent: offered in a toast that goes away by itself, so nothing pops up unasked. */
export async function offerRuleQuietly(body: RuleDraftBody) {
  const draft = await ruleFrom(body)
  if (!draft) return
  toast('Keep this as a rule?', {
    description: draft.rule,
    duration: 12_000,
    action: { label: 'Review', onClick: () => ruleOffer.actions.put(draft) },
  })
}

/** Mounted once: the rule offer, wherever the correction was made. */
export function KeepRuleDialog() {
  const offer = useSelector(ruleOffer, (s) => s.offer)
  const { clear } = ruleOffer.actions
  return (
    <Dialog open={offer !== null} onOpenChange={(open) => !open && clear()}>
      <DialogContent className="sm:max-w-lg">
        {offer && <KeepRuleForm key={offer.rule} offer={offer} onDone={clear} />}
      </DialogContent>
    </Dialog>
  )
}

const NEW = 'new'

const ruleForm = z
  .object({
    rule: playbookBody.shape.instructions,
    target: z.string().min(1),
    trigger: z.string(),
  })
  .refine((v) => v.target !== NEW || playbookBody.shape.trigger.safeParse(v.trigger).success, {
    path: ['trigger'],
    message: 'Say when it applies',
  })

function KeepRuleForm({ offer, onDone }: { offer: RuleDraft; onDone: () => void }) {
  const { data: all = [] } = useQuery(playbooksQuery)
  const skills = all.filter((p) => p.enabled && p.agents.includes('sales'))
  const [full, setFull] = useState(false)
  const start = offer.playbookId && skills.some((s) => s.id === offer.playbookId) ? offer.playbookId : NEW
  const form = useAppForm({
    defaultValues: { rule: offer.rule, target: start, trigger: offer.playbookId ? '' : offer.trigger },
    validators: { onChange: ruleForm },
    onSubmit: async ({ value }) => {
      const skill = skills.find((s) => s.id === value.target)
      const rule = value.rule.trim()
      const body = skill
        ? {
            name: skill.name,
            trigger: skill.trigger,
            instructions: `${skill.instructions.trimEnd()}\n\n${rule}`,
            enabled: skill.enabled,
            agents: skill.agents,
            checks: skill.checks,
          }
        : {
            name: offer.name,
            trigger: value.trigger.trim(),
            instructions: rule,
            enabled: true,
            agents: ['sales'],
            checks: [],
          }
      // Too long once added: said plainly, nothing saved.
      if (!playbookBody.safeParse(body).success) return setFull(true)
      setFull(false)
      await save.submit(body, { checked: true })
    },
  })
  const target = useStore(form.store, (s) => s.values.target)
  const chosen = skills.find((s) => s.id === target)
  const save = useCheckedSkillSave({
    id: chosen?.id,
    onSaved: (run) => {
      const where = chosen ? `Added to “${chosen.name}”.` : `Added as a new skill, “${offer.name}”.`
      toast.success(run ? `${where} ${run.passed} of ${run.total} tests pass.` : where)
      onDone()
    },
  })
  const tests = save.testsFor(chosen?.agents ?? ['sales'])
  const submitting = useStore(form.store, (s) => s.isSubmitting)

  if (save.broke)
    return <BrokenTests run={save.broke.run} saving={save.save.isPending} onSave={save.saveAnyway} onBack={save.back} />
  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-4 text-[13px]">
        <DialogHeader>
          <DialogTitle className="text-[15px]">Keep this as a rule?</DialogTitle>
        </DialogHeader>
        <form.AppField name="rule">{(f) => <f.TextareaField label="Rule" rows={2} maxLength={300} />}</form.AppField>
        <form.AppField name="target">
          {(f) => (
            <f.SelectField
              label="Add to"
              options={[...skills.map((s) => ({ value: s.id, label: s.name })), { value: NEW, label: 'New skill' }]}
            />
          )}
        </form.AppField>
        {target === NEW && (
          <form.AppField name="trigger">
            {(f) => <f.TextareaField label="When" rows={2} maxLength={500} />}
          </form.AppField>
        )}
        <form.FormError
          error={
            full
              ? new Error('That skill is full. Add it to another one or a new skill.')
              : (save.save.error ?? save.check.error)
          }
        />
        {tests.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {save.check.isPending
              ? `Checking with ${tests.length} ${tests.length === 1 ? 'test' : 'tests'}…`
              : `Checked with ${tests.length} ${tests.length === 1 ? 'test' : 'tests'} before saving.`}
          </p>
        )}
        <DialogFooter>
          <Button type="button" size="sm" variant="ghost" onClick={onDone} disabled={submitting}>
            Not now
          </Button>
          <form.SubmitButton size="sm">Keep rule</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
