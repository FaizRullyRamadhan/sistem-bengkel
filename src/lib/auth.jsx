import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { supabase } from './supabase'

const AuthCtx = createContext(null)

export function AuthProvider({ children }) {
  const [session, setSession] = useState(undefined) // undefined = masih memuat
  const [profile, setProfile] = useState(null)
  const [branch, setBranch] = useState(null)
  const [profileReady, setProfileReady] = useState(false)

  const loadProfile = useCallback(async (userId) => {
    if (!userId) { setProfile(null); setBranch(null); setProfileReady(true); return }
    setProfileReady(false)
    const { data } = await supabase.from('profiles').select('*, branch:branches(*)').eq('id', userId).maybeSingle()
    setProfile(data || null)
    setBranch(data?.branch || null)
    setProfileReady(true)
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      loadProfile(data.session?.user?.id)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s)
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') {
        // jalankan di luar callback supaya tidak mengunci klien auth
        setTimeout(() => loadProfile(s?.user?.id), 0)
      }
    })
    return () => sub.subscription.unsubscribe()
  }, [loadProfile])

  const value = {
    session,
    user: session?.user || null,
    profile,
    role: profile?.is_active ? profile?.role : null,
    branch,
    loading: session === undefined || !profileReady,
    reload: () => loadProfile(session?.user?.id),
    signOut: () => supabase.auth.signOut(),
  }
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>
}

export function useAuth() {
  return useContext(AuthCtx)
}
