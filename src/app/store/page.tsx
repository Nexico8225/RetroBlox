'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { RbxStoreView } from '@/components/retro/economy/RbxStoreView'

export default function StorePage() {
  return (
    <Page>
      <Title t="Tix Store" />
      <RbxStoreView />
    </Page>
  )
}
