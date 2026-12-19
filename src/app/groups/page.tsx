'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { GroupsView } from '@/components/retro/social/GroupsView'

export default function GroupsPage() {
  return (
    <Page>
      <Title t="Groups" />
      <GroupsView />
    </Page>
  )
}
