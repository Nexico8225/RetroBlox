'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { FriendsView } from '@/components/retro/social/ProfileFriends'

export default function FriendsPage() {
  return (
    <Page>
      <Title t="Friends" />
      <FriendsView />
    </Page>
  )
}
