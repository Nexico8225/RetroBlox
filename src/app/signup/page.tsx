'use client'

import { Suspense, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useRetro } from '@/lib/economy/store'
import { BootScreen, Title } from '@/components/retro/layout/Shell'
import { SignUpView } from '@/components/retro/layout/AuthPages'

export default function SignUpPage() {
  return (
    <Suspense fallback={<BootScreen />}>
      <SignUpInner />
    </Suspense>
  )
}

function SignUpInner() {
  const { booted, user } = useRetro()
  const router = useRouter()
  const params = useSearchParams()
  const addAccount = params.get('add') === '1'
  const next = params.get('next') || undefined

  useEffect(() => {
    document.title = addAccount ? 'Add Account - RetroBlox' : 'Sign Up - RetroBlox'
  }, [addAccount])

  useEffect(() => {
    if (booted && user && !addAccount) {
      router.replace(next && next.startsWith('/') ? next : '/')
    }
  }, [booted, user, addAccount, router, next])

  if (!booted) return <BootScreen />
  if (user && !addAccount) return null
  return (
    <>
      <Title t="Sign Up" />
      <SignUpView next={next} addAccount={addAccount} />
    </>
  )
}
