import { Page } from '@/components/retro/layout/Shell'
import { WebGamePlayer } from '@/components/retro/games/WebGamePlayer'

export default async function PlayWebPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Page>
      <WebGamePlayer id={id} />
    </Page>
  )
}
