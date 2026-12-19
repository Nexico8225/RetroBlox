'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { WebsView } from '@/components/retro/games/WebsView'

export default function WebsPage() {
  return (
    <Page>
      <Title t="Webs" />
      <WebsView />
    </Page>
  )
}
