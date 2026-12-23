import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { downloadCsv, fmtDate, friendly, today } from '../lib/util'
import { Modal } from './ui'

/**
 * Class feedback: someone observes a volunteer's class and fills in a form,
 * three times a year. Shown as a tab of the Tasks page.
 */
export const ROUNDS = ['Baseline', 'Midline', 'Endline']
const SCALE = ['Needs a lot of support', 'Developing', 'Good', 'Very good', 'Excellent']
const pill = (s: string) => (s === 'Shared' ? 'good' : s === 'Submitted' ? 'info' : 'todo')
const label = (s: string) => (s === 'Submitted' ? 'Handed in' : s === 'Shared' ? 'Shared with volunteer' : 'To do')
const score = (n?: number | null) => (n == null ? '–' : Number(n).toFixed(1))

export default function ClassFeedback({ onChanged }: { onChanged?: () => void }) {
  const a = useAuth()
  const me = a.profile!.id
  const myVol = a.profile!.volunteer_id
  // teachers of a subject I lead (curriculum teams), and whether I lead any subject at all
  const [led, setLed] = useState<any[]>([])
  const [leads, setLeads] = useState(false)
  useEffect(() => {
    if (a.isStaff) return
    supabase.rpc('subject_lead_volunteers').then(({ data }) => setLed((data ?? []) as any[]))
    supabase.rpc('my_resource_subjects').then(({ data }) => setLeads(((data ?? []) as any[]).length > 0))
  }, [a.isStaff])
  const canSetUp = a.canManage || leads
  const views = [
    ...(canSetUp ? ['Everything I manage'] : []),
    'For me to give',
    ...(myVol ? ['About my classes'] : []),
  ]
  const [view, setView] = useState(views[0])
  // the lead check arrives after the first draw: move a new lead to their main view once
  useEffect(() => { if (leads && !a.canManage) setView('Everything I manage') }, [leads, a.canManage])
  const [round, setRound] = useState('')
  const [rows, setRows] = useState<any[]>([])
  const [open, setOpen] = useState<any | null>(null)
  const [creating, setCreating] = useState(false)
  const [editingForm, setEditingForm] = useState(false)
  const [err, setErr] = useState('')

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('class_observations').select('*').order('created_at', { ascending: false }).limit(3000)
    setErr(error ? friendly(error) : ''); setRows(data ?? [])
    onChanged?.()
  }, [onChanged])
  useEffect(() => { load() }, [load])

  const shown = useMemo(() => rows
    .filter(r => (view === 'For me to give' ? r.observer === me : view === 'About my classes' ? r.volunteer_id === myVol && r.status === 'Shared' : true))
    .filter(r => !round || r.round === round), [rows, view, round, me, myVol])
  const late = (r: any) => r.due_date && r.due_date < today() && r.status === 'To do'
  const exportRows = () => downloadCsv('class-feedback', ['Volunteer', 'Round', 'Year', 'Observer', 'Peer', 'Class', 'Due', 'Observed on', 'Status', 'Average'],
    shown.map(r => [r.volunteer_name, r.round, r.cycle, r.observer_name, r.is_peer ? 'Yes' : 'No', r.class_name, r.due_date, r.observed_on, label(r.status), r.average]))

  return (
    <>
      <section className="card">
        <div className="card-head wrap">
          <h2>Class feedback <span className="count">{shown.length}</span></h2>
          <div className="row">
            {views.length > 1 && <select aria-label="Show" value={view} onChange={e => setView(e.target.value)}>{views.map(v => <option key={v}>{v}</option>)}</select>}
            <select aria-label="Round" value={round} onChange={e => setRound(e.target.value)}><option value="">All rounds</option>{ROUNDS.map(r => <option key={r}>{r}</option>)}</select>
            {canSetUp && <button onClick={exportRows}>Export</button>}
            {a.isStaff && <button onClick={() => setEditingForm(true)}>Edit the form</button>}
            {canSetUp && <button className="primary" onClick={() => setCreating(true)}>New class feedback</button>}
          </div>
        </div>
        <p className="muted hint">{view === 'For me to give'
          ? 'Classes you have been asked to observe. Open one, fill in the form after watching the class, then hand it in.'
          : view === 'About my classes' ? 'Feedback on your classes that your centre lead or the board has shared with you.'
          : 'Each volunteer\'s class is observed three times a year: Baseline, Midline and Endline. Do it yourself or ask another volunteer to observe. The volunteer sees the feedback only after you share it.' + (leads && !a.canManage ? ' You can set this up for the teachers of the subject your team looks after.' : '')}</p>
        {err && <p className="error">{err}</p>}
        <div className="table-wrap"><table>
          <thead><tr><th>Volunteer</th><th>Round</th><th>Observer</th><th>Class</th><th>Due</th><th>Status</th><th className="num">Average</th><th /></tr></thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={8} className="muted">{view === 'For me to give' ? 'Nothing to observe right now.' : view === 'About my classes' ? 'Nothing has been shared with you yet.' : 'No class feedback yet.'}</td></tr>}
            {shown.map(r => (
              <tr key={r.id}>
                <td><b>{r.volunteer_name}</b></td>
                <td>{r.round} {r.cycle}</td>
                <td>{r.observer === me ? 'Me' : r.observer_name}{r.is_peer && <> <span className="pill info">Peer</span></>}</td>
                <td>{r.class_name}</td>
                <td>{fmtDate(r.due_date)}{late(r) && <small className="late"> overdue</small>}</td>
                <td><span className={'pill ' + pill(r.status)}>{label(r.status)}</span></td>
                <td className="num">{r.status === 'To do' ? '' : score(r.average)}</td>
                <td className="row-actions"><button className="link" onClick={() => setOpen(r)}>{r.observer === me && r.status === 'To do' ? 'Fill in' : 'Open'}</button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </section>
      {creating && <ObservationForm led={led} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); load() }} />}
      {open && <ObservationDetail row={open} all={rows} led={led} onClose={() => { setOpen(null); load() }} />}
      {editingForm && <QuestionsEditor onClose={() => setEditingForm(false)} />}
    </>
  )
}

function who(p: any) { return `${p.full_name}${p.code ? ` (${p.code})` : ''}` }

/** Set up a new observation, or change one that has not been handed in yet. */
function ObservationForm({ row, led = [], onClose, onSaved }: { row?: any; led?: any[]; onClose: () => void; onSaved: () => void }) {
  const a = useAuth()
  const me = a.profile!.id
  // centre leads and the board: their volunteers. Curriculum teams: the teachers of their subject.
  const mine = a.canManage ? a.lookups.volunteers.filter(v => v.status !== 'Inactive' && (a.isStaff || v.centre_id === a.profile?.centre_id) && v.id !== a.profile?.volunteer_id) : []
  const volunteers = [...mine, ...led.filter(x => !mine.some(v => v.id === x.id))].sort((x, y) => x.full_name.localeCompare(y.full_name))
  const [v, setV] = useState<any>(row
    ? { volunteer_id: row.volunteer_id, round: row.round, cycle: row.cycle, observer: row.observer, class_name: row.class_name ?? '', due_date: row.due_date ?? '', note: row.note ?? '' }
    : { volunteer_id: '', round: 'Baseline', cycle: String(new Date().getFullYear()), observer: me, class_name: '', due_date: '', note: '' })
  const [byMe, setByMe] = useState(row ? row.observer === me : true)
  const [people, setPeople] = useState<any[]>([])
  const [classes, setClasses] = useState<string[]>([])
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k: string, x: any) => setV((s: any) => ({ ...s, [k]: x }))

  useEffect(() => { supabase.rpc('observer_choices').then(({ data }) => setPeople(data ?? [])) }, [])
  useEffect(() => {
    setClasses([])
    if (!v.volunteer_id) return
    Promise.all([
      supabase.from('classes').select('name').eq('volunteer_id', v.volunteer_id),
      supabase.from('class_teachers').select('classes(name)').eq('volunteer_id', v.volunteer_id),
    ]).then(([c, t]) => setClasses([...new Set([...(c.data ?? []).map((x: any) => x.name), ...(t.data ?? []).map((x: any) => x.classes?.name), ...(led.find(x => x.id === v.volunteer_id)?.classes ?? [])].filter(Boolean))].sort()))
  }, [v.volunteer_id])

  const term = q.trim().toLowerCase()
  const choices = people.filter(p => p.id !== me && p.volunteer_id !== v.volunteer_id)
    .filter(p => !term || `${who(p)} ${p.role} ${p.centre ?? ''}`.toLowerCase().includes(term))
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('')
    const observer = byMe ? me : v.observer
    if (!observer || (!byMe && observer === me)) return setErr('Choose who will observe the class.')
    setBusy(true)
    const res = row
      ? await supabase.rpc('edit_observation', { p_id: row.id, p_observer: observer, p_round: v.round, p_cycle: v.cycle, p_class_name: v.class_name, p_due: v.due_date || null, p_note: v.note })
      : await supabase.from('class_observations').insert({
          volunteer_id: v.volunteer_id, round: v.round, cycle: v.cycle.trim() || String(new Date().getFullYear()), observer, assigned_by: me,
          class_name: v.class_name.trim() || null, due_date: v.due_date || null, note: v.note.trim() || null,
        })
    setBusy(false)
    if (res.error) setErr(friendly(res.error)); else onSaved()
  }
  return (
    <Modal title={row ? 'Change class feedback' : 'New class feedback'} onClose={onClose} wide>
      <form onSubmit={save}>
        <div className="form-grid">
          <div className="field span"><label htmlFor="cf_vol">Whose class is observed</label>
            {row ? <input id="cf_vol" disabled value={row.volunteer_name} /> : (
              <select id="cf_vol" required value={v.volunteer_id} onChange={e => set('volunteer_id', e.target.value)}>
                <option value="">Select a volunteer…</option>
                {volunteers.map(x => <option key={x.id} value={x.id}>{x.full_name}{x.code ? ` (${x.code})` : ''}</option>)}</select>
            )}
            <small>{a.isStaff ? 'Any volunteer.' : a.canManage ? (led.length ? 'Volunteers of your centre, and teachers of the subject your team looks after.' : 'Volunteers of your centre.') : 'Teachers of the subject your team looks after: anyone who teaches an active class with that Subject.'}</small></div>
          <div className="field"><label htmlFor="cf_round">Round</label>
            <select id="cf_round" value={v.round} onChange={e => set('round', e.target.value)}>{ROUNDS.map(r => <option key={r}>{r}</option>)}</select></div>
          <div className="field"><label htmlFor="cf_cycle">Year</label><input id="cf_cycle" required maxLength={12} value={v.cycle} onChange={e => set('cycle', e.target.value)} /></div>
          <div className="field span"><label>Who observes</label>
            <div className="chips">
              <button type="button" className={'chip' + (byMe ? ' on' : '')} onClick={() => setByMe(true)}>I will observe</button>
              <button type="button" className={'chip' + (!byMe ? ' on' : '')} onClick={() => setByMe(false)}>Ask someone else</button>
            </div>
            {!byMe && <>
              <input className="top-gap" aria-label="Search observers" placeholder="Search by name, ID, role or centre" value={q} onChange={e => setQ(e.target.value)} />
              <div className="ticklist short" role="radiogroup" aria-label="Observer">
                {choices.length === 0 ? <p className="muted">{people.length ? 'No one matches.' : 'No one with a login to ask yet.'}</p> : choices.map(p => (
                  <label key={p.id} className="tick">
                    <input type="radio" name="cf_observer" checked={v.observer === p.id} onChange={() => set('observer', p.id)} />
                    <span>{who(p)}</span><small>{String(p.role).replace('_', ' ')}{p.centre ? ` · ${p.centre}` : ''}</small>
                  </label>
                ))}
              </div>
              <small>Pick another volunteer for a peer observation, or a centre lead or board member. They find it under Tasks and only they can fill in the form.</small>
            </>}</div>
          <div className="field"><label htmlFor="cf_class">Class to observe (optional)</label>
            <input id="cf_class" list="cf_classes" value={v.class_name} onChange={e => set('class_name', e.target.value)} />
            <datalist id="cf_classes">{classes.map(c => <option key={c} value={c} />)}</datalist></div>
          <div className="field"><label htmlFor="cf_due">Due date</label><input id="cf_due" type="date" value={v.due_date} onChange={e => set('due_date', e.target.value)} /></div>
          <div className="field span"><label htmlFor="cf_note">Note for the observer (optional)</label>
            <textarea id="cf_note" rows={2} placeholder="Class timing, Zoom room, anything to look out for" value={v.note} onChange={e => set('note', e.target.value)} /></div>
        </div>
        {err && <p className="error">{err}</p>}
        <div className="actions"><span className="grow" /><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{row ? 'Save' : byMe ? 'Create' : 'Ask them to observe'}</button></div>
      </form>
    </Modal>
  )
}

function ObservationDetail({ row: initial, all, led = [], onClose }: { row: any; all: any[]; led?: any[]; onClose: () => void }) {
  const a = useAuth()
  const me = a.profile!.id
  const [o, setO] = useState<any>(initial)
  const [questions, setQuestions] = useState<any[]>([])
  const [answers, setAnswers] = useState<Record<string, { rating?: number | null; comment?: string }>>({})
  const [saved, setSaved] = useState<any[]>([])
  const [date, setDate] = useState<string>(initial.observed_on ?? '')
  const [shareNote, setShareNote] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const centre = a.lookups.volunteers.find(v => v.id === o.volunteer_id)?.centre_id
  const manage = a.isStaff || (a.isLead && !!centre && centre === a.profile?.centre_id) || led.some(x => x.id === o.volunteer_id)
  const filling = o.observer === me && o.status === 'To do'

  const load = useCallback(async () => {
    const [r, q, ans] = await Promise.all([
      supabase.from('class_observations').select('*').eq('id', initial.id).maybeSingle(),
      supabase.from('class_feedback_questions').select('*').eq('active', true).order('position'),
      supabase.from('class_observation_answers').select('*').eq('observation_id', initial.id).order('position'),
    ])
    if (r.data) { setO(r.data); setDate(r.data.observed_on ?? '') }
    setQuestions(q.data ?? []); setSaved(ans.data ?? [])
    setAnswers(Object.fromEntries((ans.data ?? []).map((x: any) => [x.question_id, { rating: x.rating, comment: x.comment ?? '' }])))
  }, [initial.id])
  useEffect(() => { load() }, [load])

  const setA = (id: string, patch: any) => { setMsg(''); setAnswers(s => ({ ...s, [id]: { ...s[id], ...patch } })) }
  const save = async (submit: boolean) => {
    setErr(''); setMsg('')
    if (submit) {
      const left = questions.filter(q => q.kind === 'rating' && !answers[q.id]?.rating).length
      if (left) return setErr(`Please give a rating for every item (${left} left).`)
      if (!date) return setErr('Enter the date you observed the class.')
      if (!window.confirm('Hand in this feedback? You will not be able to change it afterwards.')) return
    }
    setBusy(submit ? 'Handing in…' : 'Saving…')
    const { error } = await supabase.rpc('save_observation', {
      p_id: o.id, p_observed_on: date || null, p_submit: submit,
      p_answers: questions.map(q => ({ question_id: q.id, rating: answers[q.id]?.rating ?? null, comment: answers[q.id]?.comment ?? '' })),
    })
    setBusy('')
    if (error) return setErr(friendly(error))
    if (submit) load(); else setMsg('Saved. You can come back and finish it later.')
  }
  const act = async (fn: string, args: any, confirm?: string) => {
    if (confirm && !window.confirm(confirm)) return
    setErr('')
    const { error } = await supabase.rpc(fn, args)
    if (error) setErr(friendly(error)); else { setShareNote(''); load() }
  }
  const remove = async () => {
    if (!window.confirm('Delete this class feedback and its answers? This cannot be undone.')) return
    const { error } = await supabase.from('class_observations').delete().eq('id', o.id)
    if (error) setErr(friendly(error)); else onClose()
  }

  // the same volunteer's other rounds, to see how they are progressing
  const history = all.filter(r => r.volunteer_id === o.volunteer_id && r.status !== 'To do' && r.average != null)
    .sort((x, y) => (x.cycle + ROUNDS.indexOf(x.round)).localeCompare(y.cycle + ROUNDS.indexOf(y.round)) || x.created_at.localeCompare(y.created_at))

  if (editing) return <ObservationForm row={o} led={led} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load() }} />
  return (
    <Modal title={`Class feedback: ${o.volunteer_name ?? ''}`} onClose={onClose} wide>
      <p className="task-meta">
        <span className={'pill ' + pill(o.status)}>{label(o.status)}</span>
        <span><b>{o.round} {o.cycle}</b></span>
        <span>Observer <b>{o.observer === me ? 'Me' : o.observer_name}</b>{o.is_peer && ' (peer)'}</span>
        {o.class_name && <span>Class <b>{o.class_name}</b></span>}
        {o.status === 'To do' && o.due_date && <span>Due <b>{fmtDate(o.due_date)}</b></span>}
        {o.status !== 'To do' && o.observed_on && <span>Observed on <b>{fmtDate(o.observed_on)}</b></span>}
        {o.status !== 'To do' && <span>Average <b>{score(o.average)} / 5</b></span>}
      </p>
      {o.note && (filling || manage) && <p className="task-details">{o.note}</p>}
      {o.status === 'Shared' && o.share_note && <p className="task-details"><b>{o.shared_by_name}:</b> {o.share_note}</p>}
      {history.length > 1 && (
        <p className="task-meta muted">Progress: {history.map((h, i) => <span key={h.id}>{i > 0 && '→ '}{h.round} {h.cycle} <b>{score(h.average)}</b>{h.is_peer ? ' (peer)' : ''}</span>)}</p>
      )}

      {filling ? (
        <>
          <div className="field cf-date"><label htmlFor="cf_on">Date you observed the class</label>
            <input id="cf_on" type="date" max={today()} value={date} onChange={e => { setMsg(''); setDate(e.target.value) }} /></div>
          <p className="muted">Rate each item from 1 to 5: {SCALE.map((s, i) => `${i + 1} ${s}`).join(' · ')}. A short comment helps the volunteer.</p>
          {questions.map(q => (
            <div key={q.id} className="cf-q">
              <div className="cf-q-head"><b>{q.label}</b>{q.help && <small className="muted">{q.help}</small>}</div>
              {q.kind === 'rating' && (
                <div className="chips" role="radiogroup" aria-label={q.label}>
                  {SCALE.map((s, i) => (
                    <button type="button" key={s} role="radio" aria-checked={answers[q.id]?.rating === i + 1} title={s}
                      className={'chip round' + (answers[q.id]?.rating === i + 1 ? ' on' : '')} onClick={() => setA(q.id, { rating: i + 1 })}>{i + 1}</button>
                  ))}
                  <small className="muted">{answers[q.id]?.rating ? SCALE[answers[q.id]!.rating! - 1] : ''}</small>
                </div>
              )}
              <textarea rows={q.kind === 'text' ? 3 : 1} aria-label={`${q.label} comment`} placeholder={q.kind === 'text' ? '' : 'Comment (optional)'}
                value={answers[q.id]?.comment ?? ''} onChange={e => setA(q.id, { comment: e.target.value })} />
            </div>
          ))}
        </>
      ) : o.status === 'To do' ? (
        <p className="muted">Waiting for {o.observer_name} to observe the class and fill in the form.</p>
      ) : (
        <div className="cf-read">
          {saved.map(x => (
            <div key={x.question_id} className="cf-q">
              <div className="cf-q-head"><b>{x.label}</b>{x.kind === 'rating' && <span className="pill info">{x.rating} / 5 · {SCALE[(x.rating ?? 1) - 1]}</span>}</div>
              {x.comment ? <p>{x.comment}</p> : x.kind === 'text' && <p className="muted">Nothing written.</p>}
            </div>
          ))}
        </div>
      )}
      {msg && <p className="yes">{msg}</p>}
      {err && <p className="error">{err}</p>}

      {manage && o.status === 'Submitted' && (
        <div className="field top-gap"><label htmlFor="cf_share">Share with {o.volunteer_name} (a note to go with it is optional)</label>
          <textarea id="cf_share" rows={2} value={shareNote} onChange={e => setShareNote(e.target.value)} />
          <small>Until you share it, the volunteer cannot see this feedback.</small></div>
      )}
      <div className="actions">
        {manage && <button className="danger" onClick={remove}>Delete</button>}
        {manage && o.status === 'To do' && <button onClick={() => setEditing(true)}>Change</button>}
        {manage && o.status !== 'To do' && <button onClick={() => act('reopen_observation', { p_id: o.id }, 'Send this back to the observer to fill in again?')}>Send back to observer</button>}
        {manage && o.status === 'Shared' && <button onClick={() => act('share_observation', { p_id: o.id, p_share: false })}>Stop sharing</button>}
        <span className="muted">{busy}</span><span className="grow" />
        {filling && <button disabled={!!busy} onClick={() => save(false)}>Save for later</button>}
        {filling && <button className="primary" disabled={!!busy} onClick={() => save(true)}>Hand in</button>}
        {manage && o.status === 'Submitted' && <button className="primary" onClick={() => act('share_observation', { p_id: o.id, p_note: shareNote })}>Share with volunteer</button>}
        <button onClick={onClose}>Close</button>
      </div>
    </Modal>
  )
}

/** Admin team and board: change the questions on the form. Feedback already handed in keeps the wording it was given under. */
function QuestionsEditor({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<any[]>([])
  const [err, setErr] = useState('')
  const [add, setAdd] = useState({ label: '', help: '', kind: 'rating' })
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('class_feedback_questions').select('*').order('active', { ascending: false }).order('position')
    setErr(error ? friendly(error) : ''); setRows(data ?? [])
  }, [])
  useEffect(() => { load() }, [load])
  const patch = async (id: string, p: any) => {
    const { error } = await supabase.from('class_feedback_questions').update(p).eq('id', id)
    if (error) setErr(friendly(error)); else load()
  }
  const edit = (id: string, k: string, x: string) => setRows(rs => rs.map(r => (r.id === id ? { ...r, [k]: x } : r)))
  const move = async (i: number, d: number) => {
    const live = rows.filter(r => r.active); const x = live[i], y = live[i + d]
    if (!x || !y) return
    await supabase.from('class_feedback_questions').update({ position: y.position }).eq('id', x.id)
    await patch(y.id, { position: x.position })
  }
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('')
    const position = Math.max(0, ...rows.map(r => r.position)) + 10
    const { error } = await supabase.from('class_feedback_questions').insert({ label: add.label.trim(), help: add.help.trim() || null, kind: add.kind, position })
    if (error) setErr(friendly(error)); else { setAdd({ label: '', help: '', kind: 'rating' }); load() }
  }
  const live = rows.filter(r => r.active)
  return (
    <Modal title="Class feedback form" onClose={onClose} wide>
      <p className="muted">These are the questions every observer answers. Changes apply to forms handed in from now on; feedback already handed in keeps its wording.</p>
      {rows.map(r => {
        const i = live.indexOf(r)
        return (
          <div key={r.id} className={'cf-q' + (r.active ? '' : ' off')}>
            <div className="row">
              <input aria-label="Question" value={r.label} onChange={e => edit(r.id, 'label', e.target.value)} onBlur={e => e.target.value.trim() && patch(r.id, { label: e.target.value.trim() })} />
              <span className="pill info">{r.kind === 'rating' ? 'Rating 1 to 5' : 'Written answer'}</span>
              {r.active && <><button type="button" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">↑</button>
                <button type="button" disabled={i === live.length - 1} onClick={() => move(i, 1)} aria-label="Move down">↓</button></>}
              <button type="button" onClick={() => patch(r.id, { active: !r.active })}>{r.active ? 'Remove' : 'Put back'}</button>
            </div>
            {r.active && <input aria-label="What to look for" placeholder="What to look for (optional)" value={r.help ?? ''} onChange={e => edit(r.id, 'help', e.target.value)} onBlur={e => patch(r.id, { help: e.target.value.trim() || null })} />}
          </div>
        )
      })}
      <form onSubmit={create} className="add-item">
        <div className="form-grid">
          <div className="field"><label htmlFor="cq_label">New question</label><input id="cq_label" required value={add.label} onChange={e => setAdd(s => ({ ...s, label: e.target.value }))} /></div>
          <div className="field"><label htmlFor="cq_kind">Answered with</label>
            <select id="cq_kind" value={add.kind} onChange={e => setAdd(s => ({ ...s, kind: e.target.value }))}><option value="rating">A rating from 1 to 5</option><option value="text">A written answer</option></select></div>
          <div className="field span"><label htmlFor="cq_help">What to look for (optional)</label><input id="cq_help" value={add.help} onChange={e => setAdd(s => ({ ...s, help: e.target.value }))} /></div>
        </div>
        <div className="actions"><span className="grow" /><button>Add question</button></div>
      </form>
      {err && <p className="error">{err}</p>}
      <div className="actions"><span className="grow" /><button onClick={onClose}>Close</button></div>
    </Modal>
  )
}
