import { useEffect, useState, type FormEvent } from 'react'
import {
  deleteIntermediateDistribution, errText, getIntermediateBalance, getIntermediateDistributions, lockIntermediateDistribution,
  saveIntermediateDistribution, type IntermediateBalanceRow, type IntermediateDistribution, type PackedProduct, type Shop,
} from '../api'
import BlsPlanCard from './BlsPlanCard'
import { Badge, Card, Err, Field, Table, btnCls, fmtDate, fmtKg, inputCls, todayIso } from '../ui'

/**
 * Tarpinis sandėlis (BLS). Išvežimas į BLS (judėjimas „Išvežimas į parduotuvę“ su krovinio važtaraščiu)
 * „Romnesos“ sandėlio likutį sumažina vieną kartą. Čia registruojamas BLS paskirstymas parduotuvėms
 * pagal gautas sąskaitas - jis mažina tik BLS likutį, „Romnesos“ likučio antrą kartą nenurašo.
 * BLS sandėlyje tik kintamo svorio prekės, todėl kiekis - kilogramais (vienetai neprivalomi).
 */
export default function IntermediateCard({ shops, packed, refreshKey }: { shops: Shop[]; packed: PackedProduct[]; refreshKey: number }) {
  const inter = shops.filter((s) => s.is_intermediate)
  const [bal, setBal] = useState<IntermediateBalanceRow[]>([])
  const [rows, setRows] = useState<IntermediateDistribution[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const empty = { distribution_date: todayIso(), shop_id: '', destination: '', packed_product_id: '', qty_kg: '', qty_units: '', document_number: '', notes: '' }
  const [f, setF] = useState(empty)

  const load = () => {
    getIntermediateBalance().then((r) => setBal(r.data)).catch((e) => setErr(errText(e)))
    getIntermediateDistributions({}).then((r) => setRows(r.data)).catch(() => {})
  }
  useEffect(() => { load() }, [refreshKey])
  useEffect(() => { if (!f.shop_id && inter.length === 1) setF((x) => ({ ...x, shop_id: String(inter[0].id) })) }, [inter.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (p: Partial<typeof f>) => setF({ ...f, ...p })
  const avail = bal.find((b) => String(b.shop_id) === f.shop_id && String(b.packed_product_id) === f.packed_product_id)?.balance_kg ?? 0
  const productsInShop = bal.filter((b) => String(b.shop_id) === f.shop_id && b.balance_kg > 0.0005)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr(null)
    try {
      await saveIntermediateDistribution({
        distribution_date: f.distribution_date, shop_id: +f.shop_id, destination: f.destination.trim(), packed_product_id: +f.packed_product_id,
        qty_kg: +f.qty_kg, qty_units: f.qty_units ? +f.qty_units : null, document_number: f.document_number.trim() || null, notes: f.notes.trim() || null,
      })
      setF({ ...empty, shop_id: f.shop_id, distribution_date: f.distribution_date })
      load()
    } catch (e2) { setErr(errText(e2)) } finally { setBusy(false) }
  }
  const act = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); load() } catch (e) { setErr(errText(e)) } }

  if (!inter.length) {
    return (
      <Card title="Tarpinis sandėlis (BLS)" icon="box">
        <p className="text-sm text-stone-600">Nė vienas pirkėjas nepažymėtas kaip tarpinis sandėlis. Tai galima padaryti skiltyje „Klasifikatoriai → Parduotuvės“ (stulpelis „Tipas“).</p>
      </Card>
    )
  }

  return (
    <div className="grid gap-6">
    <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
      <Card title="Tarpinis sandėlis (BLS) – likučiai" icon="box">
        <Table
          rows={bal.map((b, i) => ({ ...b, id: i + 1 }))}
          empty="Į tarpinį sandėlį dar nieko neišvežta"
          rowClass={(b) => (b.balance_kg < 0 ? 'bg-red-50' : '')}
          cols={[
            { header: 'Sandėlis', render: (b) => <b>{b.shop}</b> },
            { header: 'Fasuotas produktas', render: (b) => b.product },
            { header: 'Išvežta į BLS, kg', align: 'right', render: (b) => <>{fmtKg(b.shipped_kg)}<span className="block text-xs text-stone-500">{b.shipped_units} vnt.</span></> },
            { header: 'Paskirstyta parduotuvėms, kg', align: 'right', render: (b) => fmtKg(b.distributed_kg) },
            { header: 'Likutis BLS, kg', align: 'right', render: (b) => <b className={b.balance_kg < 0 ? 'text-red-700' : ''}>{fmtKg(b.balance_kg)}</b> },
            { header: 'Paskutinis išvežimas / paskirstymas', render: (b) => <span className="text-xs">{fmtDate(b.last_in)} / {fmtDate(b.last_out)}</span> },
          ]}
        />
        <p className="mt-2 text-xs text-stone-500">
          „Romnesos“ sandėlio likutis mažinamas vieną kartą – registruojant išvežimą į BLS (judėjimas „Išvežimas į parduotuvę“ su krovinio važtaraščio Nr.).
          Paskirstymas parduotuvėms pagal iš BLS gautas sąskaitas mažina tik BLS likutį.
        </p>

        <h3 className="mb-2 mt-5 text-sm font-semibold text-stone-800">Paskirstymo įrašai</h3>
        <Table
          rows={rows}
          empty="Paskirstymų dar nėra"
          cols={[
            { header: 'Data', render: (r) => fmtDate(r.distribution_date) },
            { header: 'Iš', render: (r) => r.shop?.name },
            { header: 'Parduotuvė', render: (r) => r.destination },
            { header: 'Produktas', render: (r) => r.packed_product?.name },
            { header: 'Kiekis, kg', align: 'right', render: (r) => <><b>{fmtKg(r.qty_kg ?? 0)}</b>{r.qty_units ? <span className="block text-xs text-stone-500">{r.qty_units} vnt.</span> : null}</> },
            { header: 'Sąskaitos Nr.', render: (r) => r.document_number ?? '—' },
            { header: 'Būsena', align: 'center', render: (r) => (r.is_locked ? <Badge tone="green">Įspajamota</Badge> : <Badge>Įvesta</Badge>) },
            { header: 'Veiksmai', align: 'center', render: (r) => (
              <span className="no-print flex justify-center gap-3 whitespace-nowrap text-sm">
                <button className={r.is_locked ? 'text-blue-600 hover:underline' : 'text-stone-700 hover:underline'} onClick={() => act(() => lockIntermediateDistribution(r.id))}>
                  {r.is_locked ? 'Atrakinti' : 'Įspajamoti'}
                </button>
                {!r.is_locked && <button className="text-red-600 hover:underline" onClick={() => window.confirm('Ištrinti paskirstymo įrašą?') && act(() => deleteIntermediateDistribution(r.id))}>Trinti</button>}
              </span>
            ) },
          ]}
        />
      </Card>

      <Card title="Paskirstymas iš BLS parduotuvei" icon="plus" noPrint>
        <form onSubmit={submit} className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Data" required><input type="date" className={inputCls} value={f.distribution_date} onChange={(e) => set({ distribution_date: e.target.value })} required /></Field>
            <Field label="Tarpinis sandėlis" required>
              <select className={inputCls} value={f.shop_id} onChange={(e) => set({ shop_id: e.target.value, packed_product_id: '' })} required>
                <option value="">— pasirinkite —</option>
                {inter.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Parduotuvė, kuriai paskirstyta" required>
            <input className={inputCls} maxLength={150} placeholder="pvz. Maxima, Ignalina" value={f.destination} onChange={(e) => set({ destination: e.target.value })} required />
          </Field>
          <Field label="Fasuotas produktas" required>
            <select className={inputCls} value={f.packed_product_id} onChange={(e) => set({ packed_product_id: e.target.value })} required>
              <option value="">— pasirinkite —</option>
              {productsInShop.map((b) => <option key={b.packed_product_id} value={b.packed_product_id}>{b.product} (liko {fmtKg(b.balance_kg)} kg)</option>)}
              {!productsInShop.length && packed.length > 0 && <option value="" disabled>BLS likučio nėra</option>}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Kiekis, kg" required>
              <input type="number" min="0.001" max={avail || undefined} step="0.001" className={inputCls} value={f.qty_kg} onChange={(e) => set({ qty_kg: e.target.value })} required />
            </Field>
            <Field label="Gautos sąskaitos Nr."><input className={inputCls} maxLength={50} value={f.document_number} onChange={(e) => set({ document_number: e.target.value })} /></Field>
          </div>
          <Field label="Vienetų (neprivaloma)"><input type="number" min="1" step="1" className={inputCls} value={f.qty_units} onChange={(e) => set({ qty_units: e.target.value })} /></Field>
          <Field label="Pastabos"><input className={inputCls} maxLength={255} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
          <button className={btnCls} disabled={busy}>{busy ? 'Saugoma…' : 'Registruoti paskirstymą'}</button>
          <Err msg={err} />
        </form>
      </Card>
    </div>
    <BlsPlanCard shops={inter} packed={packed} refreshKey={refreshKey} />
    </div>
  )
}
