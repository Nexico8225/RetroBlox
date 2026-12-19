'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { RbxAdminView } from '@/components/retro/admin/RbxAdminView'

export default function AdminPage() {
  return (
    <Page>
      <Title t="Tix Admin" />
      <RbxAdminView />
    </Page>
  )
}
