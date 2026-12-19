'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { AnalyticsView } from '@/components/retro/admin/AnalyticsView'

export default function AnalyticsPage() {
  return (
    <Page>
      <Title t="Analytics" />
      <AnalyticsView />
    </Page>
  )
}
