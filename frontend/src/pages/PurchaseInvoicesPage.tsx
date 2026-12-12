import { useEffect, useMemo, useState, type ChangeEvent } from 'react'
import {
  confirmPurchaseInvoice, deletePurchaseInvoice, errText, getInvoiceSummary, getPackagingMaterials, getPurchaseInvoice, getPurchaseInvoiceFile,
  getPurchaseInvoices, getRawMaterials, getWarehouses, lockPurchaseInvoice, lookupInvoiceSupplier, savePurchaseInvoice, unconfirmPurchaseInvoice,
  type InvoiceLineKind, type InvoiceSupplierSummary, type PackagingMaterial, type PurchaseInvoice, type PurchaseInvoiceLine, type RawMaterial, type Warehouse,
} from '../api'
import { downloadCsv } from '../csv'
import { compressImage, invoiceText, parseInvoice, parseNum } from '../invoiceOcr'
import { Badge, Card, Err, Field, Icon, Table, addBtnCls, btnCls, dangerBtnCls, fmtDate, fmtEur, ghostBtnCls, greenBtnCls, inputCls, todayIso } from '../ui'

/**
 * Pirkimo sąskaitos – pirkimai registruojami šioje programoje (ne Pragmoje):
 * įkeliamas skenas / PDF, tekstas atpažįstamas naršyklėje, duomenys patikrinami ir išsaugomi.
 * Patvirtinus žaliavų ir pakuočių eilutėms sukuriamos partijos (likučiai, savikaina, atsekamumas).
 */

const KINDS: Record<InvoiceLineKind, string> = { material: 'Žaliava', packaging: 'Pakuotė', service: 'Paslauga', other: 'Kita' }
const STATUS: Record<PurchaseInvoice['status'], string> = { draft: 'Juodraštis', confirmed: 'Patvirtinta' }
const SOURCE: Record<PurchaseInvoice['source'], string> = { manual: 'Įvesta ranka', scan: 'Iš skeno', import: 'Iš partijų' }
const r2 = (n: number) => Math.round(n * 100 + 1e-7) / 100
const monthBounds = (m: string) => {
  const [y, mo] = m.split('-').map(Number)
  return { from: `${m}-01`, to: `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}` }
}
const numOrNull = (s: string) => (s.trim() === '' ? null : parseNum(s))
const emptyLine = (): PurchaseInvoiceLine => ({
  kind: 'material', raw_material_id: null, packaging_material_id: null, supplier_item_code: null, description: '', qty: 0, unit: 'kg',
  qty_stock: null, unit_price: null, discount_pct: null, line_net: 0, vat_rate: 21, batch_number: null, expiry_date: null, warehouse_id: null,
})

export default function PurchaseInvoicesPage() {
  const [view, setView] = useState<'list' | 'summary'>('list')
  const [month, setMonth] = useState('')
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<PurchaseInvoice[]>([])
  const [open, setOpen] = useState<number | 'new' | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const period = month ? monthBounds(month) : { from: undefined, to: undefined }

  const load = () => getPurchaseInvoices({ ...period, status: status || undefined, q: q.trim() || undefined }).then((r) => setRows(r.data)).catch((e) => setErr(errText(e)))
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t) }, [month, status, q]) // eslint-disable-line react-hooks/exhaustive-deps

  const tot = rows.reduce((a, r) => ({ net: a.net + r.net, vat: a.vat + r.vat, gross: a.gross + r.gross }), { net: 0, vat: 0, gross: 0 })
  const drafts = rows.filter((r) => r.status === 'draft').length

  if (open !== null) return <InvoiceEditor id={open === 'new' ? null : open} onClose={() => { setOpen(null); load() }} onOpen={(id) => setOpen(id)} />

  const toExcel = () => downloadCsv(`Pirkimo_saskaitos_${month || 'visos'}`,
    ['Data', 'Tiekėjas', 'Įmonės kodas', 'PVM kodas', 'Sąskaitos Nr.', 'Apmokėti iki', 'Be PVM', 'PVM', 'Su PVM', 'Būsena', 'Šaltinis'],
    rows.map((r) => [r.invoice_date, r.supplier_name, r.supplier_code, r.supplier_vat, r.number, r.due_date, r.net, r.vat, r.gross, STATUS[r.status], SOURCE[r.source]]))

  return (
    <div className="grid gap-4">
      <div className="no-print flex flex-wrap items-end gap-3">
        <div className="flex gap-1 rounded-md border border-[#E5E0D8] bg-white p-1">
          {([['list', 'Sąskaitos'], ['summary', 'Suvestinė pagal tiekėją']] as const).map(([k, l]) => (
            <button key={k} type="button" onClick={() => setView(k)} className={`rounded px-3 py-1.5 text-sm ${view === k ? 'bg-[#F3EFE8] font-semibold text-stone-900' : 'text-stone-600 hover:bg-[#FAF9F7]'}`}>{l}</button>
          ))}
        </div>
        <Field label="Mėnuo"><input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} /></Field>
        {view === 'list' && <>
          <Field label="Būsena">
            <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Visos</option><option value="draft">Juodraščiai</option><option value="confirmed">Patvirtintos</option>
            </select>
          </Field>
          <Field label="Paieška"><input className={`${inputCls.replace('w-full', '')} w-64`} placeholder="Tiekėjas, Nr., kodas, prekė…" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
        </>}
        <span className="flex-1" />
        <button type="button" className={btnCls} onClick={() => setOpen('new')}>+ Nauja sąskaita</button>
      </div>
      <Err msg={err} />

      {view === 'summary' ? <SummaryView month={month} /> : (
        <Card title={`Pirkimo sąskaitos (${rows.length})`} icon="doc" actions={<button type="button" className={`${ghostBtnCls} no-print`} disabled={!rows.length} onClick={toExcel}>Excel</button>}>
          {drafts > 0 && <p className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Juodraščių: <b className="tabular-nums">{drafts}</b>. Jie likučių nekeičia – atidarykite, patikrinkite pagal dokumentą ir spauskite „Patvirtinti ir pajamuoti“.</p>}
          <Table
            rows={rows}
            empty="Sąskaitų nėra"
            rowClass={(r) => (r.status === 'draft' ? 'bg-amber-50/60 cursor-pointer' : 'cursor-pointer')}
            cols={[
              { header: 'Data', render: (r) => <span className="whitespace-nowrap">{fmtDate(r.invoice_date)}</span> },
              { header: 'Tiekėjas', render: (r) => <button type="button" className="text-left hover:underline" onClick={() => setOpen(r.id)}><span className="font-medium text-stone-900">{r.supplier_name}</span>{r.supplier_code && <span className="block text-xs font-normal text-stone-500 tabular-nums">Įm. k. {r.supplier_code}</span>}</button> },
              { header: 'Sąskaitos Nr.', render: (r) => <button type="button" className="tabular-nums text-amber-800 hover:underline" onClick={() => setOpen(r.id)}>{r.number}</button> },
              { header: 'Eil.', align: 'right', render: (r) => r.lines_count ?? '—' },
              { header: 'Be PVM, €', align: 'right', render: (r) => <span className="tabular-nums">{fmtEur(r.net)}</span> },
              { header: 'PVM, €', align: 'right', render: (r) => <span className="tabular-nums">{fmtEur(r.vat)}</span> },
              { header: 'Su PVM, €', align: 'right', render: (r) => <b className="tabular-nums">{fmtEur(r.gross)}</b> },
              { header: 'Apmokėti iki', render: (r) => <span className="whitespace-nowrap">{fmtDate(r.due_date)}</span> },
              { header: 'Būsena', align: 'center', render: (r) => <span className="grid justify-items-center gap-0.5"><Badge tone={r.status === 'confirmed' ? 'green' : 'yellow'}>{STATUS[r.status]}</Badge><span className="text-xs text-stone-500">{SOURCE[r.source]}{r.has_file ? ' · su failu' : ''}</span></span> },
            ]}
          />
          {rows.length > 0 && <p className="mt-3 flex flex-wrap justify-end gap-x-5 text-sm text-stone-500 tabular-nums"><span>Be PVM <b className="text-stone-900">{fmtEur(r2(tot.net))} €</b></span><span>PVM <b className="text-stone-900">{fmtEur(r2(tot.vat))} €</b></span><span>Su PVM <b className="text-stone-900">{fmtEur(r2(tot.gross))} €</b></span></p>}
        </Card>
      )}
    </div>
  )
}

function SummaryView({ month }: { month: string }) {
  const [rows, setRows] = useState<InvoiceSupplierSummary[]>([])
  const p = month ? monthBounds(month) : { from: '2000-01-01', to: '2100-12-31' }
  useEffect(() => { getInvoiceSummary(p.from, p.to).then((r) => setRows(r.data)).catch(() => {}) }, [p.from, p.to])
  return (
    <Card title={`Pirkimai pagal tiekėją${month ? ` · ${month}` : ''}`} icon="chart">
      <Table rows={rows.map((r) => ({ ...r, id: r.supplier_name }))} empty="Duomenų nėra" cols={[
        { header: 'Tiekėjas', render: (r) => <b>{r.supplier_name}</b> },
        { header: 'Sąskaitų', align: 'right', render: (r) => <>{r.invoices}{r.drafts > 0 && <span className="text-xs text-amber-700"> ({r.drafts} juodr.)</span>}</> },
        { header: 'Be PVM, €', align: 'right', render: (r) => fmtEur(+r.net) },
        { header: 'PVM, €', align: 'right', render: (r) => fmtEur(+r.vat) },
        { header: 'Su PVM, €', align: 'right', render: (r) => <b>{fmtEur(+r.gross)}</b> },
      ]} />
    </Card>
  )
}

// ================= Sąskaitos redaktorius =================

type Form = {
  supplier_name: string; supplier_code: string; supplier_vat: string; number: string; invoice_date: string; due_date: string
  net: string; vat: string; gross: string; notes: string
}
const toForm = (i?: PurchaseInvoice | null): Form => ({
  supplier_name: i?.supplier_name ?? '', supplier_code: i?.supplier_code ?? '', supplier_vat: i?.supplier_vat ?? '', number: i?.number ?? '',
  invoice_date: i?.invoice_date?.slice(0, 10) ?? todayIso(), due_date: i?.due_date?.slice(0, 10) ?? '',
  net: i ? String(i.net) : '', vat: i ? String(i.vat) : '', gross: i ? String(i.gross) : '', notes: i?.notes ?? '',
})

function InvoiceEditor({ id, onClose, onOpen }: { id: number | null; onClose: () => void; onOpen: (id: number) => void }) {
  const [inv, setInv] = useState<PurchaseInvoice | null>(null)
  const [f, setF] = useState<Form>(toForm())
  const [lines, setLines] = useState<PurchaseInvoiceLine[]>([])
  const [file, setFile] = useState<{ blob: Blob; name: string } | null>(null)
  const [preview, setPreview] = useState<{ url: string; pdf: boolean } | null>(null)
  const [zoom, setZoom] = useState(1)
  const [rotate, setRotate] = useState(0)
  const [ocr, setOcr] = useState<string>('')
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [raws, setRaws] = useState<RawMaterial[]>([])
  const [packs, setPacks] = useState<PackagingMaterial[]>([])
  const [whs, setWhs] = useState<Warehouse[]>([])
  const draft = !inv || inv.status === 'draft'
  const editable = draft && !inv?.is_locked

  useEffect(() => {
    getRawMaterials().then((r) => setRaws(r.data.data.filter((x) => x.is_active !== false))).catch(() => {})
    getPackagingMaterials().then((r) => setPacks(r.data.data.filter((x) => x.is_active !== false))).catch(() => {})
    getWarehouses().then((r) => setWhs(r.data.data)).catch(() => {})
  }, [])
  const apply = (i: PurchaseInvoice) => { setInv(i); setF(toForm(i)); setLines(i.lines ?? []); setOcr(i.ocr_text ?? '') }
  useEffect(() => {
    if (!id) return
    getPurchaseInvoice(id).then((r) => {
      apply(r.data)
      if (r.data.has_file) getPurchaseInvoiceFile(id).then((b) => setPreview({ url: URL.createObjectURL(b.data), pdf: (r.data.file_mime ?? '').includes('pdf') })).catch(() => {})
    }).catch((e) => setErr(errText(e)))
  }, [id])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url) }, [preview])

  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }))
  const setLine = (k: number, p: Partial<PurchaseInvoiceLine>) => setLines((ls) => ls.map((l, i) => {
    if (i !== k) return l
    const n = { ...l, ...p }
    // kiekis / kaina -> suma; kg -> sistemos kiekis
    if (('qty' in p || 'unit_price' in p) && !('line_net' in p) && n.unit_price != null) n.line_net = r2(n.qty * n.unit_price)
    if (('qty' in p || 'unit' in p) && (n.unit ?? '').toLowerCase() === 'kg' && n.kind === 'material') n.qty_stock = n.qty
    return n
  }))
  const linesNet = r2(lines.reduce((a, l) => a + (l.line_net || 0), 0))
  const linesVat = r2(lines.reduce((a, l) => a + r2((l.line_net || 0) * (l.vat_rate ?? 21) / 100), 0))
  const netDiff = f.net !== '' && lines.length ? r2(parseNum(f.net) - linesNet) : 0

  // ---- failo įkėlimas ir atpažinimas ----
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const fl = e.target.files?.[0]
    e.target.value = ''
    if (!fl) return
    setErr(null); setMsg(null)
    if (preview) URL.revokeObjectURL(preview.url)
    setPreview({ url: URL.createObjectURL(fl), pdf: fl.type === 'application/pdf' }); setZoom(1); setRotate(0)
    setFile(fl.type === 'application/pdf' ? { blob: fl, name: fl.name } : await compressImage(fl))
    await recognize(fl)
  }
  const recognize = async (src: Blob) => {
    try {
      setBusy('Ruošiamas atpažinimas…')
      const text = await invoiceText(src, (s, pct) => setBusy(pct != null ? `${s}: ${pct} %` : s))
      setOcr(text)
      const p = parseInvoice(text, raws, packs)
      // tiekėjas: tikrinami galimi kodai pagal žinomus tiekėjus ir Pragmos įmonių sąrašą
      let name = p.supplier_name_guess ?? ''
      for (const c of [...new Set([p.supplier_code, ...p.code_candidates].filter(Boolean) as string[])]) {
        const s = await lookupInvoiceSupplier({ code: c }).then((r) => r.data).catch(() => null)
        if (s?.name) { name = s.name; p.supplier_code = c; if (!p.supplier_vat && s.vat) p.supplier_vat = s.vat; break }
      }
      setF((x) => ({
        ...x,
        supplier_name: x.supplier_name || name, supplier_code: x.supplier_code || (p.supplier_code ?? ''), supplier_vat: x.supplier_vat || (p.supplier_vat ?? ''),
        number: x.number || (p.number ?? ''), invoice_date: p.invoice_date ?? x.invoice_date, due_date: x.due_date || (p.due_date ?? ''),
        net: p.net != null ? String(p.net) : x.net, vat: p.vat != null ? String(p.vat) : x.vat, gross: p.gross != null ? String(p.gross) : x.gross,
      }))
      if (p.lines.length && !lines.some((l) => l.description)) {
        setLines(p.lines.map((l) => ({ ...emptyLine(), ...l, unit_price: l.unit_price, vat_rate: 21 })))
      }
      const found = [p.supplier_code && 'tiekėjo kodas', p.number && 'numeris', p.invoice_date && 'data', p.gross != null && 'sumos', p.lines.length && `${p.lines.length} eil.`].filter(Boolean)
      setMsg(found.length ? `Atpažinta: ${found.join(', ')}. Patikrinkite pagal dokumentą ir papildykite trūkstamus laukus.` : 'Teksto atpažinti nepavyko. Įveskite duomenis ranka – failas lieka prisegtas.')
    } catch (e) {
      setErr(`Atpažinti nepavyko: ${errText(e)}. Duomenis galima įvesti ranka.`)
    } finally { setBusy(null) }
  }
  const reRecognize = async () => {
    if (file) return recognize(file.blob)
    if (inv?.has_file) { const b = await getPurchaseInvoiceFile(inv.id); return recognize(b.data) }
  }

  // ---- išsaugojimas ir veiksmai ----
  const payload = () => ({
    supplier_name: f.supplier_name.trim(), supplier_code: f.supplier_code.trim() || null, supplier_vat: f.supplier_vat.trim() || null,
    number: f.number.trim(), invoice_date: f.invoice_date, due_date: f.due_date || null,
    net: numOrNull(f.net), vat: numOrNull(f.vat), gross: numOrNull(f.gross), notes: f.notes.trim() || null,
    source: (file || inv?.source === 'scan' ? 'scan' : 'manual') as 'scan' | 'manual', ocr_text: ocr || null,
    lines: lines.filter((l) => l.description.trim()).map((l) => ({ ...l, description: l.description.trim() })),
  })
  const save = async (): Promise<PurchaseInvoice | null> => {
    setErr(null); setMsg(null); setBusy('Saugoma…')
    try {
      const data = inv && !draft ? { due_date: f.due_date || null, notes: f.notes.trim() || null, supplier_code: f.supplier_code.trim() || null, supplier_vat: f.supplier_vat.trim() || null } : payload()
      const r = await savePurchaseInvoice(data as never, file?.blob, file?.name, inv?.id)
      apply(r.data); setFile(null); setMsg('Išsaugota.')
      if (!inv) onOpen(r.data.id)
      return r.data
    } catch (e) { setErr(errText(e)); return null } finally { setBusy(null) }
  }
  const act = async (fn: () => Promise<{ data: PurchaseInvoice }>, ok: string) => {
    setErr(null); setMsg(null)
    try { const r = await fn(); apply(r.data); setMsg(ok) } catch (e) { setErr(errText(e)) }
  }
  const confirm = async () => {
    const saved = await save()
    if (saved) await act(() => confirmPurchaseInvoice(saved.id), 'Patvirtinta. Sukurtos žaliavų ir pakuočių partijos (žr. „Partijos“ ir „Pakavimas“).')
  }
  const remove = async () => {
    if (!inv || !window.confirm(`Ištrinti sąskaitą ${inv.number}?`)) return
    try { await deletePurchaseInvoice(inv.id); onClose() } catch (e) { setErr(errText(e)) }
  }

  const supplierBlur = async () => {
    if (!f.supplier_code.trim() || f.supplier_name.trim()) return
    const s = await lookupInvoiceSupplier({ code: f.supplier_code.trim() }).then((r) => r.data).catch(() => null)
    if (s?.name) set({ supplier_name: s.name, supplier_vat: f.supplier_vat || s.vat || '' })
  }
  const kgHint = useMemo(() => lines.some((l) => l.kind === 'material' && (l.unit ?? '').toLowerCase() !== 'kg' && !l.qty_stock), [lines])

  const isImg = !!preview && !preview.pdf
  const toolBtn = 'inline-flex h-7 min-w-7 items-center justify-center rounded px-1.5 text-[13px] text-stone-600 hover:bg-[#F3EFE8] hover:text-stone-900 disabled:opacity-40 disabled:hover:bg-transparent'
  const diffBad = Math.abs(netDiff) > 0.05
  const confirmedNote = inv?.status === 'confirmed'

  return (
    <div className="grid gap-4">
      <div className="no-print flex flex-wrap items-center gap-x-3 gap-y-2">
        <button type="button" className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-sm text-stone-600 hover:bg-white hover:text-stone-900" onClick={onClose}>← Sąskaitos</button>
        <span className="text-stone-300">/</span>
        <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-stone-900">
          {inv ? <>{inv.supplier_name} <span className="font-normal text-stone-500 tabular-nums">· {inv.number}</span></> : 'Nauja pirkimo sąskaita'}
        </h2>
        {inv && <Badge tone={inv.status === 'confirmed' ? 'green' : 'yellow'}>{STATUS[inv.status]}</Badge>}
        {inv?.is_locked && <Badge tone="stone">Įspajamota</Badge>}
        <span className="flex-1" />
        {busy && <span role="status" className="inline-flex items-center gap-2 text-sm text-stone-600"><span className="h-3 w-3 animate-spin rounded-full border-2 border-amber-600 border-t-transparent" />{busy}</span>}
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* ---- dokumentas ---- */}
        <section className="overflow-hidden rounded-lg border border-[#E5E0D8] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] xl:sticky xl:top-[88px]">
          <div className="flex flex-wrap items-center gap-1 border-b border-[#EEEAE3] px-2 py-1.5">
            <span className="px-1.5 text-[13px] font-semibold text-stone-800">Dokumentas</span>
            <span className="flex-1" />
            {preview && <>
              <button type="button" className={toolBtn} disabled={!isImg || zoom <= 1} onClick={() => setZoom((z) => Math.max(1, z - 0.25))} title="Mažinti" aria-label="Mažinti">−</button>
              <span className="w-11 text-center text-xs tabular-nums text-stone-500">{isImg ? `${Math.round(zoom * 100)} %` : '—'}</span>
              <button type="button" className={toolBtn} disabled={!isImg || zoom >= 3} onClick={() => setZoom((z) => Math.min(3, z + 0.25))} title="Didinti" aria-label="Didinti">+</button>
              <button type="button" className={toolBtn} disabled={!isImg} onClick={() => setRotate((r) => (r + 90) % 360)} title="Pasukti 90°">Pasukti</button>
              <span className="mx-1 h-4 w-px bg-[#E5E0D8]" />
            </>}
            {(preview || inv?.has_file) && editable && <button type="button" className={toolBtn} disabled={!!busy} onClick={reRecognize}>Atpažinti iš naujo</button>}
            {editable && (
              <label className={`${toolBtn} cursor-pointer font-medium text-amber-800`}>
                <input type="file" accept="image/*,application/pdf" className="hidden" onChange={onFile} />
                {preview ? 'Pakeisti failą' : 'Įkelti failą'}
              </label>
            )}
          </div>
          <div className="bg-[#F3F1EC]">
            {preview ? (
              preview.pdf
                ? <iframe title="Sąskaita" src={preview.url} className="block h-[calc(100vh-220px)] min-h-[480px] w-full" />
                : <div className="h-[calc(100vh-190px)] min-h-[480px] overflow-auto p-3">
                    <img src={preview.url} alt="Sąskaitos skenas" className="mx-auto block origin-center bg-white shadow-[0_1px_3px_rgba(0,0,0,0.12)] transition-transform"
                      style={{ width: `${zoom * 100}%`, maxWidth: 'none', transform: rotate ? `rotate(${rotate}deg)` : undefined }} />
                  </div>
            ) : editable ? (
              <label className="flex h-[360px] cursor-pointer flex-col items-center justify-center gap-1.5 px-6 text-center hover:bg-[#EFECE6]">
                <input type="file" accept="image/*,application/pdf" className="hidden" onChange={onFile} />
                <Icon name="doc" className="h-7 w-7 text-stone-400" />
                <span className="text-sm font-medium text-stone-800">Įkelkite skeną, nuotrauką arba PDF</span>
                <span className="text-xs text-stone-500">Tekstas atpažįstamas automatiškai. Telefonu galima fotografuoti.</span>
              </label>
            ) : <p className="py-16 text-center text-sm text-stone-500">Failas neprisegtas{inv?.source === 'import' ? ' – sąskaita sukurta iš anksčiau įvestų partijų' : ''}.</p>}
          </div>
          {ocr && <details className="border-t border-[#EEEAE3] px-3 py-2 text-xs"><summary className="cursor-pointer text-stone-500 hover:text-stone-800">Atpažintas tekstas</summary><pre className="mt-2 max-h-56 overflow-auto rounded border border-[#EEEAE3] bg-[#FAF9F7] p-2 whitespace-pre-wrap">{ocr}</pre></details>}
        </section>

        {/* ---- duomenys ---- */}
        <div className="grid gap-4">
          <Card title="Rekvizitai" icon="doc">
            <div className="grid gap-x-3 gap-y-3 md:grid-cols-6">
              <div className="md:col-span-6"><Field label="Tiekėjas" required><input className={inputCls} maxLength={150} disabled={!editable} value={f.supplier_name} onChange={(e) => set({ supplier_name: e.target.value })} /></Field></div>
              <div className="md:col-span-3"><Field label="Įmonės kodas"><input className={`${inputCls} tabular-nums`} maxLength={20} value={f.supplier_code} disabled={!!inv?.is_locked} onChange={(e) => set({ supplier_code: e.target.value })} onBlur={supplierBlur} placeholder="tiekėjas užpildomas pagal kodą" /></Field></div>
              <div className="md:col-span-3"><Field label="PVM mokėtojo kodas"><input className={`${inputCls} tabular-nums`} maxLength={20} value={f.supplier_vat} disabled={!!inv?.is_locked} onChange={(e) => set({ supplier_vat: e.target.value })} /></Field></div>
              <div className="md:col-span-2"><Field label="Serija ir Nr." required><input className={`${inputCls} tabular-nums`} maxLength={60} disabled={!editable} value={f.number} onChange={(e) => set({ number: e.target.value })} /></Field></div>
              <div className="md:col-span-2"><Field label="Sąskaitos data" required><input type="date" className={inputCls} disabled={!editable} value={f.invoice_date} onChange={(e) => set({ invoice_date: e.target.value })} /></Field></div>
              <div className="md:col-span-2"><Field label="Apmokėti iki"><input type="date" className={inputCls} disabled={!!inv?.is_locked} value={f.due_date} onChange={(e) => set({ due_date: e.target.value })} /></Field></div>
            </div>
            <div className="mt-4 grid gap-3 border-t border-[#F0ECE6] pt-4 md:grid-cols-3">
              <Field label="Suma be PVM, €"><input className={inputCls} inputMode="decimal" disabled={!editable} value={f.net} onChange={(e) => set({ net: e.target.value })} /></Field>
              <Field label="PVM, €"><input className={inputCls} inputMode="decimal" disabled={!editable} value={f.vat} onChange={(e) => set({ vat: e.target.value })} /></Field>
              <Field label="Suma su PVM, €"><input className={`${inputCls} font-semibold`} inputMode="decimal" disabled={!editable} value={f.gross} onChange={(e) => set({ gross: e.target.value })} /></Field>
              <div className="md:col-span-3"><Field label="Pastabos"><input className={inputCls} maxLength={500} disabled={!!inv?.is_locked} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></Field></div>
            </div>
          </Card>

          <Card title={<>Eilutės <span className="font-normal text-stone-400 tabular-nums">{lines.length}</span></>} icon="list"
            actions={editable && <button type="button" className={addBtnCls} onClick={() => setLines((ls) => [...ls, emptyLine()])}>+ Pridėti eilutę</button>}>
            {lines.length ? (
              <div className="-mx-4 -mt-4 overflow-x-auto">
                <table className="w-full min-w-[860px] text-sm">
                  <thead>
                    <tr className="border-b border-[#E5E0D8] bg-[#FAF9F7] text-left text-xs font-medium whitespace-nowrap text-stone-500 [&>th]:px-2 [&>th]:py-2 [&>th]:font-medium">
                      <th className="w-8 !pl-4 text-right">#</th>
                      <th className="w-[96px]">Tipas</th>
                      <th className="w-[92px]">Kodas</th>
                      <th>Pavadinimas sąskaitoje</th>
                      <th className="w-[84px] text-right">Kiekis</th>
                      <th className="w-[64px]">Mat. vnt.</th>
                      <th className="w-[104px] text-right">Kaina be PVM</th>
                      <th className="w-[64px] text-right">Nuol. %</th>
                      <th className="w-[100px] text-right">Suma be PVM</th>
                      <th className="w-[60px] text-right">PVM %</th>
                      <th className="w-9 !pr-4" aria-label="Veiksmai" />
                    </tr>
                  </thead>
                  {lines.map((l, k) => (
                    <LineRows key={k} n={k + 1} l={l} editable={editable} raws={raws} packs={packs} whs={whs}
                      onChange={(p) => setLine(k, p)} onRemove={() => setLines((ls) => ls.filter((_, i) => i !== k))} />
                  ))}
                  <tfoot>
                    <tr className="border-t border-[#E5E0D8] bg-[#FAF9F7] text-sm [&>td]:px-2 [&>td]:py-2.5">
                      <td colSpan={8} className="!pl-4 text-right text-stone-500">Eilučių suma be PVM</td>
                      <td className="text-right font-semibold tabular-nums text-stone-900">{fmtEur(linesNet)} €</td>
                      <td colSpan={2} className="!pr-4 text-right text-xs whitespace-nowrap text-stone-500 tabular-nums">PVM {fmtEur(linesVat)} €</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : <p className="py-6 text-center text-sm text-stone-500">Eilučių nėra{editable ? '. Įkelkite dokumentą arba pridėkite eilutę ranka.' : '.'}</p>}
            {lines.length > 0 && diffBad && (
              <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Eilučių suma nesutampa su sąskaitos suma be PVM: skirtumas <b className="tabular-nums">{fmtEur(netDiff)} €</b>. Patikrinkite kiekius ir kainas.
              </p>
            )}
            {kgHint && draft && <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Žaliavoms, kurių matas ne kilogramai, įrašykite kiekį kg (laukas „Kiekis kg“) – pagal jį pildomas sandėlis ir skaičiuojama savikaina.</p>}
          </Card>

          <Err msg={err} />
          {msg && <p role="status" className="rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-900">{msg}</p>}

          {/* ---- veiksmų juosta ---- */}
          <div className="no-print sticky bottom-0 z-20 -mx-1 rounded-lg border border-[#E5E0D8] bg-white/95 px-4 py-3 shadow-[0_-4px_12px_rgba(28,25,23,0.05)] backdrop-blur-sm">
            <div className="flex flex-wrap items-center gap-2">
              {(editable || (inv && !inv.is_locked)) && <button type="button" className={btnCls} disabled={!!busy} onClick={save}>{draft ? 'Išsaugoti juodraštį' : 'Išsaugoti rekvizitus'}</button>}
              {editable && <button type="button" className={greenBtnCls} disabled={!!busy} onClick={confirm} title="Žaliavų ir pakuočių eilutėms bus sukurtos partijos">Patvirtinti ir pajamuoti</button>}
              {confirmedNote && !inv.is_locked && <button type="button" className={ghostBtnCls} onClick={() => window.confirm('Atšaukti pajamavimą? Sukurtos partijos bus ištrintos (jei dar nepanaudotos), sąskaita vėl taps juodraščiu.') && act(() => unconfirmPurchaseInvoice(inv.id), 'Pajamavimas atšauktas – sąskaita vėl juodraštis.')}>Atšaukti pajamavimą</button>}
              {inv && <button type="button" className={ghostBtnCls} onClick={() => act(() => lockPurchaseInvoice(inv.id), inv.is_locked ? 'Atrakinta.' : 'Įspajamota.')}>{inv.is_locked ? 'Atrakinti' : 'Įspajamoti'}</button>}
              <span className="flex-1" />
              {lines.length > 0 && <span className="hidden text-sm text-stone-500 md:inline">Iš viso su PVM <b className="text-stone-900 tabular-nums">{f.gross !== '' ? fmtEur(parseNum(f.gross)) : fmtEur(r2(linesNet + linesVat))} €</b></span>}
              {inv && draft && !inv.is_locked && <button type="button" className={dangerBtnCls} onClick={remove}>Ištrinti</button>}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-stone-500">
              Juodraštis likučių nekeičia. Patvirtinus žaliavų eilutės pajamuojamos į „Partijas“, pakuočių – į „Pakavimą“; paslaugos ir kitos eilutės lieka tik sąskaitoje.
              Pajamavimą galima atšaukti, kol partijos nepanaudotos gamyboje.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}

function LineRows({ n, l, editable, raws, packs, whs, onChange, onRemove }: {
  n: number; l: PurchaseInvoiceLine; editable: boolean; raws: RawMaterial[]; packs: PackagingMaterial[]; whs: Warehouse[]
  onChange: (p: Partial<PurchaseInvoiceLine>) => void; onRemove: () => void
}) {
  // kompaktiški lentelės laukeliai: be rėmelio, kol neužvesta pele / nesufokusuota
  const cell = 'w-full rounded border border-transparent bg-transparent px-1.5 py-1 text-sm text-stone-900 hover:border-[#D9D3C9] focus:border-amber-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-600/15 disabled:hover:border-transparent disabled:text-stone-700'
  const warn = '!border-amber-300 !bg-amber-50'
  const stock = l.kind === 'material' || l.kind === 'packaging'
  const linked = l.material_batch_id || l.packaging_batch_id
  const sub = 'block text-[11px] font-medium text-stone-500'
  return (
    <tbody className={`border-t border-[#F0ECE6] first-of-type:border-t-0 ${stock ? '' : 'bg-[#FCFBF9]'}`}>
      <tr className="align-middle [&>td]:px-1 [&>td]:py-1">
        <td className="!pl-4 text-right text-xs text-stone-400 tabular-nums">{n}</td>
        <td>
          <select className={cell} disabled={!editable} value={l.kind} onChange={(e) => onChange({ kind: e.target.value as InvoiceLineKind })} aria-label="Tipas">
            {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </td>
        <td><input className={`${cell} tabular-nums`} disabled={!editable} value={l.supplier_item_code ?? ''} title={l.supplier_item_code ?? undefined} onChange={(e) => onChange({ supplier_item_code: e.target.value || null })} aria-label="Kodas" /></td>
        <td><input className={cell} disabled={!editable} value={l.description} title={l.description || undefined} onChange={(e) => onChange({ description: e.target.value })} aria-label="Pavadinimas sąskaitoje" /></td>
        <td><input className={cell} inputMode="decimal" disabled={!editable} value={l.qty || ''} onChange={(e) => onChange({ qty: parseNum(e.target.value || '0') })} aria-label="Kiekis" /></td>
        <td><input className={cell} disabled={!editable} value={l.unit ?? ''} onChange={(e) => onChange({ unit: e.target.value || null })} aria-label="Matavimo vienetas" /></td>
        <td><input className={cell} inputMode="decimal" disabled={!editable} value={l.unit_price ?? ''} onChange={(e) => onChange({ unit_price: numOrNull(e.target.value) })} aria-label="Kaina be PVM" /></td>
        <td><input className={cell} inputMode="decimal" disabled={!editable} value={l.discount_pct ?? ''} onChange={(e) => onChange({ discount_pct: numOrNull(e.target.value) })} aria-label="Nuolaida, %" /></td>
        <td><input className={`${cell} font-semibold`} inputMode="decimal" disabled={!editable} value={l.line_net ?? ''} onChange={(e) => onChange({ line_net: parseNum(e.target.value || '0') })} aria-label="Suma be PVM" /></td>
        <td><input className={cell} inputMode="decimal" disabled={!editable} value={l.vat_rate ?? 21} onChange={(e) => onChange({ vat_rate: parseNum(e.target.value || '0') })} aria-label="PVM, %" /></td>
        <td className="!pr-4 text-right">
          {editable && <button type="button" className="rounded p-1 text-stone-400 hover:bg-red-50 hover:text-red-700" onClick={onRemove} title="Pašalinti eilutę" aria-label={`Pašalinti ${n} eilutę`}><Icon name="x" className="h-3.5 w-3.5" /></button>}
        </td>
      </tr>
      {stock && (
        <tr className="[&>td]:px-1 [&>td]:pb-2">
          <td />
          <td colSpan={10} className="!pr-4">
            <div className="grid grid-cols-2 items-end gap-2 rounded-md bg-[#FAF9F7] px-2 py-1.5 md:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1.1fr)_minmax(0,1.3fr)_auto]">
              <label className="col-span-2 md:col-span-1"><span className={sub}>{l.kind === 'material' ? 'Žaliava sistemoje' : 'Pakuotė sistemoje'}</span>
                {l.kind === 'material'
                  ? <select className={`${cell} ${!l.raw_material_id ? warn : ''}`} disabled={!editable} value={l.raw_material_id ?? ''} onChange={(e) => onChange({ raw_material_id: e.target.value ? +e.target.value : null })}>
                      <option value="">— pasirinkite —</option>{raws.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </select>
                  : <select className={`${cell} ${!l.packaging_material_id ? warn : ''}`} disabled={!editable} value={l.packaging_material_id ?? ''} onChange={(e) => onChange({ packaging_material_id: e.target.value ? +e.target.value : null })}>
                      <option value="">— pasirinkite —</option>{packs.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>)}
                    </select>}
              </label>
              <label><span className={sub}>{l.kind === 'material' ? 'Kiekis kg' : 'Kiekis sandėlyje'}</span>
                <input className={`${cell} ${l.kind === 'material' && (l.unit ?? '').toLowerCase() !== 'kg' && !l.qty_stock ? warn : ''}`} inputMode="decimal" disabled={!editable}
                  placeholder={String(l.qty || '')} value={l.qty_stock ?? ''} onChange={(e) => onChange({ qty_stock: numOrNull(e.target.value) })} />
              </label>
              {l.kind === 'material' ? (
                <label><span className={sub}>Galioja iki</span>
                  <input type="date" className={`${cell} ${!l.expiry_date ? warn : ''}`} disabled={!editable} value={l.expiry_date?.slice(0, 10) ?? ''} onChange={(e) => onChange({ expiry_date: e.target.value || null })} />
                </label>
              ) : <span className="hidden md:block" />}
              <label><span className={sub}>Partijos Nr.</span><input className={`${cell} tabular-nums`} disabled={!editable} placeholder="automatiškai" value={l.batch_number ?? ''} onChange={(e) => onChange({ batch_number: e.target.value || null })} /></label>
              {l.kind === 'material' ? (
                <label><span className={sub}>Sandėlis</span>
                  <select className={cell} disabled={!editable} value={l.warehouse_id ?? ''} onChange={(e) => onChange({ warehouse_id: e.target.value ? +e.target.value : null })}>
                    <option value="">—</option>{whs.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                </label>
              ) : <span className="hidden md:block" />}
              <span className="col-span-2 pb-1 text-right md:col-span-1">{linked ? <Badge tone="green">Partija {l.batch_number}</Badge> : null}</span>
            </div>
          </td>
        </tr>
      )}
    </tbody>
  )
}
