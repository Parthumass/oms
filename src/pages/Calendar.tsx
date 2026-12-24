import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { fmtDate, friendly, iso, monthLabel, today, WEEKDAYS } from '../lib/util'
import { Modal } from '../components/ui'
import { RequestModal, RequestKind } from '../components/Schedule'
import { ClassChangeForm, ClassChangeRequests } from '../components/ClassChanges'
import { useLedTeams } from '../components/TeamMeetings'
import { useOptions } from './common'

/** A meeting link that is safe to open: web links only, with https:// added when it was typed without. */
const joinLink = (l?: string | null) => { const t = (l ?? '').trim(); if (!t) return undefined; const u = /^https?:\/\//i.test(t) ? t : /^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(t) ? 'https://' + t : ''; return u || undefined }

type Item = { date: string; time?: string; end?: string; kind: 'class' | 'task' | 'training' | 'booking' | 'event' | 'leave' | 'holiday'; title: string; sub?: string; link?: string; linkLabel?: string; join?: string; centre?: string | null; mine: boolean; done?: boolean
  /** the record behind it, for Change and Cancel */ id?: string
  /** a class: its date in India time (the date it is cancelled by) */ ist?: string
  /** a class that is not happening: why, and whether a holiday or a one-date cancellation */ off?: string; offBy?: 'holiday' | 'cancel'
  /** a booking: who asked */ by?: string }
const KIND: Record<Item['kind'], string> = { class: 'Class', task: 'Task due', training: 'Training / meeting', booking: 'Room booking / extra class', event: 'Event', leave: 'Time off', holiday: 'Holiday' }
const KINDS: Record<Item['kind'], string> = { class: 'Classes', task: 'Tasks due', training: 'Trainings / meetings', booking: 'Room bookings', event: 'Events', leave: 'Time off', holiday: 'Holidays' }
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }
const startOfWeek = (d: Date) => addDays(d, -d.getDay())

/** Class times are stored in India time. Show them on the viewer's own clock. */
export function localTime(date: string, hhmm?: string | null): { date: string; time?: string } {
  if (!hhmm) return { date }
  const d = new Date(`${date}T${hhmm.slice(0, 5)}:00+05:30`)
  return { date: iso(d), time: d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) }
}
export const istLabel = (hhmm?: string | null) => (hhmm ? hhmm.slice(0, 5) + ' IST' : '')

export default function Calendar() {
  const a = useAuth()
  const o = useOptions()
  const me = a.profile!.id
  const [view, setView] = useState<'Month' | 'Week' | 'Day'>('Month')
  const [cursor, setCursor] = useState(new Date())
  const [scope, setScope] = useState<string>(a.isStaff ? 'all' : a.isLead ? 'centre' : 'mine')
  const [data, setData] = useState<any>(null)
  const [open, setOpen] = useState<Item | null>(null)
  const [askTick, setAskTick] = useState(0)
  const [kinds, setKinds] = useState<Set<string>>(new Set(['class', 'task', 'training', 'booking', 'event']))
  const [away, setAway] = useState('all')   // time off: 'all', 'none' or one person's login id
  const [adding, setAdding] = useState<'menu' | RequestKind | null>(null)
  const ledTeams = useLedTeams()
  const [holiday, setHoliday] = useState(false)
  /** may this person change things at this centre (null = every centre)? */
  const manages = (centre?: string | null) => a.managesCentre(centre)

  const load = useCallback(() => {
    return Promise.all([
      supabase.from('classes').select('*').eq('active', true).limit(2000),
      supabase.from('tasks').select('id, title, due_date, status, assignee, assignee_name, assigned_by, category').not('due_date', 'is', null).limit(5000),
      supabase.from('training_sessions').select('*').limit(2000),
      supabase.from('events').select('*').limit(2000),
      a.canManage ? supabase.from('profiles').select('id, centre_id, volunteer_id').limit(5000) : Promise.resolve({ data: [] as any[] }),
      supabase.from('class_teachers').select('class_id, volunteer_id').limit(5000),
      supabase.from('class_covers').select('class_id, cover_date, volunteer_id, volunteer_name').limit(5000),
      supabase.from('time_off').select('id, profile_id, person_name, person_code, centre_id, kind, start_date, end_date, noted_at').limit(5000),
      supabase.from('schedule_requests').select('id, kind, title, class_id, centre_id, start_date, start_time, duration_min, room_id, own_room, meeting_link, requested_by, requester_name').eq('status', 'Approved').neq('kind', 'new_class').limit(5000),
      supabase.from('meeting_rooms').select('id, name, link').limit(100),
      supabase.from('holidays').select('*').order('start_date').limit(2000),
      supabase.from('class_cancellations').select('class_id, cancel_date, reason, cancelled_by_name').limit(5000),
    ]).then(([c, t, tr, ev, p, ct, cv, off, bk, rm, hol, can]) => setData({ holidays: hol.data ?? [], cancels: can.data ?? [], bookings: bk.data ?? [], rooms: rm.data ?? [], timeOff: off.data ?? [], classes: c.data ?? [], tasks: t.data ?? [], trainings: tr.data ?? [], events: ev.data ?? [], profiles: p.data ?? [], teachers: ct.data ?? [], covers: cv.data ?? [] }))
  }, [a.canManage])
  useEffect(() => { load() }, [load])

  // the dates on screen
  const range = useMemo(() => {
    if (view === 'Day') return { from: cursor, days: 1 }
    if (view === 'Week') return { from: startOfWeek(cursor), days: 7 }
    return { from: startOfWeek(new Date(cursor.getFullYear(), cursor.getMonth(), 1)), days: 42 }
  }, [view, cursor])
  const dates = useMemo(() => Array.from({ length: range.days }, (_, i) => iso(addDays(range.from, i))), [range])

  const items = useMemo(() => {
    if (!data) return [] as Item[]
    const out: Item[] = []
    const volCentre = Object.fromEntries(a.lookups.volunteers.map(v => [v.id, v.centre_id]))
    const loginCentre: Record<string, string | null> = Object.fromEntries(data.profiles.map((p: any) => [p.id, p.centre_id ?? volCentre[p.volunteer_id] ?? null]))
    const volName = (id: string) => a.lookups.volunteers.find(v => v.id === id)?.full_name
    const centreName = (id?: string | null) => o.allCentres.find(c => c.value === id)?.label
    // classes repeat on their weekdays; look one day either side because of time zones
    const first = iso(addDays(range.from, -1)), last = iso(addDays(range.from, range.days))
    for (const c of data.classes) {
      for (let d = addDays(range.from, -1); iso(d) <= last; d = addDays(d, 1)) {
        const ds = iso(d)
        if (ds < first || !c.weekdays?.includes(d.getDay()) || ds < c.start_date || (c.end_date && ds > c.end_date)) continue
        const lt = localTime(ds, c.start_time)
        const myVol = a.profile?.volunteer_id
        const cover = data.covers.find((k: any) => k.class_id === c.id && k.cover_date === ds)
        const teach = !!myVol && (c.volunteer_id === myVol || data.teachers.some((t: any) => t.class_id === c.id && t.volunteer_id === myVol))
        const hol = data.holidays.find((h: any) => ds >= h.start_date && ds <= h.end_date && (!h.centre_id || h.centre_id === c.centre_id))
        const can = data.cancels.find((k: any) => k.class_id === c.id && k.cancel_date === ds)
        const off = hol ? `Holiday: ${hol.name}` : can ? `Cancelled${can.reason ? ': ' + can.reason : ''}${can.cancelled_by_name ? ` (by ${can.cancelled_by_name})` : ''}` : undefined
        out.push({ date: lt.date, time: lt.time, kind: 'class', title: c.name, centre: c.centre_id, mine: cover ? cover.volunteer_id === myVol : teach,
          id: c.id, ist: ds, off, offBy: hol ? 'holiday' : can ? 'cancel' : undefined,
          sub: [off && 'NOT HAPPENING. ' + off, centreName(c.centre_id), c.own_room ? 'Own classroom' : data.rooms.find((x: any) => x.id === c.room_id)?.name, cover ? `taken by ${cover.volunteer_name ?? 'another teacher'} (handed over)` : volName(c.volunteer_id), c.start_time ? istLabel(c.start_time) + ` · ${c.duration_min} min` : 'Time not set'].filter(Boolean).join(' · '),
          join: joinLink(c.own_room ? c.meeting_link : data.rooms.find((x: any) => x.id === c.room_id)?.link),
          link: `/attendance?class=${c.id}`, linkLabel: 'Open attendance' })
      }
    }
    for (const t of data.tasks) out.push({ date: t.due_date, kind: 'task', title: t.title, done: t.status === 'Done', centre: loginCentre[t.assignee] ?? null,
      mine: t.assignee === me || t.assigned_by === me, sub: `${t.category} · for ${t.assignee_name} · ${t.status}`, link: '/tasks', linkLabel: 'Open tasks' })
    for (const t of data.trainings) { const lt = t.start_time ? localTime(t.session_date, t.start_time) : { date: t.session_date, time: undefined }; out.push({ date: lt.date, time: lt.time, kind: 'training', title: t.title, centre: t.centre_id, mine: true, id: t.id,
      sub: [centreName(t.centre_id) ?? 'All centres', t.kind, t.mode, istLabel(t.start_time)].filter(Boolean).join(' · '), join: joinLink(t.meeting_link), link: '/training', linkLabel: 'Open' }) }
    for (const b of data.bookings) {
      const lt = localTime(b.start_date, b.start_time)
      const room = b.own_room ? 'Own classroom' : data.rooms.find((x: any) => x.id === b.room_id)?.name
      out.push({ date: lt.date, time: lt.time, kind: 'booking', title: b.title, centre: b.centre_id, mine: b.requested_by === me, id: b.id, by: b.requested_by,
        sub: [b.kind === 'extra_class' ? 'Extra class' : 'Room booking', room, istLabel(b.start_time) + ` · ${b.duration_min} min`, `booked by ${b.requester_name}`].filter(Boolean).join(' · '),
        join: joinLink(b.own_room ? b.meeting_link : data.rooms.find((x: any) => x.id === b.room_id)?.link),
        link: b.kind === 'extra_class' ? `/attendance?class=${b.class_id}` : undefined, linkLabel: 'Open attendance' })
    }
    for (const e of data.events) out.push({ date: e.event_date, kind: 'event', title: e.name, centre: e.centre_id, mine: true, id: e.id,
      sub: centreName(e.centre_id), link: '/events', linkLabel: 'Open events' })
    for (const r of data.timeOff) {
      if (away === 'none' || (away !== 'all' && r.profile_id !== away)) continue
      for (const ds of dates) if (ds >= r.start_date && ds <= r.end_date) out.push({ date: ds, kind: 'leave', title: `Away: ${r.person_name ?? 'Someone'}`, centre: r.centre_id, mine: r.profile_id === me,
        sub: [r.kind, r.start_date === r.end_date ? fmtDate(r.start_date) : `${fmtDate(r.start_date)} to ${fmtDate(r.end_date)}`, centreName(r.centre_id), r.noted_at ? 'noted' : 'not yet noted'].filter(Boolean).join(' · '), link: '/time-off', linkLabel: 'Open time off' })
    }
    for (const h of data.holidays) for (const ds of dates) if (ds >= h.start_date && ds <= h.end_date) out.push({ date: ds, kind: 'holiday', title: h.name, centre: h.centre_id, mine: true, id: h.id,
      sub: [centreName(h.centre_id) ?? 'All centres', h.start_date === h.end_date ? fmtDate(h.start_date) : `${fmtDate(h.start_date)} to ${fmtDate(h.end_date)}`, 'regular classes are off', h.created_by_name && `set by ${h.created_by_name}`].filter(Boolean).join(' · ') })
    return out
      .filter(i => i.kind === 'leave' || i.kind === 'holiday' || kinds.has(i.kind))
      .filter(i => (scope === 'mine' ? i.mine : scope === 'all' || scope === 'centre' ? true : i.centre === scope || ((i.kind === 'training' || i.kind === 'holiday') && !i.centre)))
      .sort((x, y) => (x.kind === 'holiday' ? 0 : 1) - (y.kind === 'holiday' ? 0 : 1) || (x.time ? 0 : 1) - (y.time ? 0 : 1) || (x.time ?? '').localeCompare(y.time ?? '', undefined, { numeric: true }) || x.title.localeCompare(y.title))
  }, [data, range, dates, scope, kinds, away, a.lookups.volunteers, a.profile, me, o.allCentres])
  const awayPeople = useMemo(() => {
    const m = new Map<string, string>()
    for (const r of data?.timeOff ?? []) if (r.end_date >= today()) m.set(r.profile_id, r.person_name ?? 'Someone')
    return [...m].map(([id, name]) => ({ id, name })).sort((x, y) => x.name.localeCompare(y.name))
  }, [data])
  const byDate = useMemo(() => { const m: Record<string, Item[]> = {}; for (const i of items) (m[i.date] ??= []).push(i); return m }, [items])

  const step = (n: number) => setCursor(c => view === 'Month' ? new Date(c.getFullYear(), c.getMonth() + n, 1) : addDays(c, n * (view === 'Week' ? 7 : 1)))
  const heading = view === 'Month' ? monthLabel(cursor.getFullYear(), cursor.getMonth())
    : view === 'Day' ? cursor.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : `${range.from.toLocaleDateString([], { day: 'numeric', month: 'short' })} to ${addDays(range.from, 6).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}`
  const chip = (i: Item, k: number) => (
    <button key={k} className={`cal-item ${i.kind}${i.done ? ' done' : ''}${i.off ? ' off' : ''}`} onClick={() => setOpen(i)} title={i.off ? `${i.title} (${i.off})` : i.title}>
      {i.time && <b>{i.time}</b>} {i.title}
    </button>
  )

  return (
    <>
      <h1>Calendar</h1>
      <ClassChangeRequests tick={askTick} onChanged={load} />
      <section className="card">
        <div className="card-head wrap">
          <div className="row">
            <button className="primary" onClick={() => setAdding('menu')}>Add</button>
            {a.canManage && <button onClick={() => setHoliday(true)}>Holiday</button>}
            <button onClick={() => setCursor(new Date())}>Today</button>
            <div className="month"><button onClick={() => step(-1)} aria-label="Previous">‹</button><b className="cal-heading">{heading}</b><button onClick={() => step(1)} aria-label="Next">›</button></div>
          </div>
          <div className="row wrap">
            {a.isLead && (
              <div className="seg" role="group" aria-label="Whose schedule">
                <button className={scope === 'mine' ? 'on' : ''} onClick={() => setScope('mine')}>My schedule</button>
                <button className={scope === 'centre' ? 'on' : ''} onClick={() => setScope('centre')}>Whole centre</button>
              </div>
            )}
            {a.isStaff && (
              <select value={scope} onChange={e => setScope(e.target.value)} aria-label="Centre">
                <option value="all">All centres</option><option value="mine">My schedule</option>
                {o.allCentres.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            )}
            <div className="seg" role="group" aria-label="View">{(['Month', 'Week', 'Day'] as const).map(v => <button key={v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{v}</button>)}</div>
          </div>
        </div>
        <div className="row wrap hint">
          {(Object.keys(KIND) as Item['kind'][]).filter(k => k !== 'leave' && k !== 'holiday').map(k => (
            <label key={k} className="check"><input type="checkbox" checked={kinds.has(k)} onChange={() => setKinds(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n })} />
              <span className={`dot ${k}`} /> {KINDS[k]}</label>
          ))}
          <label className="check"><span className="dot leave" />
            <select value={away} onChange={e => setAway(e.target.value)} aria-label="Time off">
              <option value="all">Time off: everyone</option><option value="none">Time off: hide</option>
              {awayPeople.map(p => <option key={p.id} value={p.id}>Time off: {p.name}</option>)}
            </select></label>
          <span className="check"><span className="dot holiday" /> Holidays</span>
          <span className="muted">Class times are shown in your own time zone. A class struck through is not happening that day.</span>
        </div>
        {!data ? <p className="muted pad">Loading…</p> : view === 'Month' ? (
          <div className="cal-month">
            {WEEKDAYS.map(w => <div key={w} className="cal-dow">{w}</div>)}
            {dates.map(d => { const dt = new Date(d + 'T00:00:00'); const list = byDate[d] ?? []; return (
              <div key={d} className={'cal-cell' + (dt.getMonth() !== cursor.getMonth() ? ' out' : '') + (d === today() ? ' today' : '')}>
                <button className="cal-num" onClick={() => { setCursor(dt); setView('Day') }} aria-label={`Open ${d}`}>{dt.getDate()}</button>
                {list.slice(0, 3).map(chip)}
                {list.length > 3 && <button className="cal-more" onClick={() => { setCursor(dt); setView('Day') }}>+{list.length - 3} more</button>}
              </div>
            ) })}
          </div>
        ) : (
          <div className={'cal-cols' + (view === 'Day' ? ' one' : '')}>
            {dates.map(d => { const dt = new Date(d + 'T00:00:00'); const list = byDate[d] ?? []; return (
              <div key={d} className={'cal-col' + (d === today() ? ' today' : '')}>
                <div className="cal-col-head"><small>{WEEKDAYS[dt.getDay()]}</small><b>{dt.getDate()}</b></div>
                {list.length === 0 && <p className="muted cal-empty">Nothing</p>}
                {list.map((i, k) => (
                  <button key={k} className={`cal-item big ${i.kind}${i.done ? ' done' : ''}${i.off ? ' off' : ''}`} onClick={() => setOpen(i)}>
                    <b>{i.time ?? KIND[i.kind]}</b><span>{i.title}</span>{view === 'Day' && i.sub && <small>{i.sub}</small>}
                  </button>
                ))}
              </div>
            ) })}
          </div>
        )}
      </section>
      {open && <ItemModal item={open} canChange={manages(open.centre)} mineToCancel={open.by === me} canAsk={open.kind === 'class' && open.mine && !manages(open.centre) && !open.off && (open.ist ?? '') >= today()} onAsked={() => setAskTick(t => t + 1)} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); load() }} />}
      {adding === 'menu' && (
        <Modal title="Add to the calendar" onClose={() => setAdding(null)}>
          <div className="add-menu">
            <button onClick={() => setAdding('extra_class')}><b>Extra class</b><small>One more class on one date, for a class that already exists.</small></button>
            {a.canManage
              ? <Link className="btn" to="/classes?add=1"><b>New regular class</b><small>A class that repeats every week. Opens the Classes page.</small></Link>
              : <button onClick={() => setAdding('new_class')}><b>New regular class</b><small>Propose a class that repeats every week. Your centre lead approves it.</small></button>}
            {!a.isVolunteer && !a.isPartner && <Link className="btn" to="/training?add=1"><b>Training or meeting</b><small>A meeting or a training session. Opens Trainings / Meetings.</small></Link>}
            {a.isVolunteer && ledTeams.length > 0 && <Link className="btn" to="/training?team=1"><b>Team meeting</b><small>A meeting for {ledTeams.map(t => t.name).join(', ')}, the team you lead.</small></Link>}
            <button onClick={() => setAdding('room')}><b>Room booking</b><small>Reserve one of the Zoom rooms for something else.</small></button>
            {a.canManage && <Link className="btn" to="/events?add=1"><b>Event</b><small>An activity day, a visit or a celebration. Opens Events.</small></Link>}
            {a.canManage && <button onClick={() => { setAdding(null); setHoliday(true) }}><b>Holiday</b><small>A day off: every regular class that day is cancelled.</small></button>}
          </div>
        </Modal>
      )}
      {adding && adding !== 'menu' && <RequestModal kind={adding} classes={data?.classes ?? []} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); load() }} />}
      {holiday && data && <HolidayModal holidays={data.holidays} classes={data.classes} centres={o.allCentres} onClose={() => setHoliday(false)} onChanged={load} />}
    </>
  )
}

/** One calendar entry: what it is, and what can be done with it (change, cancel, bring back). */
function ItemModal({ item: i, canChange, mineToCancel, canAsk, onAsked, onClose, onChanged }: { item: Item; canChange: boolean; mineToCancel: boolean; canAsk?: boolean; onAsked?: () => void; onClose: () => void; onChanged: () => void }) {
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async (call: PromiseLike<{ error: any }>) => { setErr(''); setBusy(true); const { error } = await call; setBusy(false); if (error) setErr(friendly(error)); else onChanged() }
  const day = new Date((i.ist ?? i.date) + 'T00:00:00').toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })
  return (
    <Modal title={i.title} onClose={onClose}>
      <p><span className={`dot ${i.kind}`} /> <b>{KIND[i.kind]}</b> · {new Date(i.date + 'T00:00:00').toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}{i.time ? ` · ${i.time}` : ''}</p>
      {i.sub && <p className="muted">{i.sub}</p>}

      {i.kind === 'class' && canChange && !i.off && (
        <div className="cal-act">
          <label htmlFor="cal_reason"><b>Cancel this class on {day}</b></label>
          <div className="row"><input id="cal_reason" className="grow" placeholder="Reason (optional), for example: teacher unwell" value={reason} onChange={e => setReason(e.target.value)} />
            <button className="danger" disabled={busy} onClick={() => run(supabase.from('class_cancellations').insert({ class_id: i.id, cancel_date: i.ist, reason: reason || null }))}>Cancel this date</button></div>
          <small className="muted">Only this date. The class carries on as usual on its other days. To move it, cancel this date and add an extra class.</small>
        </div>
      )}
      {i.kind === 'class' && canChange && i.offBy === 'cancel' && (
        <div className="cal-act"><button disabled={busy} onClick={() => run(supabase.from('class_cancellations').delete().eq('class_id', i.id!).eq('cancel_date', i.ist!))}>Bring this class back on {day}</button></div>
      )}
      {canAsk && i.id && i.ist && <ClassChangeForm classId={i.id} date={i.ist} onSent={() => onAsked?.()} />}
      {i.kind === 'class' && i.offBy === 'holiday' && <p className="muted">It is off because of the holiday. To run it anyway, remove the holiday (click it on the calendar) or add an extra class.</p>}
      {i.kind === 'holiday' && canChange && (
        <div className="cal-act"><button className="danger" disabled={busy} onClick={() => { if (window.confirm(`Remove the holiday "${i.title}"? The classes on those dates are back on.`)) run(supabase.from('holidays').delete().eq('id', i.id!)) }}>Remove this holiday</button></div>
      )}
      {i.kind === 'training' && canChange && (
        <div className="cal-act"><button className="danger" disabled={busy} onClick={() => { if (window.confirm(`Cancel "${i.title}"? It is removed, with its invitations and attendance. People with a calendar invite get a cancellation.`)) run(supabase.from('training_sessions').delete().eq('id', i.id!)) }}>Cancel this meeting</button></div>
      )}
      {i.kind === 'booking' && (canChange || mineToCancel) && (
        <div className="cal-act"><button className="danger" disabled={busy} onClick={() => { if (window.confirm(`Cancel "${i.title}"?`)) run(supabase.rpc('cancel_schedule', { p_id: i.id })) }}>Cancel this booking</button></div>
      )}
      {err && <p className="error">{err}</p>}
      <div className="actions">
        <span className="grow" />
        {i.kind === 'class' && canChange && <Link className="btn" to={`/classes?edit=${i.id}`}>Change the class</Link>}
        {i.kind === 'training' && canChange && <Link className="btn" to={`/training?edit=${i.id}`}>Change</Link>}
        {i.kind === 'event' && canChange && <Link className="btn" to={`/events?edit=${i.id}`}>Change or delete</Link>}
        {i.link && <Link className={i.join && !i.off ? 'btn' : 'btn primary'} to={i.link}>{i.linkLabel}</Link>}
        {i.join && !i.off && <a className="btn primary" href={i.join} target="_blank" rel="noopener noreferrer">{i.kind === 'class' ? 'Join the class' : 'Join'}</a>}
        <button onClick={onClose}>Close</button>
      </div>
    </Modal>
  )
}

/** Set a holiday: every regular class of the chosen centres is off on those dates. Also lists the holidays still to come. */
function HolidayModal({ holidays, classes, centres, onClose, onChanged }: { holidays: any[]; classes: any[]; centres: { value: string; label: string }[]; onClose: () => void; onChanged: () => void }) {
  const a = useAuth()
  const mine = a.isStaff ? '' : a.profile?.centre_id ?? ''
  const [v, setV] = useState({ name: '', start_date: today(), end_date: '', centre_id: mine })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const end = v.end_date || v.start_date
  // how many class meetings this takes off, so the person sees the effect before saving
  const hit = useMemo(() => {
    if (!v.start_date || end < v.start_date) return 0
    let n = 0
    for (let d = new Date(v.start_date + 'T00:00:00'), k = 0; iso(d) <= end && k < 62; d = addDays(d, 1), k++) {
      const ds = iso(d)
      n += classes.filter(c => c.weekdays?.includes(d.getDay()) && ds >= c.start_date && (!c.end_date || ds <= c.end_date) && (!v.centre_id || c.centre_id === v.centre_id)).length
    }
    return n
  }, [v.start_date, end, v.centre_id, classes])
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setDone('')
    if (end < v.start_date) return setErr('The last day cannot be before the first day.')
    setBusy(true)
    const { error } = await supabase.from('holidays').insert({ name: v.name, start_date: v.start_date, end_date: end, centre_id: v.centre_id || null })
    setBusy(false)
    if (error) return setErr(friendly(error))
    setDone(`${v.name} is set. ${hit} class${hit === 1 ? '' : 'es'} cancelled.`); setV(s => ({ ...s, name: '' })); onChanged()
  }
  const coming = holidays.filter(h => h.end_date >= today())
  const canRemove = (h: any) => a.managesCentre(h.centre_id)
  const centreName = (id?: string | null) => (id ? centres.find(c => c.value === id)?.label ?? '' : 'All centres')
  return (
    <Modal title="Holiday" onClose={onClose} wide>
      <form onSubmit={save}>
        <p className="muted">On a holiday every regular class is off: it is struck through on the calendar, left out of the daily email, and the attendance sheet does not ask for that date. Meetings, extra classes and room bookings are not touched.</p>
        <div className="form-grid">
          <div className="field span"><label htmlFor="h_name">Holiday <span className="req">*</span></label><input id="h_name" required maxLength={80} placeholder="e.g. Christmas" value={v.name} onChange={e => setV(s => ({ ...s, name: e.target.value }))} /></div>
          <div className="field"><label htmlFor="h_from">Date <span className="req">*</span></label><input id="h_from" type="date" required value={v.start_date} onChange={e => setV(s => ({ ...s, start_date: e.target.value }))} /></div>
          <div className="field"><label htmlFor="h_to">Last day (if more than one day)</label><input id="h_to" type="date" min={v.start_date} value={v.end_date} onChange={e => setV(s => ({ ...s, end_date: e.target.value }))} /></div>
          <div className="field span"><label htmlFor="h_centre">For</label>
            <select id="h_centre" value={v.centre_id} disabled={!a.isStaff} onChange={e => setV(s => ({ ...s, centre_id: e.target.value }))}>
              {a.isStaff && <option value="">All centres</option>}{centres.filter(c => a.isStaff || c.value === mine).map(c => <option key={c.value} value={c.value}>{c.label}</option>)}</select></div>
        </div>
        <p className={hit ? 'cal-warn' : 'muted'}>{hit ? `This cancels ${hit} regular class${hit === 1 ? '' : 'es'} at ${centreName(v.centre_id || null).replace('All centres', 'all centres')}.` : 'No regular classes fall on these dates.'}</p>
        {err && <p className="error">{err}</p>}
        {done && <p className="ok">{done}</p>}
        <div className="actions"><span className="grow" /><button type="button" onClick={onClose}>Close</button><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Set holiday'}</button></div>
      </form>
      {coming.length > 0 && (<>
        <h3 className="top-gap">Holidays still to come</h3>
        <div className="table-wrap"><table>
          <thead><tr><th>Holiday</th><th>Dates</th><th>For</th><th /></tr></thead>
          <tbody>{coming.map(h => (
            <tr key={h.id}><td><b>{h.name}</b></td><td>{h.start_date === h.end_date ? fmtDate(h.start_date) : `${fmtDate(h.start_date)} to ${fmtDate(h.end_date)}`}</td><td>{centreName(h.centre_id)}</td>
              <td className="row-actions">{canRemove(h) && <button className="link danger-link" onClick={async () => { if (!window.confirm(`Remove the holiday "${h.name}"? The classes on those dates are back on.`)) return; const { error } = await supabase.from('holidays').delete().eq('id', h.id); if (error) setErr(friendly(error)); else onChanged() }}>Remove</button>}</td></tr>
          ))}</tbody>
        </table></div>
      </>)}
    </Modal>
  )
}
