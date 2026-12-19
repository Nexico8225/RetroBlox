'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { LabsView } from '@/components/retro/social/LabsView'

export default function LabsPage() {
  return (
    <Page>
      <Title t="RetroLabs" />
      <LabsView />
    </Page>
  )
}
