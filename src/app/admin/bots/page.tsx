'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { BotCleanupView } from '@/components/retro/admin/BotCleanupView'

export default function BotCleanupPage() {
  return (
    <Page>
      <Title t="Bot Cleanup — RetroBlox Admin" />
      <BotCleanupView />
    </Page>
  )
}
