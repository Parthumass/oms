import { useCallback, useEffect, useMemo, useState } from 'react'
import Crud from '../components/Crud'
import { Field, Modal, Tabs } from '../components/ui'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { fmtDate, friendly } from '../lib/util'
import { useTeams } from './Teams'

const DRIVE_HELP = 'Paste the Google Drive link. Keep the file in the Pratyagra Drive, shared as "Anyone with the link can view", with download, print and copy switched off for viewers.'

/** Requests waiting for the signed-in person to decide (subjects they look after). Shown next to Resources in the menu. */
export function useResourceAsks(enabled: boolean, userId?: string) {
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!enabled || !userId) return
    let stop = false
    // the database only returns my own requests and those of subjects I look after
    const run = () => supabase.from('resource_requests').select('id', { count: 'exact', head: true }).eq('status', 'Waiting').neq('requested_by', userId)
      .then(({ count }) => { if (!stop) setN(count ?? 0) })
    run(); const t = setInterval(run, 120000)
    return () => { stop = true; clearInterval(t) }
  }, [enabled, userId])
  return n
}

export default function Resources() {
  const a = useAuth()
  const me = a.profile?.id
  const [subjects, setSubjects] = useState<any[]>([])
  const [resources, setResources] = useState<any[]>([])
  const [folders, setFolders] = useState<any[]>([])
  const [folder, setFolder] = useState('')          // the folder that is open; '' is the top of the subject
  const [folderForm, setFolderForm] = useState<any | null>(null)
  const [links, setLinks] = useState<Record<string, any>>({})
  const [requests, setRequests] = useState<any[]>([])
  const [mine, setMine] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [subject, setSubject] = useState('')
  const [q, setQ] = useState('')
  const [only, setOnly] = useState<'all' | 'open' | 'locked'>('all')
  const [asking, setAsking] = useState<any | null>(null)
  const [editing, setEditing] = useState<any | null>(null)
  const [access, setAccess] = useState<any | null>(null)
  const [setup, setSetup] = useState(false)
  const [notes, setNotes] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    const [s, f, r, l, rq, m] = await Promise.all([
      supabase.from('resource_subjects').select('*').order('sort').order('name'),
      supabase.from('resource_folders').select('*').limit(5000),
      supabase.from('resources').select('*').order('title').limit(5000),
      supabase.from('resource_links').select('*').limit(5000),
      supabase.from('resource_requests').select('*').order('created_at', { ascending: false }).limit(5000),
      supabase.rpc('my_resource_subjects'),
    ])
    const bad = s.error ?? f.error ?? r.error ?? l.error ?? rq.error
    setErr(bad ? friendly(bad) : '')
    setSubjects(s.data ?? []); setResources(r.data ?? []); setRequests(rq.data ?? [])
    setFolders([...(f.data ?? [])].sort((x: any, y: any) => x.name.localeCompare(y.name, undefined, { numeric: true, sensitivity: 'base' })))
    setLinks(Object.fromEntries((l.data ?? []).map((x: any) => [x.resource_id, x])))
    setMine(new Set(((m.data ?? []) as any[]).map(x => (typeof x === 'string' ? x : x.my_resource_subjects))))
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  const tabs = useMemo(() => subjects.filter(s => s.active || a.isStaff), [subjects, a.isStaff])
  const current = tabs.find(s => s.id === subject) ?? tabs[0] ?? null
  const manages = (subjectId?: string) => !!subjectId && mine.has(subjectId)
  const iManage = current ? manages(current.id) : false
  const subjectName = (id: string) => subjects.find(s => s.id === id)?.name ?? ''
  const resById = useMemo(() => Object.fromEntries(resources.map(r => [r.id, r])), [resources])

  // folders: the one that is open, the way down to it, and what is inside
  const folderById = useMemo(() => Object.fromEntries(folders.map(f => [f.id, f])), [folders])
  const here = folder && folderById[folder]?.subject_id === current?.id ? folderById[folder] : null
  const pathOf = useCallback((id?: string | null) => {
    const out: any[] = []; const seen = new Set<string>()
    for (let f = id ? folderById[id] : null; f && !seen.has(f.id); f = f.parent_id ? folderById[f.parent_id] : null) { seen.add(f.id); out.unshift(f) }
    return out
  }, [folderById])
  const isHidden = (id?: string | null) => pathOf(id).some(f => f.hidden)
  const pathText = (id?: string | null) => pathOf(id).map(f => f.name).join(' / ')
  const subFolders = folders.filter(f => f.subject_id === current?.id && (f.parent_id ?? '') === (here?.id ?? ''))
  const below = (id: string) => { const ids = new Set([id]); let grew = true; while (grew) { grew = false; for (const f of folders) if (f.parent_id && ids.has(f.parent_id) && !ids.has(f.id)) { ids.add(f.id); grew = true } } return ids }
  const countBelow = (id: string) => { const ids = below(id); return resources.filter(r => r.folder_id && ids.has(r.folder_id)).length }
  const openSubject = (id: string) => { setSubject(id); setFolder('') }

  // my latest request for each resource
  const myReq = useMemo(() => {
    const m: Record<string, any> = {}
    for (const r of requests) if (r.requested_by === me && !m[r.resource_id]) m[r.resource_id] = r
    return m
  }, [requests, me])
  const canOpen = (r: any) => !!links[r.id]
  const approvedFor = (id: string) => requests.filter(r => r.resource_id === id && r.status === 'Approved')
  const toDecide = requests.filter(r => r.status === 'Waiting' && r.requested_by !== me && manages(resById[r.resource_id]?.subject_id))

  // searching or filtering looks through the whole subject; otherwise only what is in the open folder
  const searching = !!q.trim() || only !== 'all'
  const list = resources
    .filter(r => r.subject_id === current?.id)
    .filter(r => searching || (r.folder_id ?? '') === (here?.id ?? ''))
    .filter(r => only === 'all' || (only === 'open') === canOpen(r))
    .filter(r => { const s = q.trim().toLowerCase(); return !s || [r.title, r.level, r.description].some(x => (x ?? '').toLowerCase().includes(s)) })
  const countIn = (id: string) => resources.filter(r => r.subject_id === id).length

  const run = async (call: PromiseLike<{ error: any }>) => { setErr(''); const { error } = await call; if (error) setErr(friendly(error)); else load() }
  const decide = (r: any, ok: boolean) => run(supabase.rpc('decide_resource_request', { p_id: r.id, p_approve: ok, p_note: notes[r.id] || null }))
  const withdraw = (r: any) => run(supabase.rpc('withdraw_resource_request', { p_id: r.id }))
  const remove = (r: any) => {
    if (!window.confirm(`Delete "${r.title}"? Its links and every request for it are removed too. The files in Drive are not touched.`)) return
    run(supabase.from('resources').delete().eq('id', r.id))
  }

  const subjectFields: Field[] = [
    { key: 'name', label: 'Subject', required: true },
    { key: 'team_id', label: 'Team that looks after it', type: 'select', options: useTeams().map(t => ({ value: t.id, label: t.name })),
      help: 'Members of this team add the resources of this subject and approve requests for them. The board and admin team always can. Teams are made under Teams.' },
    { key: 'sort', label: 'Order', type: 'number', list: false, help: 'Lower numbers come first.' },
    { key: 'active', label: 'Shown', type: 'bool' },
  ]

  if (loading) return <><h1>Resources</h1><p className="muted">Loading…</p></>
  return (
    <>
      <div className="title-row">
        <h1>Resources</h1>
        {a.isStaff && <button className={setup ? 'on' : ''} aria-pressed={setup} onClick={() => setSetup(s => !s)}>{setup ? 'Done setting up' : 'Set up subjects'}</button>}
      </div>
      <div className="res-notice">
        <b>Protected teaching material.</b> Everything here belongs to Pratyagra Education Foundation. Pick a subject, open its folders, ask for the resource you need and say why.
        The curriculum team for that subject decides, and the Word and PDF copies open for you once it is approved. Please do not pass the links or files on to anyone else.
      </div>
      {err && <p className="error">{err}</p>}

      {setup && a.isStaff && (
        <Crud title="Subjects" table="resource_subjects" fields={subjectFields} order={{ col: 'sort' }} canAdd canEdit canDelete addLabel="Add subject"
          defaults={{ active: true, sort: subjects.length + 1 }} onChanged={load}
          hint="One tab per subject. Choose the team that looks after each one. A subject that still has resources cannot be deleted; untick Shown to hide it." />
      )}

      {toDecide.length > 0 && (
        <section className="card">
          <div className="card-head"><h2>Requests waiting for you <span className="count">{toDecide.length}</span></h2></div>
          <p className="muted hint">Approving opens the Word and PDF copies of that one resource for that person. You can take access back later under Access.</p>
          <div className="table-wrap"><table>
            <thead><tr><th>Resource</th><th>Subject</th><th>Asked by</th><th>Why they need it</th><th>Asked on</th><th /></tr></thead>
            <tbody>{toDecide.map(r => (
              <tr key={r.id}>
                <td><b>{resById[r.resource_id]?.title}</b></td><td>{subjectName(resById[r.resource_id]?.subject_id)}</td>
                <td>{r.requester_name}</td><td className="res-reason">{r.reason}</td><td>{fmtDate(r.created_at.slice(0, 10))}</td>
                <td className="row-actions">
                  <input className="mini" placeholder="Note (optional)" aria-label="Note" value={notes[r.id] ?? ''} onChange={e => setNotes(n => ({ ...n, [r.id]: e.target.value }))} />
                  <button className="link" onClick={() => decide(r, true)}>Approve</button><button className="link danger-link" onClick={() => decide(r, false)}>Decline</button>
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        </section>
      )}

      {tabs.length === 0 ? <p className="card pad muted">No subjects yet.{a.isStaff ? ' Use Set up subjects to add the first one.' : ''}</p> : (<>
        {tabs.length <= 6
          ? <Tabs tabs={tabs.map(s => s.name)} value={current?.name ?? ''} onChange={n => openSubject(tabs.find(s => s.name === n)?.id ?? '')} />
          : <div className="row page-actions"><label htmlFor="res_subject"><b>Subject</b></label>
              <select id="res_subject" value={current?.id ?? ''} onChange={e => openSubject(e.target.value)}>{tabs.map(s => <option key={s.id} value={s.id}>{s.name} ({countIn(s.id)})</option>)}</select></div>}
        {current && (
          <section className="card">
            <div className="card-head wrap">
              <h2>{current.name} <span className="count">{countIn(current.id)}</span>{!current.active && <small className="muted"> hidden</small>}</h2>
              <div className="row wrap">
                <div className="seg" role="group" aria-label="Which resources">
                  <button className={only === 'all' ? 'on' : ''} onClick={() => setOnly('all')}>All</button>
                  <button className={only === 'open' ? 'on' : ''} onClick={() => setOnly('open')}>Open to me</button>
                  <button className={only === 'locked' ? 'on' : ''} onClick={() => setOnly('locked')}>Locked</button>
                </div>
                <input className="search" placeholder="Search" value={q} onChange={e => setQ(e.target.value)} aria-label="Search resources" />
                {iManage && <button onClick={() => setFolderForm({ subject_id: current.id, parent_id: here?.id ?? null, hidden: false })}>New folder</button>}
                {iManage && <button className="primary" onClick={() => setEditing({ subject_id: current.id, folder_id: here?.id ?? null })}>Add resource</button>}
              </div>
            </div>
            <nav className="res-crumbs" aria-label="Folder">
              {here ? <button className="link" onClick={() => setFolder('')}>{current.name}</button> : <b>{current.name}</b>}
              {pathOf(here?.id).map((f, i, all) => (
                <span key={f.id}><span className="sep" aria-hidden="true">›</span>{i === all.length - 1 ? <b>{f.name}</b> : <button className="link" onClick={() => setFolder(f.id)}>{f.name}</button>}</span>
              ))}
              {here && isHidden(here.id) && <span className="pill lock">Hidden folder</span>}
              {here && iManage && <button className="link" onClick={() => setFolderForm(here)}>Folder settings</button>}
            </nav>
            {iManage && <p className="muted hint">You look after {current.name}: you can add folders and resources here and decide who may open them. A hidden folder is only seen by your team and by people you give one of its resources to.{a.isStaff && !current.team_id ? ' No team has been chosen for this subject yet, so only the board and admin team can do this. Use Set up subjects.' : ''}</p>}
            {!searching && subFolders.length > 0 && (
              <div className="res-folders">
                {subFolders.map(f => { const n = countBelow(f.id); return (
                  <div key={f.id} className={'res-folder' + (isHidden(f.id) ? ' hidden-folder' : '')}>
                    <button className="res-folder-open" onClick={() => setFolder(f.id)}>
                      <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path fill="currentColor" d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2z" /></svg>
                      <span className="res-folder-name">{f.name}</span>
                      <small>{n === 1 ? '1 resource' : `${n} resources`}{f.hidden ? ' · Hidden' : ''}</small>
                    </button>
                    {iManage && <button className="link" onClick={() => setFolderForm(f)} aria-label={`Settings for folder ${f.name}`}>Settings</button>}
                  </div>
                ) })}
              </div>
            )}
            {list.length === 0 ? <p className="muted pad">{searching ? 'Nothing matches.' : countIn(current.id) === 0 && subFolders.length === 0 ? `No ${current.name} resources have been added yet.` : subFolders.length ? 'No resources directly in this folder. Open a folder above.' : 'This folder is empty.'}</p> : (
              <div className="res-grid">
                {list.map(r => { const open = canOpen(r); const rq = myReq[r.id]; const boss = manages(r.subject_id); const n = approvedFor(r.id).length; return (
                  <article key={r.id} className={'res-card' + (open ? ' open' : rq?.status === 'Waiting' ? ' waiting' : '')}>
                    <div className="res-top">
                      <span className="res-formats">{r.has_word && <span className="fmt word">Word</span>}{r.has_pdf && <span className="fmt pdf">PDF</span>}</span>
                      {open ? <span className="pill good">Open to you</span> : rq?.status === 'Waiting' ? <span className="pill info">Waiting for approval</span> : <span className="pill lock">Locked</span>}
                    </div>
                    <h3>{r.title}</h3>
                    {searching && r.folder_id && <p className="res-path">In {pathText(r.folder_id)}</p>}
                    {boss && isHidden(r.folder_id) && <p className="res-path">Hidden: only your team and people given this resource can see it.</p>}
                    {r.level && <p className="res-level">{r.level}</p>}
                    {r.description && <p className="res-desc">{r.description}</p>}
                    {!open && rq && rq.status !== 'Waiting' && rq.status !== 'Approved' && (
                      <p className="res-note">{rq.status === 'Declined' ? 'Your request was declined' : 'Your access was removed'}{rq.decided_by_name ? ` by ${rq.decided_by_name}` : ''}{rq.decision_note ? `: ${rq.decision_note}` : '.'}</p>
                    )}
                    <div className="res-actions">
                      {open && links[r.id].word_link && <a className="btn primary" href={links[r.id].word_link} target="_blank" rel="noreferrer noopener">Open Word</a>}
                      {open && links[r.id].pdf_link && <a className="btn primary" href={links[r.id].pdf_link} target="_blank" rel="noreferrer noopener">Open PDF</a>}
                      {!open && !rq && <button className="primary" onClick={() => setAsking(r)}>Request access</button>}
                      {!open && rq?.status === 'Waiting' && <button onClick={() => withdraw(rq)}>Withdraw request</button>}
                      {!open && rq && rq.status !== 'Waiting' && <button className="primary" onClick={() => setAsking(r)}>Ask again</button>}
                    </div>
                    {boss && (
                      <div className="res-manage">
                        <button className="link" onClick={() => setAccess(r)}>Access ({n})</button>
                        <button className="link" onClick={() => setEditing({ ...r, word_link: links[r.id]?.word_link ?? '', pdf_link: links[r.id]?.pdf_link ?? '' })}>Edit</button>
                        <button className="link danger-link" onClick={() => remove(r)}>Delete</button>
                      </div>
                    )}
                  </article>
                ) })}
              </div>
            )}
          </section>
        )}
      </>)}

      {asking && <AskModal resource={asking} subject={subjectName(asking.subject_id)} onClose={() => setAsking(null)} onSaved={() => { setAsking(null); load() }} />}
      {editing && <ResourceForm row={editing} subjects={subjects.filter(s => manages(s.id))} folders={folders} pathText={pathText} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
      {folderForm && <FolderForm row={folderForm} subject={subjectName(folderForm.subject_id)} folders={folders.filter(f => f.subject_id === folderForm.subject_id)} pathText={pathText}
        blocked={folderForm.id ? below(folderForm.id) : new Set<string>()}
        onClose={() => setFolderForm(null)} onSaved={gone => { if (gone && folder === folderForm.id) setFolder(folderForm.parent_id ?? ''); setFolderForm(null); load() }} />}
      {access && <AccessModal resource={access} requests={requests.filter(r => r.resource_id === access.id)} onClose={() => setAccess(null)} onChanged={load} />}
    </>
  )
}

/** Ask for one resource, saying why. */
function AskModal({ resource, subject, onClose, onSaved }: { resource: any; subject: string; onClose: () => void; onSaved: () => void }) {
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('')
    if (reason.trim().length < 3) return setErr('Say why you need this resource. A few words are enough.')
    setBusy(true)
    const { error } = await supabase.rpc('request_resource', { p_resource: resource.id, p_reason: reason })
    setBusy(false)
    if (error) setErr(friendly(error)); else onSaved()
  }
  return (
    <Modal title="Request access" onClose={onClose}>
      <form onSubmit={save}>
        <p><b>{resource.title}</b><small className="block muted">{[subject, resource.level].filter(Boolean).join(' · ')}</small></p>
        <div className="field"><label htmlFor="ask_reason">Why do you need this resource? <span className="req">*</span></label>
          <textarea id="ask_reason" rows={2} required value={reason} onChange={e => setReason(e.target.value)} placeholder="For example: Class 4 spoken English, SOS Bhopal" />
          <small>A few words are enough. The {subject} curriculum team reads this and decides, and you will see the answer on this page.</small></div>
        {err && <p className="error">{err}</p>}
        <div className="actions"><span className="grow" /><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Sending…' : 'Send request'}</button></div>
      </form>
    </Modal>
  )
}

/** Add or change a resource: its details and the two Drive links. */
function ResourceForm({ row, subjects, folders, pathText, onClose, onSaved }: { row: any; subjects: any[]; folders: any[]; pathText: (id?: string | null) => string; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState<any>({ title: '', level: '', description: '', word_link: '', pdf_link: '', ...row })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k: string, x: any) => setV((s: any) => ({ ...s, [k]: x }))
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('')
    if (!v.word_link.trim() && !v.pdf_link.trim()) return setErr('Add the Word link, the PDF link, or both.')
    setBusy(true)
    const { error } = await supabase.rpc('save_resource', { p_id: v.id ?? null, p_subject: v.subject_id, p_title: v.title, p_description: v.description || null, p_level: v.level || null, p_word: v.word_link || null, p_pdf: v.pdf_link || null, p_folder: v.folder_id || null })
    setBusy(false)
    if (error) setErr(friendly(error)); else onSaved()
  }
  const choices = folders.filter(f => f.subject_id === v.subject_id).map(f => ({ id: f.id, label: pathText(f.id) })).sort((x, y) => x.label.localeCompare(y.label, undefined, { numeric: true, sensitivity: 'base' }))
  return (
    <Modal title={v.id ? 'Edit resource' : 'Add resource'} onClose={onClose} wide>
      <form onSubmit={save}>
        <div className="form-grid">
          <div className="field"><label htmlFor="rs_subject">Subject <span className="req">*</span></label>
            <select id="rs_subject" required value={v.subject_id ?? ''} onChange={e => setV((s: any) => ({ ...s, subject_id: e.target.value, folder_id: null }))}>{subjects.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
          <div className="field"><label htmlFor="rs_folder">Folder</label>
            <select id="rs_folder" value={v.folder_id ?? ''} onChange={e => set('folder_id', e.target.value || null)}><option value="">Top of the subject (no folder)</option>{choices.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}</select></div>
          <div className="field span"><label htmlFor="rs_level">Who it is for</label><input id="rs_level" value={v.level ?? ''} placeholder="e.g. Classes 1 to 3" onChange={e => set('level', e.target.value)} /></div>
          <div className="field span"><label htmlFor="rs_title">Name <span className="req">*</span></label><input id="rs_title" required value={v.title} placeholder="e.g. Spoken English curriculum, Term 1" onChange={e => set('title', e.target.value)} /></div>
          <div className="field span"><label htmlFor="rs_desc">What it covers</label><textarea id="rs_desc" rows={2} value={v.description ?? ''} onChange={e => set('description', e.target.value)} />
            <small>Everyone can read the name and this description. Only the links below are protected.</small></div>
          <div className="field span"><label htmlFor="rs_word">Word copy (Drive link)</label><input id="rs_word" inputMode="url" placeholder="https://" value={v.word_link} onChange={e => set('word_link', e.target.value)} /></div>
          <div className="field span"><label htmlFor="rs_pdf">PDF copy (Drive link)</label><input id="rs_pdf" inputMode="url" placeholder="https://" value={v.pdf_link} onChange={e => set('pdf_link', e.target.value)} />
            <small>{DRIVE_HELP}</small></div>
        </div>
        {err && <p className="error">{err}</p>}
        <div className="actions"><span className="grow" /><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Modal>
  )
}

/** Add a folder, or rename, move, hide or delete one. */
function FolderForm({ row, subject, folders, pathText, blocked, onClose, onSaved }: { row: any; subject: string; folders: any[]; pathText: (id?: string | null) => string; blocked: Set<string>; onClose: () => void; onSaved: (gone?: boolean) => void }) {
  const [v, setV] = useState<any>({ name: '', hidden: false, parent_id: null, ...row })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  // a folder cannot go inside itself or inside one of its own folders
  const choices = folders.filter(f => !blocked.has(f.id)).map(f => ({ id: f.id, label: pathText(f.id) })).sort((x, y) => x.label.localeCompare(y.label, undefined, { numeric: true, sensitivity: 'base' }))
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true)
    const { error } = await supabase.rpc('save_resource_folder', { p_id: v.id ?? null, p_subject: v.subject_id, p_parent: v.parent_id || null, p_name: v.name, p_hidden: !!v.hidden })
    setBusy(false)
    if (error) setErr(friendly(error)); else onSaved()
  }
  const del = async () => {
    if (!window.confirm(`Delete the folder "${row.name}"?`)) return
    setErr(''); setBusy(true)
    const { error } = await supabase.rpc('delete_resource_folder', { p_id: v.id })
    setBusy(false)
    if (error) setErr(friendly(error)); else onSaved(true)
  }
  return (
    <Modal title={v.id ? 'Folder settings' : 'New folder'} onClose={onClose}>
      <form onSubmit={save}>
        <div className="field"><label htmlFor="fd_name">Folder name <span className="req">*</span></label>
          <input id="fd_name" required autoFocus value={v.name} placeholder="e.g. Class 6" onChange={e => setV((s: any) => ({ ...s, name: e.target.value }))} /></div>
        <div className="field"><label htmlFor="fd_parent">Inside</label>
          <select id="fd_parent" value={v.parent_id ?? ''} onChange={e => setV((s: any) => ({ ...s, parent_id: e.target.value || null }))}><option value="">{subject} (top)</option>{choices.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}</select></div>
        <label className="tick"><input type="checkbox" checked={!!v.hidden} onChange={e => setV((s: any) => ({ ...s, hidden: e.target.checked }))} /><span>Hidden folder</span></label>
        <p className="muted hint">A hidden folder, the folders inside it and its resources are shown only to the {subject} team, the board and admin team. Nobody else can tell it exists. If you give someone a resource from it, they see that one resource and the folders leading to it.</p>
        {err && <p className="error">{err}</p>}
        <div className="actions">{v.id && <button type="button" className="danger-link link" disabled={busy} onClick={del}>Delete folder</button>}<span className="grow" /><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Modal>
  )
}

/** One resource: give it to someone directly, and see everyone who has it or asked for it, with their reason and the history. */
function AccessModal({ resource, requests, onClose, onChanged }: { resource: any; requests: any[]; onClose: () => void; onChanged: () => void }) {
  const [err, setErr] = useState('')
  const [people, setPeople] = useState<any[]>([])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [q, setQ] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { supabase.rpc('resource_people').then(({ data }) => setPeople((data ?? []) as any[])) }, [])
  const run = async (call: PromiseLike<{ error: any }>) => { setErr(''); const { error } = await call; if (error) setErr(friendly(error)); else onChanged() }
  const pill = (s: string) => (s === 'Approved' ? 'good' : s === 'Waiting' ? 'info' : 'warn')
  const has = new Set(requests.filter(r => r.status === 'Approved').map(r => r.requested_by))
  const term = q.trim().toLowerCase()
  const choices = people.filter(x => !has.has(x.id)).filter(x => !term || `${x.name} ${x.code ?? ''}`.toLowerCase().includes(term))
  const toggle = (id: string) => setPicked(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const allShown = choices.length > 0 && choices.every(x => picked.has(x.id))
  const toggleAll = () => setPicked(s => { const n = new Set(s); for (const x of choices) { if (allShown) n.delete(x.id); else n.add(x.id) } return n })
  // one call per person; anyone who fails stays ticked so it can be tried again
  const give = async (e: React.FormEvent) => {
    e.preventDefault(); if (!picked.size) return
    setErr(''); setBusy(true)
    const left = new Set(picked); let bad = ''
    for (const id of picked) {
      const { error } = await supabase.rpc('give_resource', { p_resource: resource.id, p_person: id, p_note: note || null })
      if (error) bad = `${people.find(x => x.id === id)?.name ?? 'Someone'}: ${friendly(error)}`; else left.delete(id)
    }
    setBusy(false); setPicked(left); if (!left.size) { setNote(''); setQ('') }
    if (bad) setErr(bad)
    onChanged()
  }
  return (
    <Modal title={`Access: ${resource.title}`} onClose={onClose} wide>
      <form className="res-give" onSubmit={give}>
        <div className="res-give-head">
          <b>Give access without a request</b>
          <input className="search" placeholder="Search by name or ID" aria-label="Search people" value={q} onChange={e => setQ(e.target.value)} />
          <button type="button" className="link" onClick={toggleAll} disabled={choices.length === 0}>{allShown ? 'Untick all shown' : 'Tick all shown'}</button>
        </div>
        <div className="ticklist short" role="group" aria-label="People to give access to">
          {choices.length === 0 ? <p className="muted">{people.length ? (term ? 'No one matches.' : 'Everyone already has access.') : 'No one with a login yet.'}</p> : choices.map(x => (
            <label key={x.id} className="tick"><input type="checkbox" checked={picked.has(x.id)} onChange={() => toggle(x.id)} /><span>{x.name}</span><small>{x.code}</small></label>
          ))}
        </div>
        <div className="res-give-foot">
          <input placeholder="Note (optional)" aria-label="Note" value={note} onChange={e => setNote(e.target.value)} />
          <button className="primary" disabled={!picked.size || busy}>{busy ? 'Giving…' : picked.size > 1 ? `Give access to ${picked.size} people` : 'Give access'}</button>
        </div>
      </form>
      {err && <p className="error">{err}</p>}
      {requests.length === 0 ? <p className="muted">Nobody has this resource or has asked for it yet.</p> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Person</th><th>Reason</th><th>Status</th><th /></tr></thead>
          <tbody>{requests.map(r => (
            <tr key={r.id}>
              <td><b>{r.requester_name}</b><small className="block muted">asked {fmtDate(r.created_at.slice(0, 10))}</small></td>
              <td className="res-reason">{r.reason}</td>
              <td><span className={'pill ' + pill(r.status)}>{r.status}</span>{r.decided_by_name && <small className="block muted">{r.decided_by_name}{r.decision_note ? `: ${r.decision_note}` : ''}</small>}</td>
              <td className="row-actions">
                {r.status === 'Waiting' && <><button className="link" onClick={() => run(supabase.rpc('decide_resource_request', { p_id: r.id, p_approve: true, p_note: null }))}>Approve</button>
                  <button className="link danger-link" onClick={() => run(supabase.rpc('decide_resource_request', { p_id: r.id, p_approve: false, p_note: null }))}>Decline</button></>}
                {r.status === 'Approved' && <button className="link danger-link" onClick={() => { if (window.confirm(`Remove ${r.requester_name}'s access to this resource?`)) run(supabase.rpc('remove_resource_access', { p_id: r.id, p_note: null })) }}>Remove access</button>}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <p className="muted">Removing access hides the links in the portal. Someone who saved a link can still open it unless the file's sharing is changed in Drive.</p>
      <div className="actions"><span className="grow" /><button className="primary" onClick={onClose}>Done</button></div>
    </Modal>
  )
}
