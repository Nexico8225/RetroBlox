import { Page } from '@/components/retro/layout/Shell'
import { GameDetailView } from '@/components/retro/games/GameDetailView'

export default async function GamePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Page>
      <GameDetailView id={id} />
    </Page>
  )
}
