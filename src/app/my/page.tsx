'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { MyGamesView } from '@/components/retro/games/MyGamesView'

export default function MyGamesPage() {
  return (
    <Page>
      <Title t="My Games" />
      <MyGamesView />
    </Page>
  )
}
