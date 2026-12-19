'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { MusicView } from '@/components/retro/media/MusicView'

export default function MusicPage() {
  return (
    <Page>
      <Title t="Music" />
      <MusicView />
    </Page>
  )
}
