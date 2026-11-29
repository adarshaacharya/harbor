import { createFileRoute } from '@tanstack/react-router'
import { SkillPage } from '@/features/agents/skill-page'

// A skill on its own page: its version, how it's doing, its words, tests and Try it.
export const Route = createFileRoute('/_authenticated/agents/skills/$skillId')({
  component: function Skill() {
    const { skillId } = Route.useParams()
    return <SkillPage skillId={skillId} />
  },
})
