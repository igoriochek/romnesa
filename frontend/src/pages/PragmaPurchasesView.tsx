import { useEffect, useMemo, useState } from 'react'
import { errText, getPragmaPurchases, getSuppliers, saveSupplier, setBatchPrice, type PragmaDoc, type PragmaLine, type PragmaPurchases, type SupplierCode } from '../api'
import { CompaniesCard, NomNrCard, pragmaItem, unitNorm } from './PragmaSetupCards'
import { PRAGMA_PURCHASE_CORRESP, PRAGMA_WAREHOUSES } from '../pragmaRef'
import { Badge, Card, Err, Field, Table, btnCls, fmtEur, inputCls, todayIso } from '../ui'

/**
 * Pirkimų (žaliavų ir pakuočių gavimų) eksportas į „Pragma 3.2“ - standartinis įkėlimo formatas:
 * 2 failai (dokumentai ir dokumentų prekės), TAB skirtukas, Windows-1257 koduotė, CRLF, datos YYYY.MM.DD.
 * Viena tiekėjo sąskaita = vienas pajamavimo dokumentas (tipas 1). Įmonė atpažįstama pagal įmonės kodą,
 * prekė - pagal Pragmos Nom. Nr., sandėlis ir standartinė korespondencija - pagal pavadinimą Pragmoje.
 */

// ---- Windows-1257 (Baltic) koduotė: ASCII + lietuviškos raidės ir dažniausi simboliai ----
const CP1257: Record<string, number> = {
  '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '–': 0x96, '—': 0x97,
  'Ą': 0xC0, 'Į': 0xC1, 'Ā': 0xC2, 'Ć': 0xC3, 'Ä': 0xC4, 'Å': 0xC5, 'Ę': 0xC6, 'Ē': 0xC7, 'Č': 0xC8, 'É': 0xC9, 'Ź': 0xCA, 'Ė': 0xCB,
  'Ģ': 0xCC, 'Ķ': 0xCD, 'Ī': 0xCE, 'Ļ': 0xCF, 'Š': 0xD0, 'Ń': 0xD1, 'Ņ': 0xD2, 'Ó': 0xD3, 'Ō': 0xD4, 'Õ': 0xD5, 'Ö': 0xD6, '×': 0xD7,
  'Ų': 0xD8, 'Ł': 0xD9, 'Ś': 0xDA, 'Ū': 0xDB, 'Ü': 0xDC, 'Ż': 0xDD, 'Ž': 0xDE, 'ß': 0xDF,
  'ą': 0xE0, 'į': 0xE1, 'ā': 0xE2, 'ć': 0xE3, 'ä': 0xE4, 'å': 0xE5, 'ę': 0xE6, 'ē': 0xE7, 'č': 0xE8, 'é': 0xE9, 'ź': 0xEA, 'ė': 0xEB,
  'ģ': 0xEC, 'ķ': 0xED, 'ī': 0xEE, 'ļ': 0xEF, 'š': 0xF0, 'ń': 0xF1, 'ņ': 0xF2, 'ó': 0xF3, 'ō': 0xF4, 'õ': 0xF5, 'ö': 0xF6, '÷': 0xF7,
  'ų': 0xF8, 'ł': 0xF9, 'ś': 0xFA, 'ū': 0xFB, 'ü': 0xFC, 'ż': 0xFD, 'ž': 0xFE, '°': 0xB0, '±': 0xB1, '«': 0xAB, '»': 0xBB,
}
function encode1257(text: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(text.length))
  let i = 0
  for (const ch of text) { const c = ch.charCodeAt(0); out[i++] = c < 0x80 ? c : (CP1257[ch] ?? 0x3F) }
  return out.slice(0, i)
}
function downloadBytes(name: string, bytes: Uint8Array<ArrayBuffer>) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'text/plain' }))
  a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

const SETTINGS_KEY = 'romnesa_pragma_export_v2'
interface Settings { warehouse: string; corresp: string; vatRate: string; vatCode: string; decimal: ',' | '.'; packaging: boolean; onlyReady: boolean }
const DEFAULTS: Settings = {
  warehouse: 'Ignalinos sandėlys', corresp: 'Lt-pirkt. prekės trump. skolon', vatRate: '21', vatCode: 'PVM1', decimal: '.', packaging: true, onlyReady: true,
}
const loadSettings = (): Settings => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') } } catch { return DEFAULTS }
}

const monthBounds = (m: string) => {
  const [y, mo] = m.split('-').map(Number)
  return { from: `${m}-01`, to: `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}` }
}
const pDate = (iso: string) => iso.slice(0, 10).replace(/-/g, '.')
const clean = (s: string | null | undefined) => (s ?? '').replace(/[\t\r\n]+/g, ' ').trim()
// apvalinimas iki centų „pusė į viršų“ (kaip serveryje), atsparus slankiojo kablelio paklaidai
const r2 = (n: number) => Math.round(n * 100 + 1e-7) / 100

/**
 * Eilutė Pragmos matu: jei matai skiriasi ir įvestas koeficientas – kiekis × koef., kaina ÷ koef.
 * (suma be PVM nepasikeičia, išskyrus centų apvalinimą).
 */
function pragmaQty(l: PragmaLine) {
  const it = pragmaItem(l.code)
  if (it && l.factor && unitNorm(it.unit) !== unitNorm(l.unit)) {
    return { qty: Math.round(l.qty * l.factor * 1000) / 1000, price: l.price == null ? null : Math.round(l.price / l.factor * 10000) / 10000, unit: it.unit, converted: true }
  }
  return { qty: l.qty, price: l.price, unit: l.unit, converted: false }
}

/** Visi dokumento įspėjimai: serverio + mato vieneto neatitikimas su Pragmos preke (be koeficiento). */
function docWarnings(doc: PragmaDoc): string[] {
  const w = [...doc.warnings]
  for (const l of doc.lines) {
    const it = pragmaItem(l.code)
    if (it && !l.factor && unitNorm(it.unit) !== unitNorm(l.unit)) w.push(`„${l.name}“: Pragmoje matas „${it.unit}“, sistemoje „${l.unit}“ – įveskite koeficientą Nom. Nr. kortelėje`)
  }
  return [...new Set(w)]
}
// visos Pragmos pirkimų standartinės korespondencijos (dažniausios – pirmos)
const MAIN_CORRESP = ['Lt-pirkt. prekės trump. skolon', 'val.-pirkt.prekės trump. skolon', 'Lt-pirkt. paslaugos trump. skolon']
export const CORRESP_OPTIONS = [...MAIN_CORRESP, ...PRAGMA_PURCHASE_CORRESP.filter((c) => !MAIN_CORRESP.includes(c))]

/** Pragmos failų turinys (dokumentai ir prekės). */
function buildFiles(docs: PragmaDoc[], st: Settings) {
  const rate = Number(st.vatRate) || 0
  const num = (n: number, d: number) => n.toFixed(d).replace('.', st.decimal)
  const docLines: string[] = []
  const itemLines: string[] = []
  docs.forEach((doc, i) => {
    const id = i + 1
    let net = 0, vat = 0
    for (const l of doc.lines) {
      const pq = pragmaQty(l)
      const price = pq.price ?? 0
      const lineNet = r2(pq.qty * price)
      const lineVat = r2(lineNet * rate / 100)
      net += lineNet; vat += lineVat
      // 1 ID, 2 Nom. Nr., 3 kiekis, 4 kaina be PVM, 5 PVM %, 6 PVM suma, 7 nuolaida, 8 pridėtinės, 9-11 valiuta,
      // 12-15 sąskaitos (tuščia - pagal korespondenciją), 16 PVM kodas (i.SAF), 17 pastaba
      itemLines.push([id, clean(l.code), num(pq.qty, 3), num(price, 4), num(rate, 2), num(lineVat, 2), num(0, 2), num(0, 2),
        num(0, 2), num(0, 2), num(0, 2), '', '', '', '', clean(st.vatCode), clean(`${l.name ?? ''} (${l.batch_number})`)].join('\t'))
    }
    net = r2(net); vat = r2(vat)
    // 1 ID, 2 tipas (1 - pajamavimas), 3 normalus (1), 4 sąsk. data, 5 paj. data, 6 dok. Nr., 7 įmonės kodas, 8 rezervuotas,
    // 9 sandėlis, 10 korespondencija, 11 valiuta (tuščia - EUR), 12 kursas, 13 pastaba, 14 suma su PVM, 15 valiuta,
    // 16 PVM, 17 PVM valiuta, 18 prekių suma be PVM, 19 valiuta, 20 transportas, 21 muitas, 22 kitos, 23 projektas, 24 FR0564, 25 apmokėti iki
    docLines.push([id, 1, 1, pDate(doc.date), pDate(doc.date), clean(doc.invoice), clean(doc.company_code), '',
      clean(st.warehouse), clean(doc.correspondence || st.corresp), '', num(0, 2), clean(`Iš apskaitos sistemos: ${doc.supplier}`),
      num(net + vat, 2), num(0, 2), num(vat, 2), num(0, 2), num(net, 2), num(0, 2), num(0, 2), num(0, 2), num(0, 2), '', '', ''].join('\t'))
  })
  return { docs: docLines.join('\r\n') + '\r\n', items: itemLines.join('\r\n') + '\r\n' }
}

export default function PragmaPurchasesView() {
  const [month, setMonth] = useState(todayIso().slice(0, 7))
  const [range, setRange] = useState(monthBounds(todayIso().slice(0, 7)))
  const [st, setSt] = useState<Settings>(loadSettings)
  const [data, setData] = useState<PragmaPurchases | null>(null)
  const [suppliers, setSuppliers] = useState<SupplierCode[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const set = (p: Partial<Settings>) => { const n = { ...st, ...p }; setSt(n); try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(n)) } catch { /* nesvarbu */ } }
  const load = () => {
    setErr(null)
    getPragmaPurchases({ ...range, packaging: st.packaging ? 1 : 0 }).then((r) => setData(r.data)).catch((e) => setErr(errText(e)))
    getSuppliers().then((r) => setSuppliers(r.data)).catch(() => {})
  }
  useEffect(() => { load() }, [range.from, range.to, st.packaging]) // eslint-disable-line react-hooks/exhaustive-deps

  const docs = useMemo(() => data?.documents ?? [], [data])
  const ready = useMemo(() => docs.filter((d) => !docWarnings(d).length), [docs])
  const toExport = st.onlyReady ? ready : docs

  const saveCode = async (name: string, code: string) => {
    setErr(null)
    try { await saveSupplier({ name, company_code: code.trim() || null }); load() } catch (e) { setErr(errText(e)) }
  }
  const saveCorresp = async (name: string, correspondence: string) => {
    setErr(null)
    try { await saveSupplier({ name, correspondence: correspondence || null }); load() } catch (e) { setErr(errText(e)) }
  }
  const savePrice = async (l: PragmaLine, v: string) => {
    const n = v.trim() === '' ? null : Number(v.replace(',', '.'))
    if (n !== null && (!Number.isFinite(n) || n < 0)) { setErr('Neteisinga kaina.'); return }
    setErr(null)
    try { await setBatchPrice({ kind: l.kind, batch_id: l.batch_id, unit_cost_eur: n }); load() } catch (e) { setErr(errText(e)) }
  }

  const exportFiles = () => {
    setMsg(null)
    if (!toExport.length) { setErr('Nėra dokumentų eksportui.'); return }
    const f = buildFiles(toExport, st)
    const base = `Pragma_pirkimai_${range.from}_${range.to}`
    downloadBytes(`${base}_dokumentai.txt`, encode1257(f.docs))
    setTimeout(() => downloadBytes(`${base}_prekes.txt`, encode1257(f.items)), 400)
    setMsg(`Eksportuota dokumentų: ${toExport.length}${st.onlyReady && docs.length > ready.length ? ` (praleista su įspėjimais: ${docs.length - ready.length})` : ''}.`)
  }

  const missingCodes = suppliers.filter((s) => !s.company_code && !s.pragma_code)

  return (
    <div className="grid gap-6">
      <Card title="Pirkimų eksportas į Pragmą" icon="doc"
        actions={<button type="button" className={`${btnCls} no-print`} disabled={!toExport.length} onClick={exportFiles}>Atsisiųsti failus Pragmai</button>}>
        <div className="grid gap-4 md:grid-cols-3 xl:grid-cols-6">
          <Field label="Mėnuo"><input type="month" className={inputCls} value={month} onChange={(e) => { if (e.target.value) { setMonth(e.target.value); setRange(monthBounds(e.target.value)) } }} /></Field>
          <Field label="Gavimo data nuo"><input type="date" className={inputCls} value={range.from} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} /></Field>
          <Field label="iki"><input type="date" className={inputCls} value={range.to} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} /></Field>
          <Field label="Sandėlis Pragmoje">
            <select className={inputCls} value={st.warehouse} onChange={(e) => set({ warehouse: e.target.value })}>
              {PRAGMA_WAREHOUSES.filter((w) => w.active || w.name === st.warehouse).map((w) => <option key={w.name} value={w.name}>{w.name}</option>)}
              {!PRAGMA_WAREHOUSES.some((w) => w.name === st.warehouse) && <option value={st.warehouse}>{st.warehouse} (nėra Pragmoje)</option>}
            </select>
          </Field>
          <Field label="Standartinė korespondencija">
            <select className={inputCls} value={st.corresp} onChange={(e) => set({ corresp: e.target.value })}>
              {CORRESP_OPTIONS.map((c) => <option key={c} value={c}>{c}</option>)}
              {!CORRESP_OPTIONS.includes(st.corresp) && <option value={st.corresp}>{st.corresp} (nėra Pragmoje)</option>}
            </select>
          </Field>
          <div className="grid grid-cols-3 gap-2">
            <Field label="PVM %"><input type="number" min="0" max="100" className={inputCls} value={st.vatRate} onChange={(e) => set({ vatRate: e.target.value })} /></Field>
            <Field label="PVM kodas"><input className={inputCls} maxLength={6} value={st.vatCode} onChange={(e) => set({ vatCode: e.target.value })} /></Field>
            <Field label="Skyriklis">
              <select className={inputCls} value={st.decimal} onChange={(e) => set({ decimal: e.target.value as ',' | '.' })}>
                <option value=",">,</option><option value=".">.</option>
              </select>
            </Field>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-5 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={st.packaging} onChange={(e) => set({ packaging: e.target.checked })} /> Įtraukti pakuočių medžiagų gavimus</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={st.onlyReady} onChange={(e) => set({ onlyReady: e.target.checked })} /> Eksportuoti tik dokumentus be įspėjimų</label>
        </div>
        <Err msg={err} />
        {msg && <p className="mt-2 text-sm font-medium text-green-800">{msg}</p>}
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            { label: 'Dokumentų (sąskaitų)', value: String(docs.length) },
            { label: 'Paruošta eksportui', value: String(ready.length), cls: 'text-green-800' },
            { label: 'Su įspėjimais', value: String(docs.length - ready.length), cls: docs.length > ready.length ? 'text-amber-700' : '' },
            { label: 'Suma be PVM, €', value: fmtEur(docs.reduce((t, d) => t + d.net, 0)) },
          ].map((t) => (
            <div key={t.label} className="rounded-lg bg-[#FAF9F7] px-4 py-3 ring-1 ring-stone-200">
              <div className="text-xs font-medium uppercase tracking-wide text-stone-500">{t.label}</div>
              <div className={`mt-1 text-xl font-bold tabular-nums ${t.cls || 'text-stone-900'}`}>{t.value}</div>
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-stone-500">
          Failai: <b>…_dokumentai.txt</b> ir <b>…_prekes.txt</b> (Pragmos standartinis įkėlimo formatas, Windows-1257, TAB). Sandėlis ir korespondencija
          turi tiksliai sutapti su pavadinimais Pragmoje; dešimtainis skyriklis – su buhalterės kompiuterio Windows nustatymu.
          Žaliavų Nom. Nr. įvedamas skiltyje „Klasifikatoriai → Žaliavos“, pakuočių – „Pakuočių medžiagos“.
        </p>
      </Card>

      <Card title={`Pajamavimo dokumentai · ${range.from} – ${range.to}`} icon="list">
        <Table
          rows={docs.map((d, i) => ({ ...d, id: i + 1 }))}
          empty="Šiuo laikotarpiu gavimų su sąskaitos Nr. nėra"
          rowClass={(d) => (d.warnings.length ? 'bg-amber-50/60' : '')}
          cols={[
            { header: 'Data', render: (d) => <span className="whitespace-nowrap">{d.date}</span> },
            { header: 'Tiekėjas', render: (d) => <>{d.supplier}<span className="block text-xs text-stone-500">{d.company_code ? `kodas ${d.company_code}${d.code_source === 'pragma' ? ' (iš Pragmos sąrašo)' : ''}` : d.code_source === 'ambiguous' ? 'Pragmoje keli kodai – įveskite ranka' : 'kodas nenurodytas'}</span>{d.correspondence && <span className="block text-xs text-blue-700">{d.correspondence}</span>}</> },
            { header: 'Sąskaitos Nr.', render: (d) => <b>{d.invoice}</b> },
            { header: 'Prekės (Nom. Nr. · kiekis × kaina)', render: (d) => (
              <span className="grid gap-0.5 text-xs">
                {d.lines.map((l) => (
                  <span key={`${l.kind}${l.batch_id}`}>
                    <b className={l.code ? '' : 'text-amber-800'}>{l.code ?? '—'}</b> {l.name} · {l.qty.toLocaleString('lt-LT')} {l.unit}
                    {pragmaQty(l).converted && <span className="text-blue-700"> (Pragmai: {pragmaQty(l).qty.toLocaleString('lt-LT')} {pragmaQty(l).unit} × {pragmaQty(l).price?.toLocaleString('lt-LT', { maximumFractionDigits: 4 }) ?? '?'} €)</span>}
                    {' '}× {l.price == null && !l.locked
                      ? <input className="no-print w-24 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-right text-xs" inputMode="decimal" placeholder={`€/${l.unit}`} title="Įveskite kainą be PVM ir paspauskite Enter" onKeyDown={(e) => { if (e.key === 'Enter') savePrice(l, (e.target as HTMLInputElement).value) }} onBlur={(e) => e.target.value && savePrice(l, e.target.value)} />
                      : l.price == null ? <span className="text-amber-800">kaina?</span> : fmtEur(l.price)}
                  </span>
                ))}
              </span>
            ) },
            { header: 'Be PVM, €', align: 'right', render: (d) => <span className="tabular-nums">{fmtEur(d.net)}</span> },
            { header: 'Būsena', render: (d) => (docWarnings(d).length
              ? <span className="grid gap-0.5 text-xs text-amber-800">{docWarnings(d).map((w) => <span key={w}>⚠ {w}</span>)}</span>
              : <Badge tone="green">Paruošta</Badge>) },
          ]}
        />
        {!!data?.skipped.length && (
          <p className="mt-2 text-xs text-amber-800">
            Neįtraukta (be sąskaitos Nr. arba tiekėjo): {data.skipped.map((s) => `${s.batch_number} – ${s.reason}`).join('; ')}.
          </p>
        )}
      </Card>

      <Card title="Tiekėjų įmonių kodai" icon="user">
        {missingCodes.length > 0 && <p className="mb-3 text-sm text-amber-800">Įmonės kodas nenurodytas {missingCodes.length} tiekėj{missingCodes.length === 1 ? 'ui' : 'ams'} – be jo Pragma dokumento neįkels.</p>}
        <Table
          rows={suppliers.map((s, i) => ({ ...s, id: i + 1 }))}
          empty="Tiekėjų nėra"
          cols={[
            { header: 'Tiekėjas (kaip įrašyta gavimuose)', render: (s) => s.name },
            { header: 'Įmonės kodas (ranka)', render: (s) => (
              <input className={`${inputCls.replace('w-full', '')} w-40`} defaultValue={s.company_code ?? ''} maxLength={20} placeholder={s.pragma_code ?? 'pvz. 123456789'}
                onBlur={(e) => { if (e.target.value.trim() !== (s.company_code ?? '')) saveCode(s.name, e.target.value) }} />
            ) },
            { header: 'Rasta Pragmos sąraše', render: (s) => (s.pragma_code ? <span className="text-xs"><b>{s.pragma_code}</b> · {s.pragma_match}</span> : <span className="text-xs text-stone-400">—</span>) },
            { header: 'Standartinė korespondencija', render: (s) => (
              <select className={`${inputCls.replace('w-full', '')} w-64`} value={s.correspondence ?? ''} onChange={(e) => saveCorresp(s.name, e.target.value)}>
                <option value="">Numatytoji ({st.corresp})</option>
                {CORRESP_OPTIONS.filter((o) => o !== st.corresp).map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) },
          ]}
        />
        <p className="mt-2 text-xs text-stone-500">Kodas išsaugomas išėjus iš laukelio. Jei kodas rastas Pragmos sąraše, ranka įvesti nereikia. Korespondencija „val.-pirkt.…“ – tiekėjams, iš kurių perkama užsienio valiuta / iš užsienio.</p>
      </Card>

      <NomNrCard onChanged={load} />
      <CompaniesCard onChanged={load} />
    </div>
  )
}
