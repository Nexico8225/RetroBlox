'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { HomeView } from '@/components/retro/layout/HomeView'

export default function HomePage() {
  return (
    <Page>
      <Title t="RetroBlox" />
      <HomeView />
    </Page>
  )
}
