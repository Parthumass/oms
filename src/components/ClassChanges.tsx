import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { addDaysIso, fmtDate, friendly, today, WEEKDAYS } from '../lib/util'

const pill = (s: string) => (s === 'Approved' ? 'good' : s === 'Declined' || s === 'Withdrawn' ? 'warn' : 'info')
const dayText = (d: string) => `${WEEKDAYS[new Date(d + 'T00:00:00').getDay()]} ${fmtDate(d)}`
const hhmm = (t?: string | null) => (t ? t.slice(0, 5) + ' IST' : '')

/** A teacher asks the centre lead to cancel or move one date of their class. Shown inside the calendar entry. */
export function ClassChangeForm({ classId, date, onSent }: { classId: string; date: string; onSent: () => void }) {
  const [kind, setKind] = useState<'cancel' | 'move'>('cancel')
  const [newDate, setNewDate] = useState('')
  const [newTime, setNewTime] = useState('')
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true)
    const { error } = await supabase.rpc('request_class_change', { p_class: classId, p_date: date, p_kind: kind, p_reason: reason,
      p_new_date: kind === 'move' ? newDate || null : null, p_new_time: kind === 'move' ? newTime || null : null })
    setBusy(false)
    if (error) setErr(friendly(error)); else { setSent(true); onSent() }
  }
  if (sent) return <div className="cal-act"><p className="notice">Sent. The class stays on until your centre lead approves. You can follow or withdraw the request at the top of the calendar.</p></div>
  return (
    <form className="cal-act" onSubmit={send}>
      <b>Cannot take this class on {dayText(date)}?</b>
      <div className="row wrap">
        <label className="check"><input type="radio" name="cc_kind" checked={kind === 'cancel'} onChange={() => setKind('cancel')} /> Ask to cancel this date</label>
        <label className="check"><input type="radio" name="cc_kind" checked={kind === 'move'} onChange={() => setKind('move')} /> Ask to move it to another day or time</label>
      </div>
      {kind === 'move' && (
        <div className="row wrap">
          <label>New date <input type="date" required min={today()} value={newDate} onChange={e => setNewDate(e.target.value)} /></label>
          <label>New time, India time (optional) <input type="time" value={newTime} onChange={e => setNewTime(e.target.value)} /></label>
        </div>
      )}
      <div className="row"><input className="grow" required minLength={3} placeholder="Reason, a few words" aria-label="Reason" value={reason} onChange={e => setReason(e.target.value)} />
        <button className="primary" disabled={busy}>{busy ? 'Sending…' : 'Send to centre lead'}</button></div>
      <small className="muted">Your centre lead decides (the board if your centre has no lead). Nothing changes until it is approved. To have another teacher take the class instead, use Hand over on the Classes page.</small>
      {err && <p className="error">{err}</p>}
    </form>
  )
}

/** Requests to cancel or move a class date: the ones waiting for you to decide, and your own. */
export function ClassChangeRequests({ tick = 0, onChanged }: { tick?: number; onChanged?: () => void }) {
  const a = useAuth()
  const [rows, setRows] = useState<any[]>([])
  const [classes, setClasses] = useState<any[]>([])
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [err, setErr] = useState('')
  const me = a.profile?.id
  const load = useCallback(() => {
    supabase.from('class_change_requests').select('*').order('created_at', { ascending: false }).limit(300).then(({ data }) => setRows(data ?? []))
    supabase.from('classes').select('id, name, centre_id, start_time').limit(2000).then(({ data }) => setClasses(data ?? []))
  }, [])
  useEffect(load, [load, tick])
  const cls = (id: string) => classes.find(c => c.id === id)
  const run = async (fn: string, args: any) => { setErr(''); const { error } = await supabase.rpc(fn, args); if (error) setErr(friendly(error)); else { load(); onChanged?.() } }
  const toDecide = rows.filter(r => r.status === 'Waiting' && r.requested_by !== me && a.managesCentre(cls(r.class_id)?.centre_id))
  const mine = rows.filter(r => r.requested_by === me && (r.status === 'Waiting' || r.class_date >= addDaysIso(today(), -14))).slice(0, 20)
  if (!toDecide.length && !mine.length) return err ? <p className="error">{err}</p> : null
  const what = (r: any) => (<>
    <b>{cls(r.class_id)?.name ?? 'Class'}</b> <small className="muted">{r.kind === 'move' ? 'Move' : 'Cancel'}</small>
    <small className="block muted">{r.reason}</small>
  </>)
  const change = (r: any) => r.kind === 'move'
    ? <>{dayText(r.class_date)} <span aria-hidden="true">→</span> {dayText(r.new_date)}{r.new_start_time ? `, ${hhmm(r.new_start_time)}` : ', same time'}</>
    : <>{dayText(r.class_date)}: no class</>
  return (<>
    {err && <p className="error">{err}</p>}
    {toDecide.length > 0 && (
      <section className="card">
        <div className="card-head"><h2>Teachers asking to cancel or move a class <span className="count">{toDecide.length}</span></h2></div>
        <p className="muted hint">Approve cancels that one date. For a move it also adds the class on the new date. The class stays on until you decide.</p>
        <div className="table-wrap"><table>
          <thead><tr><th>Class</th><th>Change</th><th>Asked by</th><th /></tr></thead>
          <tbody>{toDecide.map(r => (
            <tr key={r.id}>
              <td>{what(r)}</td><td>{change(r)}</td><td>{r.requester_name}</td>
              <td className="row-actions">
                <input className="mini" placeholder="Note (optional)" aria-label="Note" value={notes[r.id] ?? ''} onChange={e => setNotes(n => ({ ...n, [r.id]: e.target.value }))} />
                <button className="link" onClick={() => run('decide_class_change', { p_id: r.id, p_approve: true, p_note: notes[r.id] || null })}>Approve</button>
                <button className="link danger-link" onClick={() => run('decide_class_change', { p_id: r.id, p_approve: false, p_note: notes[r.id] || null })}>Decline</button>
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      </section>
    )}
    {mine.length > 0 && (
      <section className="card">
        <div className="card-head"><h2>My requests to cancel or move a class <span className="count">{mine.length}</span></h2></div>
        <div className="table-wrap"><table>
          <thead><tr><th>Class</th><th>Change</th><th>Status</th><th /></tr></thead>
          <tbody>{mine.map(r => (
            <tr key={r.id}>
              <td>{what(r)}</td><td>{change(r)}</td>
              <td><span className={'pill ' + pill(r.status)}>{r.status === 'Waiting' ? 'Waiting for centre lead' : r.status}</span>
                {(r.decided_by_name || r.decision_note) && r.status !== 'Withdrawn' && <small className="block muted">{[r.decided_by_name, r.decision_note].filter(Boolean).join(': ')}</small>}</td>
              <td className="row-actions">{r.status === 'Waiting' && <button className="link danger-link" onClick={() => run('withdraw_class_change', { p_id: r.id })}>Withdraw</button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </section>
    )}
  </>)
}
