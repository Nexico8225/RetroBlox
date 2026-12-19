'use client'

import { Page, Title } from '@/components/retro/layout/Shell'
import { PeopleView } from '@/components/retro/social/PeopleView'

export default function PeoplePage() {
  return (
    <Page>
      <Title t="People" />
      <PeopleView />
    </Page>
  )
}
