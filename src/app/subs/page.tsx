'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { SubsBrowseView } from '@/components/retro/social/CommunitySubs'

export default function SubsPage() {
  return (
    <Page>
      <Title t="Communities" />
      <SubsBrowseView />
    </Page>
  )
}
