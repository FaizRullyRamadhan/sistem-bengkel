import { useAuth } from '../lib/auth'

export default function NoAccess({ noBranch }) {
  const { profile, user, signOut, reload } = useAuth()
  return (
    <div className="center-page">
      <div className="card narrow">
        <h1>Akun belum aktif</h1>
        {noBranch ? (
          <p>Akun <b>{profile?.email || user?.email}</b> belum terhubung ke cabang. Minta Pemilik mengatur cabang Anda di menu <b>Pengaturan &gt; Pengguna</b>.</p>
        ) : (
          <p>Akun <b>{profile?.email || user?.email}</b> sudah terdaftar, tetapi belum diberi peran atau sedang dinonaktifkan.
            Minta Pemilik mengatur peran Anda di menu <b>Pengaturan &gt; Pengguna</b>.</p>
        )}
        <div className="row gap">
          <button className="btn btn-primary" onClick={reload}>Cek lagi</button>
          <button className="btn" onClick={signOut}>Keluar</button>
        </div>
      </div>
    </div>
  )
}
