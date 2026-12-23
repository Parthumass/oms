import { useState } from 'react'
import Crud from '../components/Crud'
import { Field, LinkPicker } from '../components/ui'
import { CreateLogin, ResetPassword, ROLES } from '../components/Logins'
import { useAuth } from '../lib/auth'
import { friendly, loginName } from '../lib/util'
import { supabase } from '../lib/supabase'
import { useOptions } from './common'

export default function Users() {
  const a = useAuth()
  const o = useOptions()
  const [tick, setTick] = useState(0)
  const [creating, setCreating] = useState(false)
  const [reset, setReset] = useState<any | null>(null)
  const [more, setMore] = useState<any | null>(null)
  const centreName = (id: string) => o.allCentres.find(c => c.value === id)?.label ?? ''
  const fields: Field[] = [
    { key: 'code', label: 'ID', help: 'For example PEF01BD. Each ID can be used once.' },
    { key: 'email', label: 'Login name', form: false, list: r => loginName(r.email) },
    { key: 'full_name', label: 'Name' },
    { key: 'title', label: 'Title', help: 'Shown instead of the role name, for example COO. It does not change what the person can do.' },
    { key: 'role', label: 'Role', type: 'select', options: ROLES },
    { key: 'centre_id', label: 'Main centre (centre lead)', type: 'select', options: o.allCentres, help: 'A centre lead who leads more than one centre: set the main one here, then use Centres in the list to add the others.' },
    { key: '_more', label: 'Other centres', form: false, list: r => (r.profile_centres ?? []).map((x: any) => centreName(x.centre_id)).filter(Boolean).join(', ') },
    { key: 'volunteer_id', label: 'Volunteer record', type: 'select', options: o.allVolunteers,
      help: 'Needed for the Volunteer role. Also set it for an admin, board member or centre lead who teaches, so one login does both.' },
    { key: 'partner_id', label: 'Partner (partner)', type: 'select', options: o.partners },
    { key: 'active', label: 'Active', type: 'bool' },
  ]
  const [err, setErr] = useState('')
  const remove = async (r: any) => {
    setErr('')
    if (!window.confirm(`Delete the login for ${r.full_name || loginName(r.email)}? They will no longer be able to sign in. This cannot be undone.`)) return
    const { error } = await supabase.rpc('delete_login', { p_user: r.id })
    if (error) setErr(friendly(error)); else setTick(t => t + 1)
  }
  const canReset = (r: any) => r.role && (a.isAdmin || r.role !== 'admin') && r.id !== a.profile?.id
  return (
    <>
      <h1>Logins</h1>
      <Crud key={tick} title="Logins" table="profiles" select="*, profile_centres(centre_id)" clean={({ profile_centres, ...v }: any) => v} order={{ col: 'email' }} canEdit={a.isAdmin} fields={fields}
        hint={'Nobody can sign themselves up. Create a login here and hand the login name and first password to the person. '
          + (a.isAdmin ? 'Switch Active off to block someone, or Delete a login made by mistake.' : 'Board members can create every kind of login except Admin.')}
        toolbar={<button className="primary" onClick={() => setCreating(true)}>Create login</button>}
        actions={r => (<>
          {a.isAdmin && r.role === 'centre_lead' && <button className="link" onClick={() => setMore(r)}>Centres</button>}
          {canReset(r) && <button className="link" onClick={() => setReset(r)}>Reset password</button>}
          {a.isAdmin && r.id !== a.profile?.id && <button className="link danger-link" onClick={() => remove(r)}>Delete</button>}
        </>)} />
      {err && <p className="error">{err}</p>}
      {creating && <CreateLogin centres={o.allCentres} volunteers={o.volunteers} partners={o.partners} onClose={() => setCreating(false)} onDone={() => setTick(t => t + 1)} />}
      {more && (
        <LinkPicker title={`Other centres led by ${more.full_name || loginName(more.email)}`} table="profile_centres" parentKey="profile_id" parentId={more.id} childKey="centre_id"
          canEdit note={`Main centre: ${centreName(more.centre_id) || 'none'}. Tick any other centres this person also leads. They then see and manage those centres exactly like their main one. Changes save straight away.`}
          options={o.allCentres.filter(c => c.value !== more.centre_id)}
          onClose={() => { setMore(null); setTick(t => t + 1) }} />
      )}
      {reset && <ResetPassword profile={reset} onClose={() => setReset(null)} />}
    </>
  )
}
