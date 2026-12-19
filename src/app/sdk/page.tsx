'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { SdkView } from '@/components/retro/games/SdkView'

export default function SdkPage() {
  return (
    <Page>
      <Title t="RetroBlox SDK — Player v6" />
      <SdkView />
    </Page>
  )
}
