import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { by, pct, WEEKDAYS } from '../lib/util'
import { CentreSelect, Stat } from '../components/ui'
import { useCentreFilter, useOptions } from './common'
import { ALL_EXAMS } from './Assessments'
import { AskTimeChange, TimeRequests } from '../components/TimeRequests'
import { CoverList, CoverModal } from '../components/Cover'
import { istLabel, localTime } from './Calendar'
import { RequestKind, RequestModal, RoomSchedule, ScheduleRequests, placeLabel } from '../components/Schedule'
import { ClassChangeRequests } from '../components/ClassChanges'
import { useRooms } from './Training'

const NONE: any[] = []

export default function Dashboard() {
  const a = useAuth()
  const o = useOptions()
  const [d, setD] = useState<any>(null)
  const [ask, setAsk] = useState<any | null>(null)
  const [cover, setCover] = useState<any | null>(null)
  const [coverTick, setCoverTick] = useState(0)
  const [asking, setAsking] = useState<{ kind: RequestKind; cls?: any } | null>(null)
  const [showRooms, setShowRooms] = useState(false)
  const [reqTick, setReqTick] = useState(0)
  const rooms = useRooms()
  const [mine, setMine] = useState<Set<string> | null>(null)
  useEffect(() => {
    if (!a.profile?.volunteer_id) return
    supabase.from('class_teachers').select('class_id').eq('volunteer_id', a.profile.volunteer_id).then(({ data }) => setMine(new Set((data ?? []).map((r: any) => r.class_id))))
  }, [a.profile])
  useEffect(() => {
    Promise.all([
      supabase.from('students').select('id, gender, status, centre_id').limit(10000),
      supabase.from('classes').select('*, class_students(count)').order('name').limit(2000),
      supabase.from('attendance_summary').select('*').limit(20000),
      supabase.from('assessment_summary').select('*').limit(5000),
      a.isVolunteer ? supabase.from('volunteer_hours').select('*').eq('volunteer_id', a.profile!.volunteer_id!) : Promise.resolve({ data: [] as any[] }),
    ]).then(([s, c, at, as, h]) => setD({ students: s.data ?? [], classes: c.data ?? [], att: at.data ?? [], asm: as.data ?? [], hours: h.data?.[0] }))
  }, [a.isVolunteer, a.profile])

  // the centre dropdown (board and admin team): everything below is for the picked centre
  const { centres, centreId, setCentreId } = useCentreFilter(a.isVolunteer ? NONE : d?.classes ?? NONE)
  const calc = useMemo(() => {
    if (!d) return null
    const inCentre = (r: any) => !centreId || r.centre_id === centreId
    const classes = (d.classes as any[]).filter(inCentre)
    const active = d.students.filter((s: any) => s.status === 'Active' && inCentre(s))
    const cById = by(classes, c => c.id)
    const att = d.att.filter((r: any) => cById[r.class_id])
    const rate = (rows: any[]) => { const m = rows.reduce((x, r) => x + Number(r.marked), 0); return m ? (100 * rows.reduce((x, r) => x + Number(r.present), 0)) / m : null }
    const byClass = classes.map((c: any) => ({ c, pct: rate(att.filter((r: any) => r.class_id === c.id)) }))
    const subjectOf = (c: any) => (c?.subject ?? '').trim()
    const sameSubject = (c: any, s: string) => subjectOf(c).toLowerCase() === s.toLowerCase()
    const names = [...new Map(classes.map((c: any) => [subjectOf(c).toLowerCase(), subjectOf(c)])).values()].sort((x, y) => (x ? 0 : 1) - (y ? 0 : 1) || x.localeCompare(y))
    const bySubject = names.map(s => ({ s, pct: rate(att.filter((r: any) => sameSubject(cById[r.class_id], s))), n: classes.filter((c: any) => sameSubject(c, s)).length }))
    const exams = ALL_EXAMS.map(e => { const rows = d.asm.filter((r: any) => r.exam_type === e && cById[r.class_id]); const n = rows.reduce((x: number, r: any) => x + Number(r.scores), 0)
      return { e, n, pct: n ? rows.reduce((x: number, r: any) => x + Number(r.avg_pct) * Number(r.scores), 0) / n : null } }).filter(x => x.n)
    return { classes, active, overall: rate(att), byClass, bySubject, exams }
  }, [d, centreId])

  if (!d || !calc) return <><h1>{a.isVolunteer ? 'My classes' : 'Dashboard'}</h1><p className="muted">Loading…</p></>

  if (a.isVolunteer) {
    return (
      <>
        <h1>My classes</h1>
        <div className="stats">
          <Stat label="My students" value={calc.active.length} />
          <Stat label="Classes taken" value={d.hours?.classes_taken ?? 0} />
          <Stat label="Teaching hours" value={((d.hours?.teaching_min ?? 0) / 60).toFixed(1)} />
          <Stat label="Trainings done" value={`${d.hours?.trainings_done ?? 0} of ${d.hours?.trainings_assigned ?? 0}`} />
        </div>
        <div className="row wrap page-actions">
          <button onClick={() => setAsking({ kind: 'new_class' })}>Propose a new class</button>
          <button onClick={() => setAsking({ kind: 'room' })}>Book a room</button>
          <button className={showRooms ? 'on' : ''} aria-pressed={showRooms} onClick={() => setShowRooms(s => !s)}>{showRooms ? 'Hide room schedule' : 'Room schedule'}</button>
        </div>
        {showRooms && <RoomSchedule key={reqTick} onClose={() => setShowRooms(false)} />}
        <ScheduleRequests tick={reqTick} onChanged={() => setReqTick(t => t + 1)} />
        <ClassChangeRequests tick={reqTick} onChanged={() => setReqTick(t => t + 1)} />
        {d.classes.length === 0 && <p className="card pad muted">No class has been assigned to you yet. Your centre lead will add you to one, or propose one above.</p>}
        <div className="cards">
          {calc.byClass.map(({ c, pct: p }: any) => (
            <div key={c.id} className="card pad class-card">
              <h2>{c.name}</h2>
              <p className="muted">{c.subject ? c.subject + ' · ' : ''}{o.allCentres.find(x => x.value === c.centre_id)?.label}</p>
              <p>{c.class_students?.[0]?.count ?? 0} students{c.weekdays?.length ? ' · ' + c.weekdays.map((w: number) => WEEKDAYS[w]).join(', ') : ''}</p>
              <p>{c.start_time ? <>Starts <b>{istLabel(c.start_time)}</b> <span className="muted">({localTime('2026-01-05', c.start_time).time} your time)</span></> : <span className="muted">Start time not set yet</span>}</p>
              {(c.room_id || c.own_room) && <p>Where: <b>{placeLabel(c, rooms)}</b>{(() => { const link = rooms.find(r => r.id === c.room_id)?.link ?? c.meeting_link; return link && /^https?:\/\//i.test(link) ? <> · <a href={link} target="_blank" rel="noreferrer noopener">Join</a></> : null })()}</p>}
              <p>Attendance so far: <b>{pct(p)}</b></p>
              <div className="row"><Link className="btn primary" to={`/attendance?class=${c.id}`}>Mark attendance</Link><Link className="btn" to={`/assessments?class=${c.id}`}>Assessments</Link>{(c.volunteer_id === a.profile?.volunteer_id || mine?.has(c.id)) && <><button onClick={() => setAsk(c)}>Ask to change time</button><button onClick={() => setAsking({ kind: 'extra_class', cls: c })}>Add an extra class</button><button onClick={() => setCover(c)}>Can't make a class</button></>}</div>
            </div>
          ))}
        </div>
        <CoverList classes={d.classes} tick={coverTick} />
        <TimeRequests key={ask ? 'a' : 'b'} classes={d.classes} />
        {cover && <CoverModal cls={cover} onClose={() => setCover(null)} onSaved={() => setCoverTick(t => t + 1)} />}
        {ask && <AskTimeChange cls={ask} onClose={() => setAsk(null)} />}
        {asking && <RequestModal kind={asking.kind} cls={asking.cls} classes={d.classes.filter((c: any) => c.active && (c.volunteer_id === a.profile?.volunteer_id || mine?.has(c.id)))}
          onClose={() => setAsking(null)} onSaved={() => setReqTick(t => t + 1)} />}
      </>
    )
  }
  const vols = a.lookups.volunteers.filter(v => v.status === 'Active' && a.managesCentre(v.centre_id) && (!centreId || v.centre_id === centreId))
  return (
    <>
      <div className="title-row"><h1>Dashboard</h1><CentreSelect centres={centres} value={centreId} onChange={setCentreId} /></div>
      {a.canManage && <CoverList />}
      {a.canManage && <ClassChangeRequests />}
      <div className="stats">
        <Stat label="Active students" value={calc.active.length} sub={`${calc.active.filter((s: any) => s.gender === 'Female').length} girls · ${calc.active.filter((s: any) => s.gender === 'Male').length} boys`} />
        {!a.isPartner && <Stat label="Active volunteers" value={vols.length} />}
        <Stat label="Classes running" value={calc.classes.filter((c: any) => c.active).length} />
        <Stat label="Overall attendance" value={pct(calc.overall)} />
      </div>
      <div className="two">
        <section className="card">
          <div className="card-head"><h2>Attendance by subject</h2></div>
          <table><thead><tr><th>Subject</th><th className="num">Classes</th><th className="num">Attendance</th></tr></thead>
            <tbody>{calc.bySubject.length === 0 && <tr><td colSpan={3} className="muted">No classes yet.</td></tr>}
              {calc.bySubject.map(x => <tr key={x.s}><td>{x.s || <span className="muted">No subject yet</span>}</td><td className="num">{x.n}</td><td className="num">{pct(x.pct)}</td></tr>)}</tbody></table>
        </section>
        <section className="card">
          <div className="card-head"><h2>Assessment averages</h2></div>
          <table><thead><tr><th>Type</th><th className="num">Marks entered</th><th className="num">Average</th></tr></thead>
            <tbody>{calc.exams.length === 0 && <tr><td colSpan={3} className="muted">No assessments yet.</td></tr>}
              {calc.exams.map(x => <tr key={x.e}><td>{x.e}</td><td className="num">{x.n}</td><td className="num">{pct(x.pct)}</td></tr>)}</tbody></table>
        </section>
      </div>
      <section className="card">
        <div className="card-head"><h2>Classes</h2></div>
        <div className="table-wrap"><table>
          <thead><tr><th>Class</th><th>Centre</th><th>Subject</th><th>Volunteer</th><th className="num">Students</th><th className="num">Attendance</th><th /></tr></thead>
          <tbody>{calc.byClass.length === 0 && <tr><td colSpan={7} className="muted">No classes yet.</td></tr>}
            {calc.byClass.map(({ c, pct: p }: any) => (
              <tr key={c.id}><td><b>{c.name}</b>{c.active ? '' : <small className="muted"> closed</small>}</td>
                <td>{o.allCentres.find(x => x.value === c.centre_id)?.label}</td><td>{c.subject}</td>
                <td>{a.lookups.volunteers.find(v => v.id === c.volunteer_id)?.full_name ?? ''}</td>
                <td className="num">{c.class_students?.[0]?.count ?? 0}</td><td className="num">{pct(p)}</td>
                <td className="row-actions"><Link className="link" to={`/attendance?class=${c.id}`}>Open</Link></td></tr>
            ))}</tbody>
        </table></div>
      </section>
    </>
  )
}
