import { Page, BootScreen } from '@/components/retro/layout/Shell'
import { Suspense } from 'react'
import { TradeComposer } from '@/components/retro/economy/TradeComposer'

export default function NewTradePage() {
  return (
    <Page>
      <Suspense fallback={<BootScreen />}>
        <TradeComposer />
      </Suspense>
    </Page>
  )
}
