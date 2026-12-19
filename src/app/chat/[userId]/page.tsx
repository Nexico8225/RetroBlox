import { Page } from '@/components/retro/layout/Shell'
import { ChatThreadView } from '@/components/retro/social/ChatView'

export default async function ChatThreadPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params
  return (
    <Page>
      <ChatThreadView userId={userId} />
    </Page>
  )
}
