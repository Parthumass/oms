import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { fmtDate, friendly, today } from '../lib/util'
import { MODES } from '../pages/common'
import { Modal } from './ui'
import { useRooms } from '../pages/Training'

type Member = { member_id: string; volunteer_id: string | null; profile_id: string | null; full_name: string | null; code: string | null }
const keyOf = (m: Member) => (m.volunteer_id ? 'v:' + m.volunteer_id : 'p:' + m.profile_id)

/** The teams the signed-in person leads (empty for almost everyone). */
export function useLedTeams() {
  const [teams, setTeams] = useState<{ id: string; name: string }[]>([])
  useEffect(() => { supabase.rpc('my_led_teams').then(({ data }) => setTeams((data as any) ?? [])) }, [])
  return teams
}

/** For a team lead: the team's meetings. Add one, change or cancel it, choose who is invited and send the calendar invites. */
export function TeamMeetings() {
  const teams = useLedTeams()
  const rooms = useRooms()
  const [params, setParams] = useSearchParams()
  const [rows, setRows] = useState<any[]>([])
  const [members, setMembers] = useState<Record<string, Member[]>>({})
  const [invited, setInvited] = useState<Record<string, Set<string>>>({})
  const [edit, setEdit] = useState<any | null>(null)
  const [invite, setInvite] = useState<any | null>(null)
  const [err, setErr] = useState('')
  const ids = teams.map(t => t.id).join()

  const load = useCallback(async () => {
    if (!ids) return
    const list = ids.split(',')
    const [s, ...people] = await Promise.all([
      supabase.from('training_sessions').select('*').in('team_id', list).order('session_date', { ascending: false }).limit(300),
      ...list.map(id => supabase.rpc('team_people', { p_team: id })),
    ])
    const sessions = s.data ?? []
    setRows(sessions)
    setMembers(Object.fromEntries(list.map((id, i) => [id, ((people[i] as any).data ?? []).filter((m: Member) => m.volunteer_id || m.profile_id)])))
    const sid = sessions.map((r: any) => r.id)
    if (!sid.length) return setInvited({})
    const [iv, il] = await Promise.all([
      supabase.from('training_invites').select('session_id, volunteer_id').in('session_id', sid),
      supabase.from('training_invites_logins').select('session_id, profile_id').in('session_id', sid),
    ])
    const map: Record<string, Set<string>> = {}
    for (const r of iv.data ?? []) (map[r.session_id] ??= new Set()).add('v:' + r.volunteer_id)
    for (const r of il.data ?? []) (map[r.session_id] ??= new Set()).add('p:' + r.profile_id)
    setInvited(map)
  }, [ids])
  useEffect(() => { load() }, [load])
  // the calendar's "Team meeting" button lands here with ?team=1
  useEffect(() => {
    if (params.get('team') && teams.length) { setEdit({ team_id: teams[0].id }); setParams({}, { replace: true }) }
  }, [params, teams]) // eslint-disable-line react-hooks/exhaustive-deps

  if (teams.length === 0) return null
  const teamName = (id: string) => teams.find(t => t.id === id)?.name ?? ''
  const place = (r: any) => (r.room_id ? rooms.find(x => x.id === r.room_id)?.name ?? 'Room' : r.meeting_link ? 'Own link' : r.mode ?? '')
  const send = async (r: any) => { setErr(''); const { error } = await supabase.rpc('send_meeting_invites', { p_session: r.id }); if (error) setErr(friendly(error)); else load() }
  const cancel = async (r: any) => {
    if (!window.confirm(`Cancel "${r.title}" on ${fmtDate(r.session_date)}? It is removed from everyone's calendar.`)) return
    setErr(''); const { error } = await supabase.from('training_sessions').delete().eq('id', r.id); if (error) setErr(friendly(error)); else load()
  }
  const calPill = (r: any) => !r.cal_wanted ? <span className="muted">Not sent</span>
    : r.cal_error ? <span className="pill warn" title={r.cal_error}>Problem</span>
      : r.cal_dirty ? <span className="pill info">Waiting to send</span> : <span className="pill good">Invites sent</span>
  return (
    <section className="card">
      <div className="card-head wrap"><h2>{teams.length === 1 ? `${teams[0].name}: meetings` : 'My teams: meetings'} <span className="count">{rows.length}</span></h2>
        <button className="primary" onClick={() => setEdit({ team_id: teams[0].id })}>Add team meeting</button></div>
      <p className="muted hint">You lead {teams.map(t => t.name).join(', ')}. Meetings you add here appear on the calendar of the team members you invite. Google Calendar invites go out with the portal's next email run.</p>
      {err && <p className="error">{err}</p>}
      <div className="table-wrap"><table>
        <thead><tr><th>Date</th><th>Meeting</th><th>Time</th><th>Where</th><th>Invited</th><th>Calendar</th><th /></tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={7} className="muted">No team meetings yet.</td></tr>}
          {rows.map(r => (
            <tr key={r.id}>
              <td>{fmtDate(r.session_date)}</td>
              <td><b>{r.title}</b>{teams.length > 1 && <small className="block muted">{teamName(r.team_id)}</small>}</td>
              <td>{r.start_time ? r.start_time.slice(0, 5) + ' IST' : ''}</td>
              <td>{place(r)}</td>
              <td>{invited[r.id]?.size ?? 0} of {members[r.team_id]?.length ?? 0}</td>
              <td>{calPill(r)}</td>
              <td className="row-actions">
                <button className="link" onClick={() => setInvite(r)}>Invite</button>
                <button className="link" onClick={() => send(r)}>{r.cal_wanted ? 'Resend calendar invites' : 'Send calendar invites'}</button>
                <button className="link" onClick={() => setEdit(r)}>Edit</button>
                <button className="link danger-link" onClick={() => cancel(r)}>Cancel meeting</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {edit && <MeetingForm row={edit} teams={teams} rooms={rooms} members={members} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />}
      {invite && <InvitePicker session={invite} members={members[invite.team_id] ?? []} picked={invited[invite.id] ?? new Set()} onClose={() => { setInvite(null); load() }} />}
    </section>
  )
}

const invitesFor = (sessionId: string, list: Member[]) => ({
  vols: list.filter(m => m.volunteer_id).map(m => ({ session_id: sessionId, volunteer_id: m.volunteer_id })),
  logins: list.filter(m => !m.volunteer_id && m.profile_id).map(m => ({ session_id: sessionId, profile_id: m.profile_id })),
})

function MeetingForm({ row, teams, rooms, members, onClose, onSaved }: { row: any; teams: { id: string; name: string }[]; rooms: any[]; members: Record<string, Member[]>; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState<any>({ title: '', session_date: today(), start_time: '', duration_min: 60, mode: 'Online', room_id: '', meeting_link: '', description: '', ...row })
  const [all, setAll] = useState(true)
  const [cal, setCal] = useState(true)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k: string, x: any) => setV((s: any) => ({ ...s, [k]: x }))
  const team = members[v.team_id] ?? []
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true)
    const body = {
      team_id: v.team_id, title: v.title.trim(), session_date: v.session_date, start_time: v.start_time || null, duration_min: v.duration_min ? Number(v.duration_min) : null,
      mode: v.mode || null, room_id: v.room_id || null, meeting_link: v.room_id ? null : (v.meeting_link || '').trim() || null, description: (v.description || '').trim() || null,
      kind: 'Meeting', audience: 'Invited only', centre_id: null,
    }
    let id = v.id as string | undefined
    if (id) { const { error } = await supabase.from('training_sessions').update(body).eq('id', id); if (error) { setBusy(false); return setErr(friendly(error)) } }
    else {
      const { data, error } = await supabase.from('training_sessions').insert(body).select('id').single()
      if (error) { setBusy(false); return setErr(friendly(error)) }
      id = data.id
      if (all && team.length) {
        const { vols, logins } = invitesFor(id!, team)
        const res = await Promise.all([vols.length ? supabase.from('training_invites').insert(vols as any) : null, logins.length ? supabase.from('training_invites_logins').insert(logins as any) : null])
        const bad = res.find(r => r?.error)
        if (bad?.error) { setBusy(false); return setErr(`The meeting was added, but inviting the team failed: ${friendly(bad.error)}`) }
      }
      if (cal) { const { error: e2 } = await supabase.rpc('send_meeting_invites', { p_session: id }); if (e2) { setBusy(false); return setErr(`The meeting was added, but the calendar invites were not queued: ${friendly(e2)}`) } }
    }
    setBusy(false); onSaved()
  }
  return (
    <Modal title={v.id ? 'Edit team meeting' : 'Add team meeting'} onClose={onClose} wide>
      <form onSubmit={save}>
        <div className="form-grid">
          {teams.length > 1 && <div className="field"><label htmlFor="tm_team">Team</label><select id="tm_team" required disabled={!!v.id} value={v.team_id} onChange={e => set('team_id', e.target.value)}>{teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>}
          <div className="field"><label htmlFor="tm_title">Title</label><input id="tm_title" required autoFocus placeholder="Weekly content planning" value={v.title} onChange={e => set('title', e.target.value)} /></div>
          <div className="field"><label htmlFor="tm_date">Date</label><input id="tm_date" type="date" required value={v.session_date} onChange={e => set('session_date', e.target.value)} /></div>
          <div className="field"><label htmlFor="tm_time">Start time (India time)</label><input id="tm_time" type="time" required value={(v.start_time ?? '').slice(0, 5)} onChange={e => set('start_time', e.target.value)} /></div>
          <div className="field"><label htmlFor="tm_min">Minutes</label><input id="tm_min" type="number" min={5} max={600} value={v.duration_min ?? ''} onChange={e => set('duration_min', e.target.value)} /></div>
          <div className="field"><label htmlFor="tm_mode">Mode</label><select id="tm_mode" value={v.mode ?? ''} onChange={e => set('mode', e.target.value)}><option value="">Select…</option>{MODES.map(m => <option key={m}>{m}</option>)}</select></div>
          <div className="field"><label htmlFor="tm_room">Room</label><select id="tm_room" value={v.room_id ?? ''} onChange={e => set('room_id', e.target.value)}><option value="">My own link, or none</option>{rooms.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
            <small>A shared portal room, if it is free at that time.</small></div>
          {!v.room_id && <div className="field span"><label htmlFor="tm_link">Meeting link (optional)</label><input id="tm_link" placeholder="https://meet.google.com/…" value={v.meeting_link ?? ''} onChange={e => set('meeting_link', e.target.value)} /></div>}
          <div className="field span"><label htmlFor="tm_desc">Agenda or notes (optional)</label><textarea id="tm_desc" rows={2} value={v.description ?? ''} onChange={e => set('description', e.target.value)} /></div>
        </div>
        {!v.id && <>
          <label className="check"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} /> Invite everyone in the team ({team.length}). You can change who is invited afterwards.</label>
          <label className="check"><input type="checkbox" checked={cal} onChange={e => setCal(e.target.checked)} /> Send Google Calendar invites to the people invited</label>
        </>}
        {v.id && v.cal_wanted && <p className="muted hint">Changes to the date, time or link are sent to the people invited as a calendar update.</p>}
        {err && <p className="error">{err}</p>}
        <div className="actions"><span className="grow" /><button type="button" onClick={onClose}>Close</button><button className="primary" disabled={busy}>{busy ? 'Saving…' : v.id ? 'Save' : 'Add meeting'}</button></div>
      </form>
    </Modal>
  )
}

function InvitePicker({ session, members, picked: start, onClose }: { session: any; members: Member[]; picked: Set<string>; onClose: () => void }) {
  const [picked, setPicked] = useState(new Set(start))
  const [err, setErr] = useState('')
  const sorted = useMemo(() => [...members].sort((x, y) => (x.full_name ?? '').localeCompare(y.full_name ?? '')), [members])
  const toggle = async (m: Member) => {
    setErr('')
    const k = keyOf(m), on = picked.has(k)
    const table = m.volunteer_id ? 'training_invites' : 'training_invites_logins', col = m.volunteer_id ? 'volunteer_id' : 'profile_id', id = m.volunteer_id ?? m.profile_id
    const res = on ? await supabase.from(table).delete().eq('session_id', session.id).eq(col, id) : await supabase.from(table).insert({ session_id: session.id, [col]: id } as any)
    if (res.error) return setErr(friendly(res.error))
    setPicked(s => { const n = new Set(s); on ? n.delete(k) : n.add(k); return n })
  }
  return (
    <Modal title={`Invite to: ${session.title}`} onClose={onClose}>
      <p className="muted">Tick the team members who should come. Changes save straight away{session.cal_wanted ? ' and update the calendar invite' : ''}.</p>
      {err && <p className="error">{err}</p>}
      <div className="ticklist">
        {sorted.length === 0 && <p className="muted">This team has no members yet.</p>}
        {sorted.map(m => <label key={keyOf(m)} className="tick"><input type="checkbox" checked={picked.has(keyOf(m))} onChange={() => toggle(m)} /><span>{m.full_name ?? 'Member'}</span><small>{m.code}</small></label>)}
      </div>
      <div className="actions"><span className="muted">{picked.size} of {sorted.length} invited</span><span className="grow" /><button className="primary" onClick={onClose}>Done</button></div>
    </Modal>
  )
}
