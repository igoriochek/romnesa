import { useEffect, useMemo, useState, type ChangeEvent } from 'react'
import { errText, matchCompanies, saveSupplier, type CompanyMatch } from '../api'
import { downloadCsv } from '../csv'
import { CompaniesCard, PragmaProductsCard } from './PragmaSetupCards'
import { Badge, Card, Err, Field, Table, btnCls, fmtEur, ghostBtnCls, inputCls } from '../ui'

/**
 * Banko išrašo peržiūra (ISO 20022 XML: camt.053 / camt.052 / camt.054 - SEPA formatas, kurį duoda LT bankai).
 * Failas nuskaitomas tik naršyklėje - į serverį nesiunčiamas ir nesaugomas.
 * Rodoma: mokėjimo data, mokėjimo Nr., suma, mokėtojo / gavėjo įmonė, banko sąskaita, įmonės kodas, paskirtis,
 * pajamos ir išlaidos atskirai, suvestinė pagal įmones, eksportas į Excel.
 */

type Dir = 'in' | 'out'
interface BankRow {
  id: number
  date: string
  number: string
  dir: Dir
  /** banko mokestis (komisinis) - be mokėtojo / gavėjo */
  fee: boolean
  amount: number
  currency: string
  party: string
  iban: string
  code: string
  purpose: string
  invoice: string
}
interface Statement {
  file: string
  /** originalus XML (failui Pragmai paruošti) */
  xml: string
  account: string
  owner: string
  from: string
  to: string
  opening: number | null
  closing: number | null
  rows: BankRow[]
}

// ---- XML pagalbinės (vardų sritys ignoruojamos - camt versijos skiriasi) ----
const kids = (el: Element | null | undefined, name: string): Element[] =>
  el ? [...el.children].filter((c) => c.localName === name) : []
const kid = (el: Element | null | undefined, ...path: string[]): Element | null => {
  let cur: Element | null | undefined = el
  for (const n of path) { cur = kids(cur, n)[0]; if (!cur) return null }
  return cur ?? null
}
const txt = (el: Element | null | undefined, ...path: string[]) => (kid(el, ...path)?.textContent ?? '').trim()
const amountOf = (el: Element | null) => {
  const n = el ? parseFloat((el.textContent ?? '').trim()) : NaN
  return Number.isFinite(n) ? n : null
}

/** Šalies pavadinimas ir įmonės kodas (camt.053.001.02: Dbtr/Nm; .08+: Dbtr/Pty/Nm). Asmens kodai nerodomi. */
const partyOf = (p: Element | null) => {
  const base = kid(p, 'Pty') ?? p
  const name = txt(base, 'Nm')
  const org = kid(base, 'Id', 'OrgId')
  const code = txt(org, 'Othr', 'Id') || txt(org, 'AnyBIC') || txt(org, 'BICOrBEI')
  return { name, code, person: !!kid(base, 'Id', 'PrvtId') }
}
const ibanOf = (acct: Element | null) => txt(acct, 'Id', 'IBAN') || txt(acct, 'Id', 'Othr', 'Id')

/**
 * SF numeriai iš mokėjimo paskirties. Swedbank pavyzdžiai:
 * „Pagal PVM SĄSKAITĄ FAKTŪRĄ VID N.r.105730“, „VID105546(+)1281.46/SROM011087(+)126.28/…“,
 * „NR.LAEW 07740642“ - serija (2-6 didžiosios raidės) + numeris (≥4 skaitmenys).
 * Vienas mokėjimas gali dengti kelias sąskaitas - grąžinami visi numeriai.
 */
const SERIES_RE = /(?<![A-ZĄČĘĖĮŠŲŪŽ])([A-Z]{2,6})\s*(?:N\.?\s?R\.?\s*)?[-/]?\s*(\d{4,})(?!\d)/g
const NOT_SERIES = new Set(['LT', 'EUR', 'PVM', 'NR', 'SF', 'UAB', 'AB', 'MB', 'VSI', 'RL', 'IBAN'])
const NR_RE = /(?:S[AĄ]SK(?:AIT[AĄOS]+)?\.?(?:\s*FAKT[UŪ]R[AĄOS]+)?|INVOICE|S\.?F\.?)\s*(?:NR\.?|NO\.?|#)?\s*:?\s*([A-Z]{0,6}[-/]?\d{3,}[\w\-/]*)/
function invoiceOf(s: string): string {
  const up = s.toUpperCase()
  const out: string[] = []
  for (const m of up.matchAll(SERIES_RE)) {
    if (!NOT_SERIES.has(m[1])) out.push(m[1] + m[2])
  }
  if (!out.length) { const m = NR_RE.exec(up); if (m) out.push(m[1]) }
  return [...new Set(out)].join(', ')
}
const realRef = (s: string) => (s && s.toUpperCase() !== 'NOTPROVIDED' && s.toUpperCase() !== 'NONREF' ? s : '')

function parseCamt(xml: string, file: string): Statement[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error(`${file}: tai ne XML failas arba jis sugadintas.`)
  const stmts = [...doc.getElementsByTagNameNS('*', 'Stmt'), ...doc.getElementsByTagNameNS('*', 'Rpt'), ...doc.getElementsByTagNameNS('*', 'Ntfctn')]
  if (!stmts.length) throw new Error(`${file}: nerastas banko išrašas (laukiamas ISO 20022 camt.053 / camt.052 / camt.054 XML).`)

  let id = 0
  return stmts.map((st) => {
    const acct = kid(st, 'Acct')
    const bal = (code: string) => {
      const b = kids(st, 'Bal').find((x) => txt(x, 'Tp', 'CdOrPrtry', 'Cd') === code)
      if (!b) return null
      const v = amountOf(kid(b, 'Amt'))
      return v == null ? null : txt(b, 'CdtDbtInd') === 'DBIT' ? -v : v
    }
    const rows: BankRow[] = []
    for (const e of kids(st, 'Ntry')) {
      // tik įvykdytos operacijos (Sts = BOOK; naujesnėse versijose Sts/Cd - textContent tas pats)
      const sts = txt(e, 'Sts').toUpperCase()
      if (sts && sts !== 'BOOK' && sts !== 'BOOKED') continue
      const dir: Dir = txt(e, 'CdtDbtInd') === 'DBIT' ? 'out' : 'in'
      const date = (txt(e, 'BookgDt', 'Dt') || txt(e, 'BookgDt', 'DtTm') || txt(e, 'ValDt', 'Dt') || txt(e, 'ValDt', 'DtTm')).slice(0, 10)
      const entryAmt = amountOf(kid(e, 'Amt')) ?? 0
      const currency = kid(e, 'Amt')?.getAttribute('Ccy') ?? 'EUR'
      const txs = kids(kid(e, 'NtryDtls'), 'TxDtls')
      const list = txs.length ? txs : [null]
      for (const tx of list) {
        const rp = kid(tx, 'RltdPties')
        const party = partyOf(dir === 'in' ? kid(rp, 'Dbtr') : kid(rp, 'Cdtr'))
        const iban = ibanOf(dir === 'in' ? kid(rp, 'DbtrAcct') : kid(rp, 'CdtrAcct'))
        const ustrd = kids(kid(tx, 'RmtInf'), 'Ustrd').map((u) => (u.textContent ?? '').trim()).join(' ')
        const strdRef = txt(kid(tx, 'RmtInf'), 'Strd', 'CdtrRefInf', 'Ref')
        const purpose = [ustrd, strdRef && strdRef !== ustrd ? strdRef : ''].filter(Boolean).join(' · ') || txt(e, 'AddtlNtryInf')
        const txAmt = txs.length > 1 ? (amountOf(kid(tx, 'Amt')) ?? amountOf(kid(tx, 'AmtDtls', 'TxAmt', 'Amt'))) : null
        // banko mokestis: operacijos kodas CHRG (Swedbank „MP banko mokestis“), be mokėtojo / gavėjo
        const fee = !party.name && !party.person && (txt(e, 'BkTxCd', 'Domn', 'Fmly', 'SubFmlyCd') === 'CHRG' || /mokest|komis|fee|charge/i.test(purpose))
        rows.push({
          id: ++id,
          date,
          number: realRef(txt(tx, 'Refs', 'InstrId')) || realRef(txt(tx, 'Refs', 'EndToEndId')) || txt(e, 'AcctSvcrRef') || txt(tx, 'Refs', 'AcctSvcrRef'),
          dir,
          fee,
          amount: txAmt ?? entryAmt,
          currency,
          party: party.name || (party.person ? 'Fizinis asmuo' : fee ? 'Banko mokestis' : ''),
          iban,
          code: party.code,
          purpose,
          invoice: invoiceOf(`${purpose} ${strdRef}`),
        })
      }
    }
    return {
      file,
      xml,
      account: ibanOf(acct),
      owner: txt(acct, 'Ownr', 'Nm'),
      from: txt(st, 'FrToDt', 'FrDtTm').slice(0, 10),
      to: txt(st, 'FrToDt', 'ToDtTm').slice(0, 10),
      opening: bal('OPBD') ?? bal('PRCD'),
      // camt.052 (dienos ataskaita) turi tarpinį likutį ITBD vietoj galutinio CLBD
      closing: bal('CLBD') ?? bal('ITBD'),
      rows,
    }
  })
}

/**
 * Failas Pragmai (Pragmos SEPA importas skirtas išrašui camt.053):
 * - camt.052 (dienos ataskaita): BkToCstmrAcctRpt/Rpt -> BkToCstmrStmt/Stmt, ITBD/ITAV -> CLBD/CLAV,
 *   neįvykdytos (ne BOOK) operacijos pašalinamos;
 * - Pragma įmonę atpažįsta tik pagal įmonės kodą (Pragmos patikra 2026-11-27: be kodo įrašyta 0 dokumentų),
 *   todėl mokėtojams / gavėjams be kodo (pvz. Booking.com) įrašomas kodas iš Pragmos įmonių sąrašo
 *   (Dbtr|Cdtr/Id/OrgId/Othr/Id, kaip tai daro Swedbank). Kiti operacijų duomenys nekeičiami.
 */
function toCamt053(xml: string, codes: Record<string, string> = {}): { xml: string; added: number } {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const root = doc.documentElement
  const ns = root.namespaceURI ?? ''
  const is052 = /camt\.052/.test(ns)
  if (!is052 && !/camt\.053/.test(ns)) throw new Error('Failas Pragmai ruošiamas tik iš camt.052 arba camt.053 išrašo.')
  let added = 0
  for (const e of [...doc.getElementsByTagNameNS('*', 'Ntry')]) {
    const dbit = (kid(e, 'CdtDbtInd')?.textContent ?? '').trim() === 'DBIT'
    for (const tx of kids(kid(e, 'NtryDtls'), 'TxDtls')) {
      const party = kid(kid(tx, 'RltdPties'), dbit ? 'Cdtr' : 'Dbtr')
      if (!party) continue
      const base = kid(party, 'Pty') ?? party
      const name = (kid(base, 'Nm')?.textContent ?? '').trim()
      const code = codes[name]
      if (!name || !code || kid(base, 'Id')) continue
      const mk = (n: string, text?: string) => { const el = doc.createElementNS(ns, n); if (text != null) el.textContent = text; return el }
      const id = mk('Id'), org = mk('OrgId'), othr = mk('Othr'), sch = mk('SchmeNm')
      othr.appendChild(mk('Id', code)); sch.appendChild(mk('Cd', 'COID')); othr.appendChild(sch); org.appendChild(othr); id.appendChild(org)
      // schemos tvarka: Nm, PstlAdr, Id, CtryOfRes, CtctDtls
      const after = kid(base, 'PstlAdr') ?? kid(base, 'Nm')
      base.insertBefore(id, after ? after.nextSibling : base.firstChild)
      added++
    }
  }
  if (!is052) {
    let out = new XMLSerializer().serializeToString(doc)
    if (!out.startsWith('<?xml')) out = '<?xml version="1.0" encoding="UTF-8"?>' + out
    return { xml: out, added }
  }
  for (const e of [...doc.getElementsByTagNameNS('*', 'Ntry')]) {
    const sts = (kid(e, 'Sts')?.textContent ?? '').trim().toUpperCase()
    if (sts && sts !== 'BOOK' && sts !== 'BOOKED') e.parentNode?.removeChild(e)
  }
  for (const cd of [...doc.getElementsByTagNameNS('*', 'Cd')]) {
    if (cd.parentElement?.localName !== 'CdOrPrtry') continue
    const v = (cd.textContent ?? '').trim()
    if (v === 'ITBD') cd.textContent = 'CLBD'
    else if (v === 'ITAV') cd.textContent = 'CLAV'
  }
  let out = new XMLSerializer().serializeToString(doc)
  const tag = (from: string, to: string) => { out = out.replace(new RegExp(`<(/?)((?:\\w+:)?)${from}([\\s>])`, 'g'), `<$1$2${to}$3`) }
  out = out.replace(/camt\.052\.001\.(\d+)/g, 'camt.053.001.$1')
  tag('BkToCstmrAcctRpt', 'BkToCstmrStmt')
  tag('Rpt', 'Stmt')
  tag('AddtlRptInf', 'AddtlStmtInf')
  if (!out.startsWith('<?xml')) out = '<?xml version="1.0" encoding="UTF-8"?>' + out
  return { xml: out, added }
}

/** Siūloma Pragmos standartinė korespondencija (pagal „Romnesos“ atsakymus 2026-11-29). */
function suggestCorresp(r: BankRow): string {
  // pavadinimai tiksliai kaip Pragmoje (su dvigubais tarpais)
  if (r.fee) return 'Už Swedbank  banko paslaugas'
  if (r.dir === 'in') return '2.pirk. apmok. skola  ( Swed)'
  if (/MOKESČIŲ INSPEKCIJA|MOKESCIU INSPEKCIJA|\bVMI\b/i.test(r.party)) return 'Mokestis VMI – pagal mokestį (sąrašas žemiau)'
  if (/SODRA|SOCIALINIO DRAUDIMO/i.test(r.party)) return 'Soc. draudimas(per banką)'
  return '04. Apmokama tiekėjams HANSA-LTB'
}

const TAX_CORRESP: [string, string][] = [
  ['PVM mokestis', 'PVM mokestis (per banką)'], ['Pajamų mokestis', 'Pajamų mokestis(per banką)'], ['Gyventojų pajamų mokestis', 'Gyventojų pajamų mokestis'],
  ['Dividendų pajamų mokestis', 'Išmokėtų dividendų 20 % pajamų mokestis'], ['Sodra', 'Soc. draudimas(per banką)'], ['Sodra (užsieniečio)', 'Soc.draud.įmoka užsieniečio'],
  ['Nekilnojamojo turto mokestis', 'Mokėtinas nekilnojamojo turto mokestis'], ['Aplinkos teršimo mokestis', 'Mokestis už aplinkos teršimą'],
  ['Teršimas pakuotės atliekomis', 'Aplinkos teršimo pakuotės atliekomis mok'], ['Valstybės rinkliava (kelių)', 'Kelių mokestis (per banką)'],
  ['Valstybės rinkliava (užsieniečių įdarbinimas)', 'Valstybės rinkliava ( užsieniečių įdarb)'], ['Žyminis mokestis', 'Žyminis mokestis'],
]

function downloadText(fileName: string, text: string, type: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

const FILTERS = [
  { id: 'all', label: 'Visi' },
  { id: 'in', label: 'Pajamos (gauta)' },
  { id: 'out', label: 'Išlaidos (sumokėta)' },
] as const
type Filter = (typeof FILTERS)[number]['id']

export default function BankStatementPage() {
  const [stmts, setStmts] = useState<Statement[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])]
    e.target.value = ''
    if (!files.length) return
    setErr(null)
    try {
      const all: Statement[] = []
      for (const f of files) {
        if (f.size > 20 * 1024 * 1024) throw new Error(`${f.name}: failas per didelis (daugiau nei 20 MB).`)
        all.push(...parseCamt(await f.text(), f.name))
      }
      // eilučių id unikalūs per visus failus
      let id = 0
      all.forEach((s) => s.rows.forEach((r) => { r.id = ++id }))
      setStmts(all)
    } catch (e2) {
      setStmts([])
      setErr(e2 instanceof Error ? e2.message : String(e2))
    }
  }

  const allRows = useMemo(() => stmts.flatMap((s) => s.rows), [stmts])
  // mokėtojų / gavėjų be kodo paieška Pragmos įmonių sąraše (ir ranka įvestuose koduose)
  const [found, setFound] = useState<Record<string, CompanyMatch>>({})
  const [reload, setReload] = useState(0)
  useEffect(() => {
    const names = [...new Set(allRows.filter((r) => !r.fee && !r.code && r.party && r.party !== 'Fizinis asmuo').map((r) => r.party))]
    if (!names.length) { setFound({}); return }
    matchCompanies(names).then((res) => setFound(res.data)).catch(() => setFound({}))
  }, [allRows, reload])
  const codeOf = (r: BankRow) => r.code || found[r.party]?.code || ''
  const saveCode = async (name: string, code: string) => {
    setErr(null)
    try { await saveSupplier({ name, company_code: code.trim() || null }); setReload((x) => x + 1) } catch (e) { setErr(errText(e)) }
  }
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return allRows.filter((r) => (filter === 'all' || r.dir === filter)
      && (!needle || [r.party, r.code, r.iban, r.number, r.purpose, r.invoice].some((v) => v.toLowerCase().includes(needle))))
  }, [allRows, filter, q])

  const total = (d: Dir) => rows.filter((r) => r.dir === d).reduce((s, r) => s + r.amount, 0)
  const byCompany = useMemo(() => {
    const m = new Map<string, { id: string; party: string; code: string; inSum: number; outSum: number; count: number }>()
    for (const r of rows) {
      const key = r.code || r.party || r.iban || '—'
      const g = m.get(key) ?? { id: key, party: r.party || '—', code: r.code, inSum: 0, outSum: 0, count: 0 }
      if (r.dir === 'in') g.inSum += r.amount; else g.outSum += r.amount
      g.count++
      m.set(key, g)
    }
    return [...m.values()].sort((a, b) => b.inSum + b.outSum - (a.inSum + a.outSum))
  }, [rows])

  const noCode = allRows.filter((r) => !r.fee && !codeOf(r)).length
  const fromList = allRows.filter((r) => !r.fee && !r.code && codeOf(r)).length
  const fees = allRows.filter((r) => r.fee)

  // failas Pragmai: kiekvienas įkeltas failas konvertuojamas į camt.053
  const toPragma = () => {
    setErr(null)
    try {
      const seen = new Set<string>()
      for (const s of stmts) {
        if (seen.has(s.file)) continue
        seen.add(s.file)
        const codes = Object.fromEntries(Object.entries(found).filter(([, m]) => m.code).map(([n, m]) => [n, m.code as string]))
        const { xml } = toCamt053(s.xml, codes)
        const base = s.file.replace(/\.xml$/i, '')
        downloadText(`${base}_Pragmai_camt053.xml`, xml, 'application/xml')
      }
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
  }

  const toExcel = () => downloadCsv(`Banko_israsas_${stmts[0]?.from || ''}_${stmts[0]?.to || ''}`,
    ['Mokėjimo data', 'Mokėjimo Nr.', 'Tipas', 'Suma', 'Valiuta', 'Įmonės pavadinimas', 'Banko sąskaita', 'Įmonės kodas', 'SF Nr. (iš paskirties)', 'Paskirtis', 'Siūloma korespondencija'],
    rows.map((r) => [r.date, r.number, r.fee ? 'Banko mokestis' : r.dir === 'in' ? 'Pajamos' : 'Išlaidos', r.dir === 'in' ? r.amount : -r.amount, r.currency, r.party, r.iban, codeOf(r), r.invoice, r.purpose, suggestCorresp(r)]))

  return (
    <div className="grid gap-6">
      <Card title="Banko išrašas" icon="doc"
        actions={allRows.length > 0 && (
          <span className="no-print flex gap-2">
            <button type="button" className={btnCls} onClick={toPragma} title="Išrašas camt.053 formatu Pragmos SEPA importui">Failas Pragmai</button>
            <button type="button" className={ghostBtnCls} onClick={toExcel}>Excel</button>
          </span>
        )}>
        <div className="no-print grid gap-4 md:grid-cols-[1fr_auto_1fr] md:items-end">
          <Field label="Banko išrašo failas (XML, ISO 20022 / SEPA)">
            <input type="file" accept=".xml,text/xml,application/xml" multiple className={inputCls} onChange={onFile} />
          </Field>
          <div className="flex gap-1 rounded-lg bg-white p-1 ring-1 ring-stone-200">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" onClick={() => setFilter(f.id)}
                className={`rounded-md px-3 py-1.5 text-sm whitespace-nowrap ${filter === f.id ? 'bg-amber-100 font-semibold text-stone-900' : 'text-stone-600 hover:bg-stone-50'}`}>
                {f.label}
              </button>
            ))}
          </div>
          <Field label="Paieška (įmonė, kodas, sąskaita, Nr., paskirtis)">
            <input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} />
          </Field>
        </div>
        <Err msg={err} />
        <p className="no-print mt-3 text-xs text-stone-500">
          Failas nuskaitomas tik jūsų naršyklėje – į serverį nesiunčiamas ir nesaugomas. Swedbank internetinėje bankininkystėje išrašą
          išsaugokite ISO XML (camt.052) formatu; tinka ir camt.053.
        </p>

        {stmts.length > 0 && (
          <>
            {(noCode > 0 || fees.length > 0) && (
              <div className="mt-4 grid gap-1 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">
                {fromList > 0 && <span>✓ {fromList} operacijoms be kodo kodas rastas Pragmos įmonių sąraše – jis bus įrašytas į failą Pragmai.</span>}
                {noCode > 0 && <span>⚠ {noCode} operacij{noCode === 1 ? 'a' : 'os'} be įmonės kodo – Pragma jų neįrašys. Įveskite kodą lentelėje arba įkelkite Pragmos įmonių sąrašą.</span>}
                {fees.length > 0 && <span>Banko mokesčiai: {fees.length} vnt., {fmtEur(fees.reduce((t, r) => t + r.amount, 0))} € – Pragmoje jiems parenkama banko paslaugų korespondencija.</span>}
              </div>
            )}
            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              {stmts.map((s, i) => (
                <div key={i} className="rounded-lg bg-[#FAF9F7] px-4 py-3 text-sm ring-1 ring-stone-200 md:col-span-2">
                  <div className="font-semibold text-stone-900">{s.account || '—'} {s.owner && <span className="font-normal text-stone-500">· {s.owner}</span>}</div>
                  <div className="text-xs text-stone-500">{s.file} · {s.from || '?'} – {s.to || '?'} · operacijų {s.rows.length}</div>
                  {(s.opening != null || s.closing != null) && (
                    <div className="mt-1 text-xs text-stone-700">Likutis pradžioje <b>{fmtEur(s.opening)}</b> · pabaigoje <b>{fmtEur(s.closing)}</b></div>
                  )}
                </div>
              ))}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
              {[
                { label: 'Operacijų', value: String(rows.length) },
                { label: 'Gauta (pajamos), €', value: fmtEur(total('in')), cls: 'text-green-800' },
                { label: 'Sumokėta (išlaidos), €', value: fmtEur(total('out')), cls: 'text-red-800' },
                { label: 'Skirtumas, €', value: fmtEur(total('in') - total('out')) },
              ].map((t) => (
                <div key={t.label} className="rounded-lg bg-[#FAF9F7] px-4 py-3 ring-1 ring-stone-200">
                  <div className="text-xs font-medium uppercase tracking-wide text-stone-500">{t.label}</div>
                  <div className={`mt-1 text-xl font-bold tabular-nums ${t.cls ?? 'text-stone-900'}`}>{t.value}</div>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>

      {stmts.length > 0 && (
        <>
          <Card title={`Operacijos · ${FILTERS.find((f) => f.id === filter)?.label}`} icon="list">
            <Table
              rows={rows}
              empty="Operacijų nerasta"
              rowClass={(r) => (r.fee ? 'text-stone-500' : !codeOf(r) ? 'bg-amber-50/50' : '')}
              cols={[
                { header: 'Mokėjimo data', render: (r) => <span className="whitespace-nowrap">{r.date}</span> },
                { header: 'Mokėjimo Nr.', render: (r) => <span className="break-all text-xs">{r.number || '—'}</span> },
                { header: 'Tipas', align: 'center', render: (r) => (r.fee ? <Badge>Banko mokestis</Badge> : r.dir === 'in' ? <Badge tone="green">Pajamos</Badge> : <Badge>Išlaidos</Badge>) },
                { header: 'Suma', align: 'right', render: (r) => (
                  <b className={`whitespace-nowrap tabular-nums ${r.dir === 'in' ? 'text-green-800' : 'text-red-800'}`}>
                    {r.dir === 'in' ? '+' : '−'}{fmtEur(r.amount)} {r.currency !== 'EUR' ? r.currency : '€'}
                  </b>
                ) },
                { header: 'Įmonės pavadinimas', render: (r) => r.party || '—' },
                { header: 'Banko sąskaita', render: (r) => <span className="text-xs whitespace-nowrap">{r.iban || '—'}</span> },
                { header: 'Įmonės kodas', render: (r) => (r.fee ? '—' : r.code ? r.code : found[r.party]?.code
                  ? <span>{found[r.party].code}<span className="block text-xs text-blue-700">{found[r.party].source === 'manual' ? 'įvestas ranka' : 'iš Pragmos sąrašo'}</span></span>
                  : <input className="no-print w-28 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-xs" placeholder={found[r.party]?.source === 'ambiguous' ? 'keli – įveskite' : 'įveskite kodą'} maxLength={20}
                      onKeyDown={(e) => { if (e.key === 'Enter') saveCode(r.party, (e.target as HTMLInputElement).value) }} onBlur={(e) => e.target.value && saveCode(r.party, e.target.value)} />) },
                { header: 'SF Nr.', render: (r) => r.invoice || '—' },
                { header: 'Siūloma korespondencija', render: (r) => <span className="text-xs">{suggestCorresp(r)}</span> },
                { header: 'Paskirtis', render: (r) => <span className="text-xs [overflow-wrap:anywhere]">{r.purpose || '—'}</span> },
              ]}
            />
            <p className="mt-2 text-xs text-stone-500">
              Geltonai pažymėtos operacijos be įmonės kodo – Pragma jų automatiškai neatpažins (reikės parinkti įmonę rankiniu būdu).
              „SF Nr.“ paimamas iš mokėjimo paskirties, jei mokėtojas jį nurodė (vienas mokėjimas gali dengti kelias sąskaitas).
            </p>
          </Card>

          <Card title="Kaip įkelti į Pragmą" icon="info" className="no-print">
            <ol className="ml-5 list-decimal space-y-1.5 text-sm text-stone-700">
              <li>Paspauskite <b>„Failas Pragmai“</b> – atsisiųs išrašą camt.053 formatu. Mokėtojams be įmonės kodo (pvz. Booking.com, užsienio įmonės) į failą įrašomas kodas iš Pragmos įmonių sąrašo – <b>Pragma įrašo tik tas operacijas, kurių įmonę atpažįsta pagal kodą</b>.</li>
              <li>Pragmoje (vieną kartą): <b>Konfigūracija → Duomenų perdavimas</b>, lauke „Duomenų eksportas“ pasirinkite <b>SEPA</b>.</li>
              <li>Lange <b>„Kitos sąskaitų korespondencijos“</b> spauskite banko išrašo importo mygtuką, pažymėkite SEPA, nurodykite failą ir pasirinkite <b>„Banko pajamos“</b> (gauti pinigai). Išlaidoms tą patį failą importuokite dar kartą, pasirinkę <b>„Banko išlaidos“</b>.</li>
              <li>Lange „Banko duomenų sąrašas (SEPA)“ Pragma įmones atpažįsta pagal įmonės kodą. Parinkite standartinę korespondenciją (stulpelis „Siūloma korespondencija“): pajamoms <b>„2.pirk. apmok. skola ( Swed)“</b>, apmokėjimams tiekėjams <b>„04. Apmokama tiekėjams HANSA-LTB“</b>, banko mokesčiams <b>„Už Swedbank banko paslaugas“</b>, mokesčiams – pagal sąrašą žemiau.</li>
              <li>Pažymėkite eilutes ir spauskite mokėjimo dokumentų formavimo mygtuką <b>su skolų sudengimu</b> – gauti pinigai bus užskaityti su išrašytomis PVM sąskaitomis faktūromis (SF numeriai matomi lentelėje aukščiau).</li>
            </ol>
            <div className="mt-3">
              <p className="mb-1 text-xs font-semibold text-stone-700">Mokesčių korespondencijos (iš „Romnesos“ sąrašo):</p>
              <div className="grid gap-x-6 gap-y-0.5 text-xs text-stone-700 md:grid-cols-2">
                {TAX_CORRESP.map(([a, b]) => <span key={b}>{a} → <b>{b}</b></span>)}
              </div>
            </div>
            <p className="mt-2 text-xs text-stone-500">Jei Pragma vis tiek nurodo „Trūkstami duomenys“, patikrinkite, ar įmonė su tuo kodu yra Pragmos tiekėjų / pirkėjų sąraše.</p>
          </Card>

          <Card title="Suvestinė pagal įmones" icon="chart">
            <Table
              rows={byCompany}
              cols={[
                { header: 'Įmonė', render: (g) => g.party },
                { header: 'Įmonės kodas', render: (g) => g.code || found[g.party]?.code || '—' },
                { header: 'Operacijų', align: 'right', render: (g) => g.count },
                { header: 'Gauta, €', align: 'right', render: (g) => (g.inSum ? <span className="text-green-800 tabular-nums">{fmtEur(g.inSum)}</span> : '—') },
                { header: 'Sumokėta, €', align: 'right', render: (g) => (g.outSum ? <span className="text-red-800 tabular-nums">{fmtEur(g.outSum)}</span> : '—') },
              ]}
            />
          </Card>
        </>
      )}

      <CompaniesCard onChanged={() => setReload((x) => x + 1)} />
      <PragmaProductsCard key={reload} />
    </div>
  )
}
