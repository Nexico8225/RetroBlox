'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { TradesView } from '@/components/retro/economy/TradesView'

export default function TradesPage() {
  return (
    <Page>
      <Title t="Trades" />
      <TradesView />
    </Page>
  )
}
