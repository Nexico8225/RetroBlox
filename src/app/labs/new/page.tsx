'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { LabNewView } from '@/components/retro/social/LabsView'

export default function LabNewPage() {
  return (
    <Page>
      <Title t="New RetroLabs Post" />
      <LabNewView />
    </Page>
  )
}
