import { Page, Title } from '@/components/retro/layout/Shell'
import { FavoritesView } from '@/components/retro/games/MyGamesView'

export default function FavoritesPage() {
  return (
    <Page>
      <Title t="Favorites" />
      <FavoritesView />
    </Page>
  )
}
