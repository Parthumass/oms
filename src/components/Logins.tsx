import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth, Role } from '../lib/auth'
import { START_PASSWORD, friendly, genPassword, loginName } from '../lib/util'
import { Modal, Opt } from './ui'

export const ROLES: { value: Role; label: string }[] = [
  { value: 'admin', label: 'Admin' }, { value: 'board', label: 'Board' }, { value: 'centre_lead', label: 'Centre Lead' },
  { value: 'volunteer', label: 'Volunteer' }, { value: 'partner', label: 'Partner' },
]

function Handover({ login, password, code, onClose, isReset, mail }: { login: string; password: string; code?: string; onClose: () => void; isReset?: boolean; mail?: string }) {
  const [copied, setCopied] = useState(false)
  const text = `Pratyagra portal: ${window.location.origin}${import.meta.env.BASE_URL}\n${code ? `ID: ${code}\n` : ''}Login name: ${login}\nPassword: ${password}`
  return (
    <>
      <p className="ok">{isReset ? 'Password changed.' : 'Login created.'} Pass these details on now; the password is not shown again.</p>
      <pre className="creds">{text}</pre>
      {mail && <p className={mail.startsWith('These details') ? 'notice' : 'muted'}>{mail}</p>}
      <p className="muted">The first time they sign in, the portal asks them to set a password of their own before anything else opens.</p>
      <div className="actions">
        <button onClick={async () => { try { await navigator.clipboard.writeText(text); setCopied(true) } catch { setCopied(false) } }}>{copied ? 'Copied' : 'Copy details'}</button>
        <span className="grow" /><button className="primary" onClick={onClose}>Done</button>
      </div>
    </>
  )
}

/** What to tell the person who created the login about the email. */
const mailNote = (res: string | null | undefined, error?: any) =>
  error ? `The email was not sent: ${friendly(error)}`
    : !res ? ''
    : res.startsWith('queued:') ? `These details are also being emailed to ${res.slice(7)}. Portal emails go out in batches, so it can take up to an hour.`
    : res === 'off' ? 'Not emailed: portal emails are switched off (Admin, Setup, Email).'
    : 'Not emailed: there is no email address for this person, or they have switched portal emails off.'

function PasswordField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="field span">
      <label htmlFor="lg_pw">First password</label>
      <div className="row"><input id="lg_pw" className="grow" required minLength={8} autoComplete="off" value={value} onChange={e => onChange(e.target.value)} />
        <button type="button" onClick={() => onChange(value === START_PASSWORD ? genPassword() : START_PASSWORD)}>{value === START_PASSWORD ? 'Random instead' : 'Use the usual one'}</button></div>
      <small>At least 8 characters. You hand this to the person. They must replace it with their own password the first time they sign in.</small>
    </div>
  )
}

/** Create a login. `preset` fixes the role and volunteer when opened from a volunteer's row. */
export function CreateLogin(p: {
  preset?: { role: Role; volunteer_id?: string; full_name?: string; login?: string }
  centres: Opt[]; volunteers: Opt[]; partners: Opt[]; onClose: () => void; onDone: () => void
}) {
  const a = useAuth()
  const roles = ROLES.filter(r => (a.isAdmin ? true : a.profile?.role === 'board' ? r.value !== 'admin' : r.value === 'volunteer'))
  const [v, setV] = useState<any>({
    role: p.preset?.role ?? (a.isLead ? 'volunteer' : ''), volunteer_id: p.preset?.volunteer_id ?? '', full_name: p.preset?.full_name ?? '',
    login: p.preset?.login ?? '', password: START_PASSWORD, centre_id: '', partner_id: '',
  })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ code: string; login: string; mail?: string } | null>(null)
  const set = (k: string, x: any) => setV((s: any) => ({ ...s, [k]: x }))
  // where to email the details: the volunteer's own address when there is one, and it can be typed or changed
  const [email, setEmail] = useState('')
  useEffect(() => {
    if (!v.volunteer_id) return
    let off = false
    supabase.from('volunteers').select('email').eq('id', v.volunteer_id).maybeSingle().then(({ data }) => { if (!off && data?.email) setEmail(e => e || data.email) })
    return () => { off = true }
  }, [v.volunteer_id])
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true)
    const { data, error } = await supabase.rpc('create_login', {
      p_login: v.login, p_password: v.password, p_full_name: v.full_name, p_role: v.role,
      p_centre: v.role === 'centre_lead' ? v.centre_id || null : null,
      p_volunteer: v.volunteer_id || null,
      p_partner: v.role === 'partner' ? v.partner_id || null : null,
    })
    setBusy(false)
    if (error) return setErr(/login name is already taken/i.test(error.message ?? '') ? 'That login name is already taken. Add a number to it, for example ' + (v.login.includes('@') ? v.login.replace('@', '2@') : v.login + '2') + '.' : friendly(error))
    let mail = ''
    if (email.trim()) {
      const sent = await supabase.rpc('send_login_details', { p_user: (data as any).id, p_password: v.password, p_email: email.trim() })
      mail = mailNote(sent.data as any, sent.error)
    }
    setDone({ ...(data as any), mail })
  }
  const finish = () => { p.onDone(); p.onClose() }
  return (
    <Modal title="Create login" onClose={done ? finish : p.onClose}>
      {done ? <Handover login={done.login} code={done.code} password={v.password} mail={done.mail} onClose={finish} /> : (
        <form onSubmit={save}>
          <div className="form-grid">
            <div className="field"><label htmlFor="lg_name">Full name</label><input id="lg_name" required value={v.full_name} onChange={e => set('full_name', e.target.value)} /></div>
            <div className="field"><label htmlFor="lg_login">Login name (optional)</label><input id="lg_login" autoComplete="off" value={v.login} onChange={e => set('login', e.target.value)} />
              <small>{p.preset?.role === 'volunteer' ? 'Their name as one word, for example ashaverma@pratyagra.org. It is only a login name, not a mailbox. If it is taken, add a number: ashaverma2@pratyagra.org.' : 'Leave empty and they sign in with their ID, for example PEF01BD.'}</small></div>
            <div className="field"><label htmlFor="lg_role">Role</label>
              <select id="lg_role" required disabled={!!p.preset || roles.length === 1} value={v.role} onChange={e => set('role', e.target.value)}>
                <option value="">Select…</option>{roles.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}</select></div>
            {v.role === 'centre_lead' && <div className="field"><label htmlFor="lg_centre">Centre</label>
              <select id="lg_centre" required value={v.centre_id} onChange={e => set('centre_id', e.target.value)}><option value="">Select…</option>{p.centres.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>}
            {v.role === 'partner' && <div className="field"><label htmlFor="lg_partner">Partner</label>
              <select id="lg_partner" required value={v.partner_id} onChange={e => set('partner_id', e.target.value)}><option value="">Select…</option>{p.partners.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>}
            {v.role && v.role !== 'partner' && <div className="field"><label htmlFor="lg_vol">Volunteer record{v.role === 'volunteer' ? '' : ' (if they also teach)'}</label>
              <select id="lg_vol" required={v.role === 'volunteer'} disabled={!!p.preset?.volunteer_id} value={v.volunteer_id} onChange={e => set('volunteer_id', e.target.value)}>
                <option value="">{v.role === 'volunteer' ? 'Select…' : 'None'}</option>{p.volunteers.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>}
            <PasswordField value={v.password} onChange={x => set('password', x)} />
            <div className="field span"><label htmlFor="lg_mail">Email the login details to (optional)</label>
              <input id="lg_mail" type="email" autoComplete="off" placeholder="name@example.com" value={email} onChange={e => setEmail(e.target.value)} />
              <small>Their own email address. The login name and this first password are emailed to them, and the address is kept for their portal reminders. Leave empty to hand the details over yourself.</small></div>
          </div>
          {err && <p className="error">{err}</p>}
          <div className="actions"><span className="grow" /><button type="button" onClick={p.onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Creating…' : 'Create login'}</button></div>
        </form>
      )}
    </Modal>
  )
}

/** Set a new password for someone else (they forgot theirs). */
export function ResetPassword({ profile, onClose }: { profile: { id: string; email: string; full_name?: string | null }; onClose: () => void }) {
  const [pw, setPw] = useState(START_PASSWORD)
  const [err, setErr] = useState('')
  const [done, setDone] = useState(false)
  const [send, setSend] = useState(true)
  const [mail, setMail] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('')
    const { error } = await supabase.rpc('reset_login_password', { p_user: profile.id, p_password: pw })
    if (error) return setErr(friendly(error))
    if (send) { const sent = await supabase.rpc('send_login_details', { p_user: profile.id, p_password: pw, p_reset: true }); setMail(mailNote(sent.data as any, sent.error)) }
    setDone(true)
  }
  return (
    <Modal title={`Reset password: ${profile.full_name || loginName(profile.email)}`} onClose={onClose}>
      {done ? <Handover isReset login={loginName(profile.email)} password={pw} mail={mail} onClose={onClose} /> : (
        <form onSubmit={save}>
          <p className="muted">This replaces their current password straight away. They will be asked to set their own again when they next sign in.</p>
          <div className="form-grid"><PasswordField value={pw} onChange={setPw} /></div>
          <label className="check"><input type="checkbox" checked={send} onChange={e => setSend(e.target.checked)} /> Email the new password to them, if the portal has their email address</label>
          {err && <p className="error">{err}</p>}
          <div className="actions"><span className="grow" /><button type="button" onClick={onClose}>Cancel</button><button className="primary">Set new password</button></div>
        </form>
      )}
    </Modal>
  )
}

/** Shown instead of the portal while a login still has the password someone else gave it. */
export function FirstPassword({ name }: { name: string }) {
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('')
    if (a !== b) return setErr('The two passwords do not match.')
    setBusy(true)
    const { error } = await supabase.rpc('change_my_password', { p_password: a })
    if (error) { setBusy(false); return setErr(friendly(error)) }
    window.location.reload()
  }
  return (
    <form onSubmit={save} className="first-pw">
      <h1>Set your own password</h1>
      <p>You are signed in as <b>{name}</b> with a starting password that other people know. Choose a password of your own to open the portal.</p>
      <div className="field"><label htmlFor="fp_a">New password</label><input id="fp_a" type="password" required minLength={8} autoFocus autoComplete="new-password" value={a} onChange={e => setA(e.target.value)} />
        <small>At least 8 characters, and not the starting password.</small></div>
      <div className="field"><label htmlFor="fp_b">New password again</label><input id="fp_b" type="password" required minLength={8} autoComplete="new-password" value={b} onChange={e => setB(e.target.value)} /></div>
      {err && <p className="error">{err}</p>}
      <div className="actions"><button type="button" onClick={() => supabase.auth.signOut()}>Sign out</button><span className="grow" /><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save and open the portal'}</button></div>
    </form>
  )
}

/** Change your own password. */
export function ChangeMyPassword({ onClose }: { onClose: () => void }) {
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [err, setErr] = useState('')
  const [done, setDone] = useState(false)
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('')
    if (a !== b) return setErr('The two passwords do not match.')
    const { error } = await supabase.auth.updateUser({ password: a })
    if (error) setErr(error.message); else setDone(true)
  }
  return (
    <Modal title="Change password" onClose={onClose}>
      {done ? (<><p className="ok">Your password has been changed.</p><div className="actions"><span className="grow" /><button className="primary" onClick={onClose}>Done</button></div></>) : (
        <form onSubmit={save}>
          <div className="field"><label htmlFor="cp1">New password</label><input id="cp1" type="password" required minLength={8} autoComplete="new-password" value={a} onChange={e => setA(e.target.value)} /></div>
          <div className="field top-gap"><label htmlFor="cp2">Type it again</label><input id="cp2" type="password" required minLength={8} autoComplete="new-password" value={b} onChange={e => setB(e.target.value)} /></div>
          {err && <p className="error">{err}</p>}
          <div className="actions"><span className="grow" /><button type="button" onClick={onClose}>Cancel</button><button className="primary">Change password</button></div>
        </form>
      )}
    </Modal>
  )
}
