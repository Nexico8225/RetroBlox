'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { LauncherView } from '@/components/retro/games/LauncherView'

export default function LauncherPage() {
  return (
    <Page>
      <Title t="RetroBlox Launcher" />
      <LauncherView />
    </Page>
  )
}
