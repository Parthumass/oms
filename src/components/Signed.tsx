import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import { fmtDate, LOGO, today } from '../lib/util'
import { Modal } from './ui'

export type Signers = { lead?: string[]; cpo?: string[]; coo?: string[]; ceo?: string[] }

/** Who signs: the leads of a centre (when one is given), and the CPO, COO and CEO from the titles on their logins. */
export function useSigners(centreIds: string[]) {
  const [signers, setSigners] = useState<Record<string, Signers>>({})
  const key = [...new Set(centreIds.filter(Boolean))].sort().join()
  useEffect(() => {
    let off = false
    const ids = key ? key.split(',') : ['']
    Promise.all(ids.map(async id => [id, (await supabase.rpc('report_card_signers', { p_centre: id || null })).data ?? {}] as const))
      .then(list => { if (!off) setSigners(Object.fromEntries(list)) })
    return () => { off = true }
  }, [key])
  return signers
}

/** One block per role. When a role has two people (two centre leads), their signatures sit next to each other over one line, with both names under it. */
export function SignatureRow({ slots }: { slots: { role: string; names?: string[] }[] }) {
  return (
    <footer className="rc-signs">
      {slots.map(s => { const names = s.names ?? []; return (
        <div className="rc-sign" key={s.role} style={{ flexGrow: Math.max(1, names.length) }}>
          <div className="rc-sig">{names.length ? names.map(n => <span key={n}><small>Signed by</small><i>{n}</i></span>) : '\u00a0'}</div>
          <b>{names.length ? names.join(' / ') : '\u00a0'}</b>{s.role}
        </div>
      ) })}
    </footer>
  )
}

/** A report on the Pratyagra letterhead, signed by the COO and the CEO, to print or save as PDF. */
export function PrintSheet({ title, facts, head, rows, note, onClose }: { title: string; facts: [string, string | undefined | null][]; head: string[]; rows: (string | number | null | undefined)[][]; note?: string; onClose: () => void }) {
  const s = useSigners([])['']
  const numeric = head.map((_, c) => rows.length > 0 && rows.every(r => r[c] == null || r[c] === '' || typeof r[c] === 'number' || /^[+-]?\d+(\.\d+)?%?$/.test(String(r[c]))))
  const sheet = (
    <article className="report-card sheet">
      <header>
        <img src={LOGO} alt="" />
        <div><h2>Pratyagra Education Foundation</h2><p>{title}</p></div>
      </header>
      <dl>
        {facts.filter(f => f[1]).map(f => <div key={f[0]}><dt>{f[0]}</dt><dd>{f[1]}</dd></div>)}
        <div><dt>Date</dt><dd>{fmtDate(today())}</dd></div>
      </dl>
      <table>
        <thead><tr>{head.map((h, c) => <th key={c} className={numeric[c] ? 'num' : undefined}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={head.length} className="muted">Nothing on record yet.</td></tr>}
          {rows.map((r, i) => <tr key={i}>{head.map((_, c) => <td key={c} className={numeric[c] ? 'num' : undefined}>{r[c] ?? ''}</td>)}</tr>)}
        </tbody>
      </table>
      {note && <p className="att">{note}</p>}
      <SignatureRow slots={[{ role: 'Chief Operating Officer', names: s?.coo }, { role: 'Chief Executive Officer', names: s?.ceo }]} />
    </article>
  )
  return (
    <Modal title={title} onClose={onClose} wide>
      <div className="actions no-top"><span className="muted">In the print window, choose "Save as PDF" to keep a file.</span><span className="grow" />
        <button className="primary" onClick={() => window.print()}>Print or save as PDF</button></div>
      <div className="cards-preview">{sheet}</div>
      {createPortal(<div className="print-area">{sheet}</div>, document.body)}
    </Modal>
  )
}
