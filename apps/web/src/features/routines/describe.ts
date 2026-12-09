import { FOLLOW_UP_CONDITIONS, FOLLOW_UP_STOPS, type RoutineFollowUp, type RoutineTrigger } from '@harbor/shared'

const hours = (h: number) =>
  h >= 24 && h % 24 === 0 ? `${h / 24} ${h === 24 ? 'day' : 'days'}` : `${h} ${h === 1 ? 'hour' : 'hours'}`

/** A follow-up's plan in plain words, one line per part. */
export function describeFollowUp(f: RoutineFollowUp, trigger: RoutineTrigger) {
  const restock = trigger.type === 'event' && trigger.event === 'restock.requested'
  const first = restock
    ? 'when it is back'
    : f.firstAfterHours === 0
      ? 'right away'
      : `after ${hours(f.firstAfterHours)}`
  const lines = [
    f.maxMessages === 1
      ? `One message ${first}`
      : `First message ${first}, then every ${hours(f.gapHours)}, at most ${f.maxMessages}`,
  ]
  if (f.onlyIf.length)
    lines.push(`Only if ${f.onlyIf.map((c) => FOLLOW_UP_CONDITIONS[c].label.toLowerCase()).join(' and ')}`)
  if (f.stopWhen.length)
    lines.push(`Stops when ${f.stopWhen.map((s) => FOLLOW_UP_STOPS[s].label.toLowerCase()).join(' or ')}`)
  lines.push(`Gives up after ${f.giveUpAfterDays} ${f.giveUpAfterDays === 1 ? 'day' : 'days'}`)
  if (f.cooldownDays) lines.push(`Not again for the same customer for ${f.cooldownDays} days`)
  return lines
}
