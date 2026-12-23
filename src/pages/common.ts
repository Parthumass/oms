import { useMemo } from 'react'
import { useAuth } from '../lib/auth'
import type { Opt } from '../components/ui'

/** Dropdown options built from the shared lookups, scoped to the signed-in role. */
export function useOptions() {
  const a = useAuth()
  return useMemo(() => {
    const centres: Opt[] = a.lookups.centres
      .filter(c => !a.isLead || a.leadsCentre(c.id))
      .map(c => ({ value: c.id, label: c.name }))
    const allCentres: Opt[] = a.lookups.centres.map(c => ({ value: c.id, label: c.name }))
    const programs: Opt[] = a.lookups.programs.map(p => ({ value: p.id, label: p.name }))
    const partners: Opt[] = a.lookups.partners.map(p => ({ value: p.id, label: p.name }))
    const volunteers: Opt[] = a.lookups.volunteers
      .filter(v => v.status === 'Active')
      .map(v => ({ value: v.id, label: `${v.full_name} (${v.code})` }))
    const allVolunteers: Opt[] = a.lookups.volunteers.map(v => ({ value: v.id, label: `${v.full_name} (${v.code})` }))
    return { centres, allCentres, programs, partners, volunteers, allVolunteers, myCentre: a.isLead ? a.profile?.centre_id ?? null : null }
  }, [a.lookups, a.isLead, a.profile, a.myCentres.join()])
}
export const GENDERS = ['Female', 'Male', 'Other']
export const STATUS = ['Active', 'Inactive']
export const MODES = ['Online', 'Offline']

import { useEffect, useState, useSyncExternalStore } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'

/** The centre picked in any centre dropdown. Shared by every page and remembered on this device. '' = all centres. */
const CENTRE_KEY = 'pef.centre'
const centreListeners = new Set<() => void>()
let centreChoice = (() => { try { return localStorage.getItem(CENTRE_KEY) ?? '' } catch { return '' } })()
export function useCentreChoice(): [string, (id: string) => void] {
  const value = useSyncExternalStore(cb => { centreListeners.add(cb); return () => { centreListeners.delete(cb) } }, () => centreChoice)
  const set = (id: string) => {
    centreChoice = id
    try { if (id) localStorage.setItem(CENTRE_KEY, id); else localStorage.removeItem(CENTRE_KEY) } catch { /* private browsing */ }
    centreListeners.forEach(f => f())
  }
  return [value, set]
}

/** Centre dropdown for a list of rows that each have a centre_id: the centres found in the rows, and the picked one ('' = all). */
export function useCentreFilter(rows: any[]) {
  const a = useAuth()
  const [stored, setStored] = useCentreChoice()
  const centres: Opt[] = useMemo(() => a.lookups.centres.filter(c => rows.some(r => r.centre_id === c.id)).map(c => ({ value: c.id, label: c.name })), [a.lookups.centres, rows])
  const centreId = centres.length > 1 && centres.some(c => c.value === stored) ? stored : ''
  return { centres, centreId, setCentreId: setStored }
}

/** Classes the signed-in person may see, narrowed to the picked centre, plus the class picked in the URL (?class=). */
export function useClasses() {
  const a = useAuth()
  const [classes, setClasses] = useState<any[]>([])
  const [extra, setExtra] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [params, setParams] = useSearchParams()
  useEffect(() => {
    supabase.from('classes').select('*').order('name').limit(2000).then(({ data }) => { setClasses(data ?? []); setLoading(false) })
    supabase.from('class_teachers').select('class_id, volunteer_id').limit(5000).then(({ data }) => setExtra(data ?? []))
  }, [])
  const myVol = a.profile?.volunteer_id
  /** True when the signed-in person is a teacher of the class: its main volunteer or an extra teacher. */
  const isTeacher = (c: any) => !!c && !!myVol && (c.volunteer_id === myVol || extra.some(t => t.class_id === c.id && t.volunteer_id === myVol))
  /** Extra teachers of a class (volunteer ids). */
  const extraTeachers = (c: any) => extra.filter(t => t.class_id === c?.id).map(t => t.volunteer_id as string)
  const { centres, centreId: remembered, setCentreId: remember } = useCentreFilter(classes)
  const picked = classes.find(c => c.id === params.get('class')) ?? null
  // a link straight to a class in another centre wins over the remembered centre
  const centreId = picked && remembered && picked.centre_id !== remembered ? picked.centre_id as string : remembered
  // ...and becomes the remembered centre. Runs only when the class in the URL changes, never when the dropdown does.
  useEffect(() => { if (picked && remembered && picked.centre_id !== remembered) remember(picked.centre_id) }, [picked?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => (centreId ? classes.filter(c => c.centre_id === centreId) : classes), [classes, centreId])
  const classId = picked?.id || shown.find(c => c.active)?.id || shown[0]?.id || ''
  const cls = classes.find(c => c.id === classId) ?? null
  const setClassId = (id: string) => setParams(id ? { class: id } : {}, { replace: true })
  /** Pick a centre ('' = all centres). The class moves to one in that centre. */
  const setCentreId = (id: string) => {
    remember(id)
    if (!id || cls?.centre_id === id) return
    const pool = classes.filter(c => c.centre_id === id)
    setClassId((pool.find(c => c.active) ?? pool[0])?.id ?? '')
  }
  return { classes: shown, allClasses: classes, classId, cls, setClassId, centres, centreId, setCentreId, loading, isTeacher, extraTeachers }
}
