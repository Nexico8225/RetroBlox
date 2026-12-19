'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { CommunityNewView } from '@/components/retro/social/CommunityView'

export default function CommunityNewPage() {
  return (
    <Page>
      <Title t="New Community Post" />
      <CommunityNewView />
    </Page>
  )
}
