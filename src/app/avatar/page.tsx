'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { AvatarView } from '@/components/retro/avatar/AvatarView'

export default function AvatarPage() {
  return (
    <Page>
      <Title t="Avatar" />
      <AvatarView />
    </Page>
  )
}
