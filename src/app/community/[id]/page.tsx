import { Page } from '@/components/retro/layout/Shell'
import { CommunityDetailView } from '@/components/retro/social/CommunityView'

export default async function CommunityPostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Page>
      <CommunityDetailView id={id} />
    </Page>
  )
}
