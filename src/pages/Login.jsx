import { useState } from 'react'
import { supabase, errMsg } from '../lib/supabase'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) setError(errMsg(error))
    setBusy(false)
  }

  return (
    <div className="center-page login-page">
      <form className="card narrow login-card" onSubmit={submit}>
        <img src="/icon.svg" alt="" width="52" height="52" />
        <h1>Masuk</h1>
        <p className="muted">Sistem Bengkel</p>
        {error && <div className="alert alert-error">{error}</div>}
        <label className="field">
          <span className="field-label">Email</span>
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          <span className="field-label">Password</span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Memproses…' : 'Masuk'}</button>
        <p className="muted small">Belum punya akun? Minta Pemilik membuatkan akun di menu Pengaturan.</p>
      </form>
    </div>
  )
}
