import { Page } from '@/components/retro/layout/Shell'
import { VideoWatchView } from '@/components/retro/media/VideosView'

export default async function WatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Page>
      <VideoWatchView id={id} />
    </Page>
  )
}
