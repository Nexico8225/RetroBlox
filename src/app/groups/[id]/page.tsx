import { Page } from '@/components/retro/layout/Shell'
import { GroupDetailView } from '@/components/retro/social/GroupsView'

export default async function GroupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Page>
      <GroupDetailView id={id} />
    </Page>
  )
}
