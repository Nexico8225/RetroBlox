'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { SubsNewView } from '@/components/retro/social/CommunitySubs'

export default function SubsNewPage() {
  return (
    <Page>
      <Title t="Create a Community" />
      <SubsNewView />
    </Page>
  )
}
