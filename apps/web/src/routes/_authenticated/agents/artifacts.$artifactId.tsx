import { createFileRoute } from '@tanstack/react-router'
import { ArtifactPage } from '@/features/agents/artifacts/page'

// An artifact on its own page: its steps, its JSON, when it opens, Try it and Approve.
export const Route = createFileRoute('/_authenticated/agents/artifacts/$artifactId')({
  component: function Artifact() {
    const { artifactId } = Route.useParams()
    return <ArtifactPage artifactId={artifactId} />
  },
})
