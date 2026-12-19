'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { SettingsView } from '@/components/retro/layout/SettingsView'

export default function SettingsPage() {
  return (
    <Page>
      <Title t="Settings" />
      <SettingsView />
    </Page>
  )
}
