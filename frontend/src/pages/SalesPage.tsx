import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import {
  annulEmployeeReceipt, deleteRestaurant, errText, getEmployeeReceipts, getEmployeeSummary, getRestaurantPeriod, getRestaurantPeriods,
  getRestaurantProducts, getSaleCatalog, getWarehouses, getWorkers, importRestaurant, lockEmployeeReceipt, lockReceiptPeriod, mapRestaurantLine,
  markReceiptPaid, postRestaurant, saveEmployeePrice, saveEmployeeReceipt, unpostRestaurant,
  type EmployeeReceipt, type EmployeeReceiptLine, type EmployeeSummaryRow, type RestaurantPeriod, type SaleCatalogItem, type Warehouse, type Worker,
} from '../api'
import { downloadCsv } from '../csv'
import { printElement } from '../print'
import { Badge, Card, Err, Field, Table, btnCls, fmtDate, fmtEur, fmtKg, ghostBtnCls, inputCls, todayIso } from '../ui'
import { readXlsx } from '../xlsx'

/**
 * Pardavimai:
 *  - Darbuotojų pirkimai (aprašas „Romnesa_darbuotoju_pirkimai_IT“) – prekių išdavimo iš sandėlio kvitas,
 *    atsiskaitymas iš darbo užmokesčio arba sandėlio kasoje, nurašymas iš sandėlių, mėnesio suvestinė.
 *  - Restorano pardavimai (aprašas „Romnesa_restorano_pardavimai_IT“) – „Presta“ mėnesio ataskaitos importas
 *    ir išdavimas iš gamybos pardavimų mėnesio paskutine diena.
 */

const VIEWS = [{ id: 'employees', label: 'Darbuotojų pirkimai' }, { id: 'restaurant', label: 'Restorano pardavimai' }] as const
const METHOD: Record<'salary' | 'cash', string> = { salary: 'Iš darbo užmokesčio', cash: 'Sandėlio kasoje' }
const ISSUER_KEY = 'romnesa_receipt_issuer'
const nf = (n: number | null | undefined, d = 2) => (n == null ? '—' : n.toLocaleString('lt-LT', { minimumFractionDigits: d, maximumFractionDigits: d }))
const qf = (n: number) => n.toLocaleString('lt-LT', { maximumFractionDigits: 3 })
const num = (s: string) => (s.trim() === '' ? 0 : Number(s.replace(',', '.')))
const monthRange = (m: string) => {
  const [y, mo] = m.split('-').map(Number)
  return { from: `${m}-01`, to: `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}` }
}

export default function SalesPage() {
  const [view, setView] = useState<(typeof VIEWS)[number]['id']>('employees')
  return (
    <div className="grid gap-4">
      <div className="no-print flex gap-1 justify-self-start rounded-lg bg-white p-1 ring-1 ring-stone-200">
        {VIEWS.map((v) => (
          <button key={v.id} type="button" onClick={() => setView(v.id)}
            className={`rounded-md px-3 py-1.5 text-sm ${view === v.id ? 'bg-amber-100 font-semibold text-stone-900' : 'text-stone-600 hover:bg-stone-50'}`}>{v.label}</button>
        ))}
      </div>
      {view === 'employees' ? <EmployeesView /> : <RestaurantView />}
    </div>
  )
}

// ================= Darbuotojų pirkimai =================

type FormLine = { key: string; item: string; warehouse_id: string; description: string; qty: string; unit: string; price: string }
const newLine = (): FormLine => ({ key: Math.random().toString(36).slice(2), item: '', warehouse_id: '', description: '', qty: '', unit: 'vnt', price: '' })

function EmployeesView() {
  const [workers, setWorkers] = useState<Worker[]>([])
  const [whs, setWhs] = useState<Warehouse[]>([])
  const [cat, setCat] = useState<{ materials: SaleCatalogItem[]; products: SaleCatalogItem[]; next_number: string } | null>(null)
  const [month, setMonth] = useState(todayIso().slice(0, 7))
  const [rows, setRows] = useState<EmployeeReceipt[]>([])
  const [summary, setSummary] = useState<EmployeeSummaryRow[]>([])
  const [workerF, setWorkerF] = useState('')
  const [methodF, setMethodF] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const remembered = (() => { try { return localStorage.getItem(ISSUER_KEY) ?? 'Apskaitininkė' } catch { return 'Apskaitininkė' } })()
  const [h, setH] = useState({ date: todayIso(), worker_id: '', issued_by: remembered, method: 'salary' as 'salary' | 'cash', notes: '' })
  const [lines, setLines] = useState<FormLine[]>([newLine()])
  const [printing, setPrinting] = useState<EmployeeReceipt | null>(null)
  const printRef = useRef<HTMLDivElement>(null)
  const { from, to } = monthRange(month)

  const loadCat = () => getSaleCatalog().then((r) => setCat(r.data)).catch((e) => setErr(errText(e)))
  const load = () => {
    getEmployeeReceipts({ from, to, worker_id: workerF ? +workerF : undefined, method: methodF || undefined }).then((r) => setRows(r.data)).catch((e) => setErr(errText(e)))
    getEmployeeSummary(from, to).then((r) => setSummary(r.data)).catch(() => {})
  }
  useEffect(() => { loadCat(); getWorkers().then((r) => setWorkers(r.data.filter((w) => w.is_active))).catch(() => {}); getWarehouses().then((r) => setWhs(r.data.data)).catch(() => {}) }, [])
  useEffect(load, [month, workerF, methodF]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (printing && printRef.current) { printElement(printRef.current, `Kvitas ${printing.number}`); setPrinting(null) } }, [printing])

  const itemOf = (key: string): SaleCatalogItem | undefined => {
    const [k, id] = key.split(':')
    return (k === 'material' ? cat?.materials : k === 'product' ? cat?.products : undefined)?.find((i) => i.id === +id)
  }
  const setLine = (key: string, p: Partial<FormLine>) => setLines((ls) => ls.map((l) => {
    if (l.key !== key) return l
    const n = { ...l, ...p }
    if ('item' in p) {
      const it = itemOf(p.item ?? '')
      if (it) { n.unit = it.unit; n.price = it.price != null ? String(it.price) : (it.cost != null ? String(Math.round(it.cost * 100) / 100) : ''); n.description = '' }
      if (p.item === 'other') { n.unit = 'vnt'; n.price = '' }
    }
    return n
  }))
  const amount = (l: FormLine) => Math.round(num(l.qty) * num(l.price) * 100) / 100
  const total = lines.reduce((a, l) => a + amount(l), 0)

  const submit = async () => {
    setErr(null); setMsg(null)
    const used = lines.filter((l) => l.item && num(l.qty) > 0)
    if (!h.worker_id) { setErr('Pasirinkite gavėją (darbuotoją).'); return }
    if (!used.length) { setErr('Pridėkite bent vieną prekę su kiekiu.'); return }
    setBusy(true)
    try {
      const payload: EmployeeReceiptLine[] = used.map((l) => {
        const [k, id] = l.item.split(':')
        return {
          kind: (k === 'other' ? 'other' : k) as EmployeeReceiptLine['kind'], raw_material_id: k === 'material' ? +id : null, packed_product_id: k === 'product' ? +id : null,
          warehouse_id: l.warehouse_id ? +l.warehouse_id : null, description: l.description.trim(), qty: num(l.qty), unit: l.unit, price_eur: num(l.price),
        }
      })
      const r = await saveEmployeeReceipt({ receipt_date: h.date, worker_id: +h.worker_id, issued_by: h.issued_by.trim(), payment_method: h.method, notes: h.notes.trim() || null, lines: payload })
      try { localStorage.setItem(ISSUER_KEY, h.issued_by.trim()) } catch { /* nesvarbu */ }
      setMsg(`Kvitas Nr. ${r.data.number} išsaugotas: ${fmtEur(r.data.total_eur)} € ${h.method === 'salary' ? 'priskirta darbuotojo mėnesio atsiskaitymų suvestinei' : 'mokėtina sandėlio kasoje'}. Prekės nurašytos iš sandėlių.`)
      setLines([newLine()]); setH((x) => ({ ...x, notes: '' }))
      setPrinting(r.data)
      load(); loadCat()
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const act = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); load(); loadCat() } catch (e) { setErr(errText(e)) } }
  const annul = (r: EmployeeReceipt) => {
    const reason = window.prompt(`Anuliuoti kvitą Nr. ${r.number}? Sandėlio likučiai bus atkurti. Nurodykite priežastį:`)
    if (reason?.trim()) act(() => annulEmployeeReceipt(r.id, reason.trim()))
  }
  const sumTot = summary.reduce((a, s) => ({ salary: a.salary + s.salary, cash: a.cash + s.cash, total: a.total + s.total }), { salary: 0, cash: 0, total: 0 })
  const summaryCsv = () => downloadCsv(`Darbuotoju_pirkimai_${month}`, ['Darbuotojas', 'Iš atlyginimo, €', 'Kasoje, €', 'Iš viso, €', 'Kvitų'],
    [...summary.map((s) => [s.worker, s.salary, s.cash, s.total, s.receipts]), ['Iš viso', sumTot.salary, sumTot.cash, sumTot.total, '']])
  const receiptsCsv = () => downloadCsv(`Darbuotoju_kvitai_${month}`, ['Kvito Nr.', 'Data', 'Darbuotojas', 'Prekė', 'Kiekis', 'Matas', 'Kaina, €', 'Suma, €', 'Atsiskaitymas', 'Būsena', 'Pragma korespondencija'],
    rows.flatMap((r) => r.lines.map((l) => [r.number, r.receipt_date, r.worker?.name, l.description, l.qty, l.unit, l.price_eur, l.amount_eur, METHOD[r.payment_method], r.status === 'annulled' ? 'anuliuotas' : '', 'Pardavimas darbuotojams'])))

  const options = (
    <>
      <option value="">— pasirinkite prekę —</option>
      <optgroup label="Pagaminta produkcija">{(cat?.products ?? []).map((p) => <option key={`p${p.id}`} value={`product:${p.id}`}>{p.name} (likutis {p.stock_units ?? 0} vnt. / {fmtKg(p.stock_kg ?? 0)} kg)</option>)}</optgroup>
      <optgroup label="Žaliavos">{(cat?.materials ?? []).map((m) => <option key={`m${m.id}`} value={`material:${m.id}`}>{m.name} (likutis {qf(m.stock ?? 0)} {m.unit})</option>)}</optgroup>
      <option value="other">Kita prekė (be sandėlio)</option>
    </>
  )

  return (
    <div className="grid gap-6">
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Card title="Prekių išdavimo iš sandėlio kvitas" icon="doc" noPrint>
          <div className="grid gap-4">
            <div className="flex flex-wrap justify-between gap-2 text-sm text-stone-700">
              <span>Kvito Nr. <b>{cat?.next_number ?? '…'}</b></span>
              <span className="flex items-center gap-2">Data: <input type="date" className={`${inputCls.replace('w-full', '')} w-40`} value={h.date} max={todayIso()} onChange={(e) => setH({ ...h, date: e.target.value })} /></span>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Gavėjas" required>
                <select className={inputCls} value={h.worker_id} onChange={(e) => setH({ ...h, worker_id: e.target.value })}>
                  <option value="">— pasirinkite darbuotoją —</option>
                  {workers.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </Field>
              <Field label="Prekes išdavė" required><input className={inputCls} maxLength={100} value={h.issued_by} onChange={(e) => setH({ ...h, issued_by: e.target.value })} /></Field>
            </div>
            <div className="overflow-x-auto rounded-lg ring-1 ring-stone-200">
              <table className="w-full text-sm">
                <thead className="bg-stone-100 text-left text-xs text-stone-600"><tr className="[&>th]:px-2 [&>th]:py-2">
                  <th>Prekė</th><th className="w-36">Sandėlis</th><th className="w-24 text-right">Kiekis</th><th className="w-20">Matas</th><th className="w-24 text-right">Kaina, €</th><th className="w-24 text-right">Suma, €</th><th className="w-8" />
                </tr></thead>
                <tbody>
                  {lines.map((l) => {
                    const it = itemOf(l.item)
                    return (
                      <tr key={l.key} className="border-t border-stone-100 [&>td]:px-2 [&>td]:py-1.5">
                        <td>
                          <select className={inputCls} value={l.item} onChange={(e) => setLine(l.key, { item: e.target.value })}>{options}</select>
                          {l.item === 'other' && <input className={`${inputCls} mt-1`} placeholder="Prekės pavadinimas" value={l.description} onChange={(e) => setLine(l.key, { description: e.target.value })} />}
                        </td>
                        <td>{it?.kind === 'product'
                          ? <select className={inputCls} value={l.warehouse_id} onChange={(e) => setLine(l.key, { warehouse_id: e.target.value })}><option value="">Visi (seniausia L sav.)</option>{whs.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
                          : <span className="text-xs text-stone-500">{it?.kind === 'material' ? 'FIFO iš partijų' : '—'}</span>}</td>
                        <td><input className={`${inputCls} text-right`} inputMode="decimal" value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} /></td>
                        <td>{it?.kind === 'product'
                          ? <select className={inputCls} value={l.unit} onChange={(e) => setLine(l.key, { unit: e.target.value })}><option value="vnt">vnt.</option><option value="kg">kg</option></select>
                          : it ? <span className="text-sm">{it.unit}</span>
                          : <select className={inputCls} value={l.unit} onChange={(e) => setLine(l.key, { unit: e.target.value })}><option value="vnt">vnt.</option><option value="kg">kg</option><option value="l">l</option></select>}</td>
                        <td><input className={`${inputCls} text-right`} inputMode="decimal" value={l.price} onChange={(e) => setLine(l.key, { price: e.target.value })} /></td>
                        <td className="text-right tabular-nums">{nf(amount(l))}</td>
                        <td><button type="button" className="text-red-600" title="Pašalinti" onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((x) => x.key !== l.key) : [newLine()]))}>✕</button></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between">
              <button type="button" className={ghostBtnCls} onClick={() => setLines((ls) => [...ls, newLine()])}>+ Pridėti prekę</button>
              <p className="text-lg font-semibold">Bendra suma: {nf(total)} €</p>
            </div>
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-semibold text-stone-800">Atsiskaitymo būdas (pasirinkti vieną)</legend>
              {(['salary', 'cash'] as const).map((m) => (
                <label key={m} className="flex items-center gap-2 text-sm"><input type="radio" name="method" className="h-4 w-4 accent-amber-800" checked={h.method === m} onChange={() => setH({ ...h, method: m })} />Atsiskaitymas {m === 'salary' ? 'iš darbo užmokesčio' : 'sandėlio kasoje'}</label>
              ))}
            </fieldset>
            <p className="rounded-lg bg-blue-50 px-3 py-2 text-sm font-medium text-blue-900 ring-1 ring-blue-200">
              {h.method === 'salary' ? `${nf(total)} € priskiriama darbuotojo mėnesio atsiskaitymų suvestinei.` : `Mokėtina sandėlio kasoje – ${nf(total)} €.`}
            </p>
            <Field label="Pastabos"><input className={inputCls} maxLength={255} value={h.notes} onChange={(e) => setH({ ...h, notes: e.target.value })} /></Field>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className={btnCls} disabled={busy} onClick={submit}>{busy ? 'Saugoma…' : 'Išsaugoti ir spausdinti kvitą'}</button>
            </div>
            <Err msg={err} />
            {msg && <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-900 ring-1 ring-green-200">{msg}</p>}
            <p className="text-xs text-stone-500">Kaina užpildoma iš darbuotojų kainyno (dešinėje), jei jos nėra – žaliavoms siūloma įsigijimo savikaina. Prekės nurašomos iš to sandėlio, kuriame apskaitomos (judėjimo tipas „Pardavimas darbuotojui“), į gamybos sunaudojimą neįtraukiamos.</p>
          </div>
        </Card>

        <div className="grid gap-6">
          <Card title={`Mėnesio suvestinė · ${month}`} icon="chart"
            actions={<span className="no-print flex gap-2"><button type="button" className={ghostBtnCls} disabled={!summary.length} onClick={summaryCsv}>Excel</button></span>}>
            <Table rows={summary.map((s) => ({ ...s, id: s.worker_id }))} empty="Šį mėnesį pirkimų nėra" cols={[
              { header: 'Darbuotojas', render: (s) => <b>{s.worker}</b> },
              { header: 'Iš atlyginimo, €', align: 'right', render: (s) => nf(s.salary) },
              { header: 'Kasoje, €', align: 'right', render: (s) => <>{nf(s.cash)}{s.cash_unpaid > 0 && <span className="block text-xs text-red-700">nesumokėta {nf(s.cash_unpaid)}</span>}</> },
              { header: 'Iš viso, €', align: 'right', render: (s) => <b>{nf(s.total)}</b> },
            ]} />
            {summary.length > 0 && <p className="mt-2 text-right text-sm">Iš viso: iš atlyginimo <b>{nf(sumTot.salary)}</b> · kasoje <b>{nf(sumTot.cash)}</b> · <b>{nf(sumTot.total)} €</b></p>}
            <div className="no-print mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className={ghostBtnCls} disabled={!summary.some((s) => s.unlocked_salary > 0)}
                onClick={() => window.confirm(`Perduoti ${month} suvestinę darbo užmokesčio apskaitai? Mėnesio kvitai bus įspajamoti (nebebus galima anuliuoti).`) && act(() => lockReceiptPeriod(from, to))}>Perduoti DU apskaitai</button>
              <span className="text-xs text-stone-500">Atsiskaitymo iš DU teisinę tvarką ir darbuotojo sutikimą suderinkite su DU apskaitą tvarkančiu asmeniu.</span>
            </div>
          </Card>
          <PricesCard cat={cat} reload={loadCat} />
        </div>
      </div>

      <Card title={`Kvitai · ${month}`} icon="list"
        actions={<span className="no-print flex flex-wrap items-end gap-2">
          <input type="month" className={`${inputCls.replace('w-full', '')} w-40`} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          <select className={`${inputCls.replace('w-full', '')} w-48`} value={workerF} onChange={(e) => setWorkerF(e.target.value)}><option value="">Visi darbuotojai</option>{workers.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
          <select className={`${inputCls.replace('w-full', '')} w-44`} value={methodF} onChange={(e) => setMethodF(e.target.value)}><option value="">Visi būdai</option><option value="salary">Iš DU</option><option value="cash">Kasoje</option></select>
          <button type="button" className={ghostBtnCls} disabled={!rows.length} onClick={receiptsCsv}>Excel</button>
        </span>}>
        <Table rows={rows} empty="Kvitų nėra" rowClass={(r) => (r.status === 'annulled' ? 'text-stone-400 line-through' : '')} cols={[
          { header: 'Nr.', render: (r) => <b>{r.number}</b> },
          { header: 'Data', render: (r) => fmtDate(r.receipt_date) },
          { header: 'Gavėjas', render: (r) => r.worker?.name ?? '—' },
          { header: 'Prekės', render: (r) => <span className="text-xs">{r.lines.map((l) => <span key={l.id} className="block">{l.description} · {qf(l.qty)} {l.unit} × {nf(l.price_eur)} €</span>)}</span> },
          { header: 'Suma, €', align: 'right', render: (r) => <b>{nf(r.total_eur)}</b> },
          { header: 'Atsiskaitymas', render: (r) => <span className="text-xs">{METHOD[r.payment_method]}{r.payment_method === 'cash' && (r.paid_at ? <span className="block text-green-700">sumokėta {fmtDate(r.paid_at)}</span> : <span className="block text-red-700">nesumokėta</span>)}</span> },
          { header: 'Būsena', align: 'center', render: (r) => (r.status === 'annulled' ? <span className="text-xs no-underline" title={r.annul_reason ?? ''}><Badge tone="red">Anuliuotas</Badge></span> : r.is_locked ? <Badge tone="green">Perduota DU</Badge> : <Badge>Aktyvus</Badge>) },
          { header: 'Veiksmai', align: 'center', render: (r) => (
            <span className="no-print flex justify-center gap-3 whitespace-nowrap text-sm">
              <button className="text-stone-700 hover:underline" onClick={() => setPrinting(r)}>Spausdinti</button>
              {r.status === 'active' && r.payment_method === 'cash' && <button className="text-stone-700 hover:underline" onClick={() => act(() => markReceiptPaid(r.id))}>{r.paid_at ? 'Atšaukti apmokėjimą' : 'Sumokėta'}</button>}
              {r.status === 'active' && <button className="text-stone-700 hover:underline" onClick={() => act(() => lockEmployeeReceipt(r.id))}>{r.is_locked ? 'Atrakinti' : 'Įspajamoti'}</button>}
              {r.status === 'active' && !r.is_locked && <button className="text-red-600 hover:underline" onClick={() => annul(r)}>Anuliuoti</button>}
            </span>
          ) },
        ]} />
      </Card>

      <div className="hidden">{printing && <div ref={printRef}><ReceiptPrint r={printing} /></div>}</div>
    </div>
  )
}

/** Spausdinamas kvitas – kaip popierinė forma. */
function ReceiptPrint({ r }: { r: EmployeeReceipt }) {
  return (
    <div style={{ fontFamily: 'Arial, sans-serif', fontSize: 13, maxWidth: 560, margin: '0 auto' }}>
      <p style={{ textAlign: 'center', fontWeight: 700, textDecoration: 'underline', fontSize: 16 }}>UAB „ROMNESA“</p>
      <p style={{ textAlign: 'center', fontWeight: 700, fontSize: 18, margin: '8px 0 16px' }}>PREKIŲ IŠDAVIMO IŠ SANDĖLIO KVITAS</p>
      <p style={{ display: 'flex', justifyContent: 'space-between' }}><span>Kvito Nr. <b>{r.number}</b></span><span>Data: <b>{r.receipt_date}</b></span></p>
      <p>Gavėjas: <b>{r.worker?.name}</b></p>
      <p>Prekes išdavė: <b>{r.issued_by}</b></p>
      <table style={{ width: '100%', borderCollapse: 'collapse', margin: '12px 0' }}>
        <thead><tr>{['Prekė', 'Kiekis', 'Kaina, €', 'Suma, €'].map((t, i) => <th key={t} style={{ border: '1px solid #999', padding: 4, textAlign: i ? 'right' : 'left', background: '#eee' }}>{t}</th>)}</tr></thead>
        <tbody>
          {r.lines.map((l) => (
            <tr key={l.id}><td style={{ border: '1px solid #999', padding: 4 }}>{l.description}</td><td style={{ border: '1px solid #999', padding: 4, textAlign: 'right' }}>{qf(l.qty)} {l.unit}</td>
              <td style={{ border: '1px solid #999', padding: 4, textAlign: 'right' }}>{nf(l.price_eur)}</td><td style={{ border: '1px solid #999', padding: 4, textAlign: 'right' }}>{nf(l.amount_eur ?? 0)}</td></tr>
          ))}
          <tr><td colSpan={3} style={{ border: '1px solid #999', padding: 4, fontWeight: 700 }}>Bendra suma</td><td style={{ border: '1px solid #999', padding: 4, textAlign: 'right', fontWeight: 700 }}>{nf(r.total_eur)}</td></tr>
        </tbody>
      </table>
      <p>Atsiskaitymo būdas: <b>{r.payment_method === 'salary' ? `☒ iš darbo užmokesčio  ☐ sandėlio kasoje` : `☐ iš darbo užmokesčio  ☒ sandėlio kasoje`}</b></p>
      <p>{r.payment_method === 'salary' ? `${nf(r.total_eur)} € priskiriama darbuotojo mėnesio atsiskaitymų suvestinei.` : `Mokėtina sandėlio kasoje – ${nf(r.total_eur)} €.`}</p>
      {r.status === 'annulled' && <p style={{ color: '#b91c1c', fontWeight: 700 }}>ANULIUOTAS: {r.annul_reason}</p>}
      <p style={{ display: 'flex', justifyContent: 'space-between', marginTop: 40 }}><span>Gavėjo parašas ______________</span><span>Išdavusio asmens parašas ______________</span></p>
    </div>
  )
}

function PricesCard({ cat, reload }: { cat: { materials: SaleCatalogItem[]; products: SaleCatalogItem[] } | null; reload: () => void }) {
  const [err, setErr] = useState<string | null>(null)
  const [show, setShow] = useState(false)
  const save = async (it: SaleCatalogItem, price: string, unit: string) => {
    setErr(null)
    try {
      await saveEmployeePrice({ kind: it.kind, ...(it.kind === 'material' ? { raw_material_id: it.id } : { packed_product_id: it.id }), unit, price_eur: price.trim() === '' ? null : num(price) })
      reload()
    } catch (e) { setErr(errText(e)) }
  }
  const items = [...(cat?.products ?? []), ...(cat?.materials ?? [])]
  return (
    <Card title="Darbuotojams taikomos kainos" icon="tag" noPrint
      actions={<button type="button" className={ghostBtnCls} onClick={() => setShow((s) => !s)}>{show ? 'Slėpti' : `Rodyti (${items.filter((i) => i.price != null).length} nustatyta)`}</button>}>
      {show ? (
        <div className="max-h-96 overflow-y-auto">
          <table className="w-full text-sm"><tbody>
            {items.map((it) => (
              <tr key={`${it.kind}${it.id}`} className="border-t border-stone-100 [&>td]:px-2 [&>td]:py-1">
                <td>{it.name}<span className="block text-xs text-stone-500">{it.kind === 'product' ? 'produkcija' : `žaliava${it.cost != null ? ` · savikaina ${nf(it.cost, 4)} €/${it.unit}` : ''}`}</span></td>
                <td className="w-20">{it.kind === 'product'
                  ? <select className={inputCls} defaultValue={it.unit} onChange={(e) => it.price != null && save(it, String(it.price), e.target.value)}><option value="vnt">€/vnt.</option><option value="kg">€/kg</option></select>
                  : <span className="text-xs">€/{it.unit}</span>}</td>
                <td className="w-24"><input className={`${inputCls} text-right`} inputMode="decimal" defaultValue={it.price ?? ''} placeholder="—"
                  onBlur={(e) => { if (e.target.value !== String(it.price ?? '')) save(it, e.target.value, it.unit) }} /></td>
              </tr>
            ))}
          </tbody></table>
        </div>
      ) : <p className="text-sm text-stone-600">Nustatytos kainos automatiškai įrašomos į kvitą. Išsaugoma išėjus iš laukelio; tuščias laukelis – kaina pašalinama.</p>}
      <Err msg={err} />
    </Card>
  )
}

// ================= Restorano pardavimai =================

const WS: Record<string, string> = { sakociai: 'Šakočių', kulinarija: 'Kulinarinis' }
const prevMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.toLocaleDateString('sv-SE').slice(0, 7) }

/** „Presta“ eksportas (xlsx/csv): randami stulpeliai kodas, pavadinimas, kiekis, matas. */
function parseRows(table: string[][]): { code: string | null; name: string; qty: number; unit: string }[] {
  const low = table.map((r) => r.map((c) => String(c ?? '').trim()))
  const hi = low.findIndex((r) => r.some((c) => /pavadin|prek|gamin|name/i.test(c)) && r.some((c) => /kiek|qty|kiekis/i.test(c)))
  const head = hi >= 0 ? low[hi].map((c) => c.toLowerCase()) : []
  const col = (re: RegExp, def: number) => { const i = head.findIndex((c) => re.test(c)); return i >= 0 ? i : def }
  // be antraštės: kodas; pavadinimas; kiekis; matas (arba pavadinimas; kiekis; matas – kai pirmas stulpelis ne kodas)
  const noCode = hi < 0 && low[0] && low[0].length >= 2 && !/\d/.test(low[0][0]) && /\d/.test(low[0][1] ?? '')
  const ci = hi >= 0 ? col(/kod|code|nr/, -1) : noCode ? -1 : 0
  const ni = hi >= 0 ? col(/pavadin|prek|gamin|name/, 1) : noCode ? 0 : 1
  const qi = hi >= 0 ? col(/kiek|qty/, 2) : noCode ? 1 : 2
  const ui = hi >= 0 ? col(/mat|vnt|unit/, -1) : noCode ? 2 : 3
  return low.slice(hi + 1).map((r) => {
    const name = r[ni] ?? ''
    const qty = Number(String(r[qi] ?? '').replace(/\s/g, '').replace(',', '.'))
    return { code: ci >= 0 ? (r[ci] || null) : null, name, qty, unit: ui >= 0 && /kg/i.test(r[ui] ?? '') ? 'kg' : 'vnt' }
  }).filter((r) => r.name && Number.isFinite(r.qty) && r.qty !== 0 && !/^(iš viso|viso|total)/i.test(r.name))
}

function RestaurantView() {
  const [periods, setPeriods] = useState<RestaurantPeriod[]>([])
  const [cur, setCur] = useState<RestaurantPeriod | null>(null)
  const [products, setProducts] = useState<{ id: number; name: string }[]>([])
  const [whs, setWhs] = useState<Warehouse[]>([])
  const [imp, setImp] = useState({ period: prevMonth(), doc_date: '', paste: '' })
  const [preview, setPreview] = useState<{ rows: ReturnType<typeof parseRows>; source: string } | null>(null)
  const [wsF, setWsF] = useState('')
  const [wh, setWh] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const loadList = () => getRestaurantPeriods().then((r) => setPeriods(r.data)).catch((e) => setErr(errText(e)))
  const open = (p: string) => getRestaurantPeriod(p).then((r) => setCur(r.data)).catch((e) => setErr(errText(e)))
  useEffect(() => { loadList(); getRestaurantProducts().then((r) => setProducts(r.data)).catch(() => {}); getWarehouses().then((r) => setWhs(r.data.data)).catch(() => {}) }, [])

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setErr(null)
    try {
      let table: string[][]
      if (/\.xlsx$/i.test(f.name)) table = (await readXlsx(f)).flatMap((s) => s.rows)
      else {
        const text = await f.text()
        const sep = text.includes('\t') ? '\t' : text.split('\n')[0].includes(';') ? ';' : ','
        table = text.split(/\r?\n/).map((l) => l.split(sep).map((c) => c.replace(/^"|"$/g, '')))
      }
      const rows = parseRows(table)
      if (!rows.length) { setErr('Faile nerasta prekių eilučių (reikia stulpelių: pavadinimas, kiekis; pageidautina – kodas, matas).'); return }
      setPreview({ rows, source: f.name })
    } catch (e2) { setErr(`Failo nepavyko perskaityti: ${errText(e2)}`) }
  }
  const fromPaste = () => {
    const rows = parseRows(imp.paste.split(/\r?\n/).filter(Boolean).map((l) => l.split(/\t|;/)))
    if (!rows.length) { setErr('Įklijuokite eilutes: kodas; pavadinimas; kiekis; matas (arba stulpelius iš Excel).'); return }
    setPreview({ rows, source: 'įklijuota ranka' })
  }
  const doImport = async () => {
    if (!preview) return
    setErr(null); setBusy('Importuojama…')
    try {
      const r = await importRestaurant({ period: imp.period, doc_date: imp.doc_date || undefined, source_name: preview.source, rows: preview.rows })
      setCur(r.data); setPreview(null); setImp({ ...imp, paste: '' }); loadList()
    } catch (e) { setErr(errText(e)) } finally { setBusy(null) }
  }
  const act = async (fn: () => Promise<{ data: RestaurantPeriod }>) => {
    setErr(null); setBusy('Vykdoma…')
    try { const r = await fn(); setCur(r.data); loadList() } catch (e) { setErr(errText(e)) } finally { setBusy(null) }
  }

  const lines = (cur?.lines ?? []).filter((l) => !wsF || l.workshop === wsF)
  const tot = useMemo(() => {
    const ls = cur?.lines ?? []
    return {
      sakVnt: ls.filter((l) => l.workshop === 'sakociai' && l.unit === 'vnt').reduce((a, l) => a + l.qty, 0),
      sakKg: ls.filter((l) => l.workshop === 'sakociai' && l.unit === 'kg').reduce((a, l) => a + l.qty, 0),
      kulKg: ls.filter((l) => l.workshop === 'kulinarija' && l.unit === 'kg').reduce((a, l) => a + l.qty, 0),
      kulVnt: ls.filter((l) => l.workshop === 'kulinarija' && l.unit === 'vnt').reduce((a, l) => a + l.qty, 0),
      unmapped: ls.filter((l) => l.workshop === 'sakociai' && !l.packed_product_id).length,
    }
  }, [cur])
  const pragmaCsv = () => cur && downloadCsv(`Restorano_pardavimai_${cur.period}_isdavimas_is_gamybos`,
    ['Dokumento Nr.', 'Data', 'Dokumento tipas', 'Gavėjas', 'Cechas', 'Gam. kodas', 'Gaminys', 'Kiekis', 'Mato vnt.'],
    (cur.lines ?? []).map((l) => [cur.doc_number, cur.doc_date, 'Išdavimas iš gamybos – restorano pardavimai', 'Restoranas', WS[l.workshop ?? ''] ?? '', l.presta_code, l.packed_product?.name ?? l.presta_name, l.qty, l.unit]))

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[360px_1fr]">
      <div className="grid gap-6">
        <Card title="Importuoti iš „Presta“" icon="plus" noPrint>
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-2">
              <Field label="Pardavimų laikotarpis"><input type="month" className={inputCls} value={imp.period} onChange={(e) => e.target.value && setImp({ ...imp, period: e.target.value })} /></Field>
              <Field label="Išdavimo data"><input type="date" className={inputCls} placeholder="mėn. pabaiga" value={imp.doc_date} onChange={(e) => setImp({ ...imp, doc_date: e.target.value })} /></Field>
            </div>
            <label className="flex cursor-pointer items-center justify-center rounded-lg border-2 border-dashed border-amber-300 bg-amber-50/50 px-3 py-3 text-sm text-amber-900 hover:bg-amber-50">
              <input type="file" accept=".xlsx,.csv,.txt" className="hidden" onChange={onFile} />Pasirinkti „Presta“ ataskaitą (xlsx / csv)
            </label>
            <details><summary className="cursor-pointer text-sm text-stone-600">arba įklijuoti eilutes</summary>
              <textarea className={`${inputCls} mt-2 min-h-24 font-mono text-xs`} placeholder={'001;Šakotis 1 kg;25;vnt\n005;Bulviniai blynai su mėsa;35,5;kg'} value={imp.paste} onChange={(e) => setImp({ ...imp, paste: e.target.value })} />
              <button type="button" className={`${ghostBtnCls} mt-2`} onClick={fromPaste}>Peržiūrėti</button>
            </details>
            {preview && (
              <div className="rounded-lg bg-stone-50 p-2 text-sm ring-1 ring-stone-200">
                <p><b>{preview.rows.length}</b> eil. iš „{preview.source}“ → {imp.period}</p>
                <ul className="mt-1 max-h-32 overflow-y-auto text-xs text-stone-600">{preview.rows.slice(0, 30).map((r, i) => <li key={i}>{r.code ? `${r.code} · ` : ''}{r.name} – {qf(r.qty)} {r.unit}</li>)}</ul>
                <button type="button" className={`${btnCls} mt-2`} disabled={!!busy} onClick={doImport}>Importuoti</button>
              </div>
            )}
            <p className="text-xs text-stone-500">Tas pats mėnuo importuojamas iš naujo tik kol nenurašytas. Gaminiai atskiriami pagal cechą, susiejimas su gaminių kortelėmis įsimenamas kitiems mėnesiams.</p>
          </div>
        </Card>
        <Card title="Laikotarpiai" icon="history">
          <Table rows={periods} empty="Importų dar nėra" rowClass={(p) => (cur?.id === p.id ? 'bg-amber-50' : 'cursor-pointer')} cols={[
            { header: 'Mėnuo', render: (p) => <button type="button" className="font-semibold text-amber-800 hover:underline" onClick={() => open(p.period)}>{p.period}</button> },
            { header: 'Eil.', align: 'right', render: (p) => p.lines_count },
            { header: 'Būsena', align: 'center', render: (p) => (p.status === 'posted' ? <Badge tone="green">Nurašyta</Badge> : <Badge tone="yellow">Juodraštis</Badge>) },
          ]} />
        </Card>
      </div>

      <Card title={cur ? `Restorano pardavimai · ${cur.period}` : 'Restorano pardavimai'} icon="doc"
        actions={cur && <span className="no-print flex gap-2"><button type="button" className={ghostBtnCls} onClick={pragmaCsv}>Perduoti į „Pragma“ (CSV)</button></span>}>
        {!cur ? <p className="text-sm text-stone-500">Importuokite „Presta“ mėnesio ataskaitą arba pasirinkite laikotarpį kairėje.</p> : (
          <div className="grid gap-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[['Pardavimų laikotarpis', `${cur.period}-01 – ${cur.doc_date}`], ['Išdavimo iš gamybos data', cur.doc_date], ['Dokumentas', `${cur.doc_number} · Gavėjas: Restoranas`], ['Duomenų šaltinis', `„Presta“${cur.source_name ? ` (${cur.source_name})` : ''}`]].map(([k, v]) => (
                <div key={k} className="rounded-lg bg-stone-50 px-3 py-2 ring-1 ring-stone-200"><p className="text-xs text-stone-500">{k}</p><p className="text-sm font-medium">{v}</p></div>
              ))}
              <div className="rounded-lg bg-amber-50 px-3 py-2 ring-1 ring-amber-200 sm:col-span-2"><p className="text-xs text-stone-500">Šakočių gaminiai</p><p className="text-xl font-semibold">{qf(tot.sakVnt)} vnt.{tot.sakKg ? ` + ${fmtKg(tot.sakKg)} kg` : ''}</p></div>
              <div className="rounded-lg bg-amber-50 px-3 py-2 ring-1 ring-amber-200 sm:col-span-2"><p className="text-xs text-stone-500">Kulinariniai gaminiai</p><p className="text-xl font-semibold">{fmtKg(tot.kulKg)} kg{tot.kulVnt ? ` + ${qf(tot.kulVnt)} vnt.` : ''}</p></div>
            </div>
            <div className="no-print flex flex-wrap items-end gap-2">
              <Field label="Gamybos cechas"><select className={`${inputCls.replace('w-full', '')} w-44`} value={wsF} onChange={(e) => setWsF(e.target.value)}><option value="">Visi cechai</option><option value="sakociai">Šakočių</option><option value="kulinarija">Kulinarinis</option></select></Field>
              {cur.status === 'draft' ? <>
                <Field label="Nurašyti iš sandėlio"><select className={`${inputCls.replace('w-full', '')} w-52`} value={wh} onChange={(e) => setWh(e.target.value)}><option value="">Visi (seniausia L savaitė)</option>{whs.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
                <button type="button" className={btnCls} disabled={!!busy || tot.unmapped > 0} title={tot.unmapped ? 'Priskirkite gaminio korteles šakočių prekėms' : ''}
                  onClick={() => window.confirm(`Formuoti išdavimą iš gamybos ${cur.doc_number} (${cur.doc_date}) ir nurašyti šakočių gaminius iš likučių?`) && act(() => postRestaurant(cur.period, wh ? +wh : null))}>Formuoti išdavimą ir nurašyti</button>
                <button type="button" className="rounded-md px-3 py-1.5 text-sm text-red-700 hover:bg-red-50" onClick={() => window.confirm(`Ištrinti ${cur.period} importą?`) && deleteRestaurant(cur.period).then(() => { setCur(null); loadList() }).catch((e) => setErr(errText(e)))}>Ištrinti importą</button>
              </> : <>
                <Badge tone="green">Nurašyta {cur.posted_at?.slice(0, 10)}</Badge>
                <button type="button" className={ghostBtnCls} onClick={() => window.confirm('Atšaukti nurašymą? Produkcijos likučiai bus atkurti.') && act(() => unpostRestaurant(cur.period))}>Atšaukti nurašymą</button>
              </>}
              {busy && <span className="text-sm text-blue-700">{busy}</span>}
            </div>
            {tot.unmapped > 0 && cur.status === 'draft' && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">Nesusietų šakočių prekių: <b>{tot.unmapped}</b> – pasirinkite gaminio kortelę (įsimenama kitiems mėnesiams).</p>}
            <Err msg={err} />
            <Table rows={lines} empty="Eilučių nėra" rowClass={(l) => (l.workshop === 'sakociai' && !l.packed_product_id ? 'bg-amber-50/70' : l.qty < 0 ? 'text-red-700' : '')} cols={[
              { header: 'Gam. kodas', render: (l) => l.presta_code ?? '—' },
              { header: 'Gaminys („Presta“)', render: (l) => <b>{l.presta_name}</b> },
              { header: 'Cechas', render: (l) => (cur.status === 'draft'
                ? <select className={`${inputCls.replace('w-full', '')} w-36`} value={l.workshop ?? ''} onChange={(e) => act(() => mapRestaurantLine(l.id, { workshop: e.target.value, packed_product_id: l.packed_product_id }))}><option value="sakociai">Šakočių</option><option value="kulinarija">Kulinarinis</option></select>
                : WS[l.workshop ?? ''] ?? '—') },
              { header: 'Gaminio kortelė', render: (l) => (l.workshop !== 'sakociai' ? <span className="text-xs text-stone-500">fiksuojama dokumente</span>
                : cur.status === 'draft'
                  ? <select className={`${inputCls.replace('w-full', '')} w-56 ${!l.packed_product_id ? 'border-amber-400' : ''}`} value={l.packed_product_id ?? ''} onChange={(e) => act(() => mapRestaurantLine(l.id, { workshop: 'sakociai', packed_product_id: e.target.value ? +e.target.value : null }))}>
                      <option value="">— susieti —</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  : l.packed_product?.name ?? '—') },
              { header: 'Kiekis', align: 'right', render: (l) => <b className="tabular-nums">{qf(l.qty)}</b> },
              { header: 'Mato vnt.', render: (l) => (l.unit === 'vnt' ? 'vnt.' : l.unit) },
              { header: cur.status === 'posted' ? 'Nurašyta' : 'Likutis', align: 'right', render: (l) => (cur.status === 'posted'
                ? <span className="text-xs">{(l.stock ?? []).map((s, i) => <span key={i} className="block">{s.units ? `${s.units} vnt. / ` : ''}{fmtKg(s.kg)} kg</span>)}</span>
                : l.packed_product_id ? <span className={`text-xs ${l.unit === 'vnt' && (l.stock_units ?? 0) < l.qty ? 'text-red-700' : 'text-stone-600'}`}>{l.stock_units ?? 0} vnt. / {fmtKg(l.stock_kg ?? 0)} kg</span> : '—') },
            ]} />
            <p className="text-xs text-stone-500">
              Dokumento tipas: išdavimas iš gamybos – restorano pardavimai. Likučiai nurašomi už tą mėnesį, kurį gaminiai parduoti ({cur.doc_date}), o ne už importo mėnesį.
              Šakočių gaminiai nurašomi iš produkcijos likučių (seniausia L savaitė pirma, judėjimo tipas „Restorano pardavimai“); kulinarijos gaminiai fiksuojami dokumente ir perduodami į „Pragma“
              (kulinarijos produkcijos likučių programoje dar nėra). Pardavimo pajamos neregistruojamos – jos jau yra „Presta“. Neigiami kiekiai – grąžinimai.
            </p>
          </div>
        )}
      </Card>
    </div>
  )
}
