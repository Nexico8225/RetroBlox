import { Page, Title } from '@/components/retro/layout/Shell'
import { ChatListView } from '@/components/retro/social/ChatView'

export default function ChatPage() {
  return (
    <Page>
      <Title t="Chat" />
      <ChatListView />
    </Page>
  )
}
