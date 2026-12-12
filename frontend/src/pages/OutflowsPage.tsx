import { useEffect, useState, type FormEvent } from 'react'
import { AUTO_OUTFLOW_TYPES, createOutflow, deleteRecord, getBatches, getOutflows, toggleLock, errText, OUTFLOW_TYPES, WRITEOFF_REASONS, type MaterialBatch, type MaterialOutflow, type OutflowType, type WriteoffReason } from '../api'
import { Badge, Card, Err, Field, Table, btnCls, fmtDate, fmtEur, fmtKg, inputCls, todayIso } from '../ui'

const TYPE_TONE: Record<string, 'red' | 'blue' | 'green' | 'amber'> = { writeoff: 'red', transfer: 'blue', kitchen: 'green', egg_breaking: 'amber', employee_sale: 'amber' }
const DEST_LABEL: Record<OutflowType, string> = { writeoff: 'Paaiškinimas', transfer: 'Kam (cehas)', kitchen: 'Kam (virtuvė)' }

// Perduoti / nurašyti galima tik iš neužrakintos partijos su likučiu (nebegaliojančią - nurašyti)
const available = (b: MaterialBatch) => (b.balance_kg ?? 0) > 0 && !b.is_locked

export default function OutflowsPage() {
  const [rows, setRows] = useState<MaterialOutflow[]>([])
  const [batches, setBatches] = useState<MaterialBatch[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [f, setF] = useState({
    outflow_date: todayIso(),
    material_batch_id: '', qty_kg: '', outflow_type: 'writeoff' as OutflowType, reason: '' as WriteoffReason | '',
    destination: '', document_number: '', notes: '',
  })

  const load = () => getOutflows().then((r) => setRows(r.data.data)).catch(() => setErr('Nepavyko užkrauti'))

  useEffect(() => {
    load()
    getBatches().then((r) => setBatches(r.data.data.filter(available)))
  }, [])

  const selected = batches.find((b) => String(b.id) === f.material_batch_id)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr(null)
    try {
      await createOutflow({ ...f, material_batch_id: +f.material_batch_id, qty_kg: +f.qty_kg, reason: f.outflow_type === 'writeoff' ? f.reason : null })
      setF({ ...f, qty_kg: '', document_number: '', notes: '' })
      await load()
      const r = await getBatches()
      setBatches(r.data.data.filter(available))
    } catch (e2) { setErr(errText(e2)) } finally { setBusy(false) }
  }

  const doLock = async (o: MaterialOutflow) => {
    try { await toggleLock('material-outflows', o.id); await load() } catch (e) { setErr(errText(e)) }
  }

  const doDelete = async (o: MaterialOutflow) => {
    if (!window.confirm(`Trinti įrašą #${o.id}? Partijos likutis grįš.`)) return
    try { await deleteRecord('material-outflows', o.id); await load() } catch (e) { setErr(errText(e)) }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px] print-grid-1">
      <Card title="Žaliavų perdavimai / nurašymai" icon="route">
        <Table
          cols={[
            { header: 'Data', render: (o) => fmtDate(o.outflow_date) },
            { header: 'Tipas', render: (o) => (
                <Badge tone={TYPE_TONE[o.outflow_type] ?? 'stone'}>{(OUTFLOW_TYPES as Record<string, string>)[o.outflow_type] ?? AUTO_OUTFLOW_TYPES[o.outflow_type] ?? o.outflow_type}</Badge>
              ) },
            { header: 'Partija', render: (o) => o.material_batch?.batch_number },
            { header: 'Žaliava', render: (o) => o.material_batch?.raw_material?.name },
            { header: 'Kg', align: 'right', render: (o) => fmtKg(o.qty_kg) },
            { header: 'Vertė €', align: 'right', render: (o) => fmtEur(o.value_eur) },
            { header: 'Kam / priežastis', render: (o) => [o.reason ? WRITEOFF_REASONS[o.reason] : null, o.destination].filter(Boolean).join(' · ') || '—' },
            { header: 'Dok.', render: (o) => o.document_number ?? '—' },
            { header: 'Aktas', render: (o) => o.writeoff_act ? <Badge tone="red">{o.writeoff_act.act_number}</Badge> : '—' },
            { header: '', render: (o) => (
              <span className="flex justify-end gap-1 whitespace-nowrap">
                {o.is_locked && <Badge tone="green">Įspajamota</Badge>}
                <button className="rounded px-2 py-0.5 text-xs text-stone-600 hover:bg-stone-100" onClick={() => doLock(o)}>{o.is_locked ? 'atrakinti' : 'įspajamoti'}</button>
                {!o.is_locked && <button className="rounded px-2 py-0.5 text-xs text-red-600 hover:bg-red-50" onClick={() => doDelete(o)}>trinti</button>}
              </span>
            ) },
          ]}
          rows={rows}
        />
      </Card>

      <Card title="Registruoti perdavimą / nurašymą" icon="truck" noPrint>
        <form onSubmit={submit} className="grid gap-3">
          <Field label="Data"><input type="date" className={inputCls} value={f.outflow_date} onChange={(e) => setF({ ...f, outflow_date: e.target.value })} required /></Field>
          <Field label="Partija">
            <select className={inputCls} value={f.material_batch_id} onChange={(e) => setF({ ...f, material_batch_id: e.target.value })} required>
              <option value="">— pasirinkite —</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.batch_number} · {b.raw_material?.name} · liko {fmtKg(b.balance_kg)} kg
                </option>
              ))}
            </select>
          </Field>
          {selected && <p className="text-xs text-stone-500">Likučio limitas: {fmtKg(selected.balance_kg)} kg</p>}
          <Field label="Kiekis, kg"><input type="number" step="0.001" min="0.001" max={selected?.balance_kg} className={inputCls} value={f.qty_kg} onChange={(e) => setF({ ...f, qty_kg: e.target.value })} required /></Field>
          <Field label="Tipas">
            <select className={inputCls} value={f.outflow_type}
              onChange={(e) => {
                const t = e.target.value as OutflowType
                setF({ ...f, outflow_type: t, destination: t === 'kitchen' && !f.destination ? 'Virtuvė' : f.destination })
              }}>
              {Object.entries(OUTFLOW_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          {f.outflow_type === 'writeoff' && (
            <Field label="Nurašymo priežastis">
              <select className={inputCls} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value as WriteoffReason })} required>
                <option value="">— pasirinkite —</option>
                {Object.entries(WRITEOFF_REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
          )}
          <Field label={DEST_LABEL[f.outflow_type]}><input className={inputCls} value={f.destination} onChange={(e) => setF({ ...f, destination: e.target.value })} placeholder="Cehas arba priežastis" /></Field>
          <Field label="Dok. Nr."><input className={inputCls} value={f.document_number} onChange={(e) => setF({ ...f, document_number: e.target.value })} /></Field>
          <button className={btnCls} disabled={busy}>{busy ? 'Saugoma…' : 'Registruoti'}</button>
          <Err msg={err} />
        </form>
      </Card>
    </div>
  )
}
