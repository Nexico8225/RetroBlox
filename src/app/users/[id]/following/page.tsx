import { Page } from '@/components/retro/layout/Shell'
import { FollowListView } from '@/components/retro/social/ProfileFriends'

export default async function FollowingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Page>
      <FollowListView id={id} type="following" />
    </Page>
  )
}
