import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  deleteTripSheet, deleteVehicle, errText, getFuelBalance, getTripDefaults, getTripSheets, getVehicles, getWorkers, lockTripSheet,
  saveTripSheet, saveVehicle,
  type FuelBalanceRow, type TripSheet, type Vehicle,
} from '../api'
import { Badge, Card, Err, Field, Table, btnCls, fmtDate, fmtEur, ghostBtnCls, inputCls, todayIso } from '../ui'
import { downloadCsv } from '../csv'
import { printElement } from '../print'

/**
 * Automobilių kelionės lapai: automobilis (markė, valst. Nr.), vairuotojas, išvykimo data, maršrutas, tikslas,
 * spidometras dienos pradžioje / pabaigoje, kuro likutis išvykstant, įpilta, sunaudota pagal normą (l/100 km),
 * likutis baigus darbą. Mėnesio kuro balansas - kiekvienam automobiliui.
 */

const VIEWS = [
  { id: 'sheets', label: 'Kelionės lapai' },
  { id: 'balance', label: 'Mėnesio kuro balansas' },
  { id: 'vehicles', label: 'Automobiliai' },
] as const
type View = (typeof VIEWS)[number]['id']

const FUEL_TYPES = ['dyzelinas', 'benzinas', 'dujos (LPG)', 'elektra']

const monthBounds = (m: string) => {
  const [y, mo] = m.split('-').map(Number)
  return { from: `${m}-01`, to: `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}` }
}
const fmtL = (n?: number | null) => fmtEur(n)
const fmtKm = (n?: number | null) => (n == null ? '—' : n.toLocaleString('lt-LT'))
const vLabel = (v?: Pick<Vehicle, 'make' | 'plate'> | null) => (v ? `${v.plate} · ${v.make}` : '—')

export default function TripSheetsPage() {
  const [view, setView] = useState<View>('sheets')
  const [month, setMonth] = useState(todayIso().slice(0, 7))
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [drivers, setDrivers] = useState<string[]>([])
  const [err, setErr] = useState<string | null>(null)

  const loadVehicles = () => getVehicles().then((r) => setVehicles(r.data)).catch((e) => setErr(errText(e)))
  useEffect(() => {
    loadVehicles()
    getWorkers().then((r) => setDrivers(r.data.filter((w) => w.is_active).map((w) => w.name))).catch(() => {})
  }, [])

  return (
    <div className="grid gap-4">
      <div className="no-print flex flex-wrap items-end gap-3">
        <div className="flex gap-1 rounded-lg bg-white p-1 ring-1 ring-stone-200">
          {VIEWS.map((v) => (
            <button key={v.id} type="button" onClick={() => setView(v.id)}
              className={`rounded-md px-3 py-1.5 text-sm ${view === v.id ? 'bg-amber-100 font-semibold text-stone-900' : 'text-stone-600 hover:bg-stone-50'}`}>
              {v.label}
            </button>
          ))}
        </div>
        {view !== 'vehicles' && (
          <Field label="Mėnuo">
            <input type="month" className={inputCls} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          </Field>
        )}
      </div>
      <Err msg={err} />

      {view === 'sheets' && <SheetsView month={month} vehicles={vehicles} drivers={drivers} onGoVehicles={() => setView('vehicles')} />}
      {view === 'balance' && <BalanceView month={month} />}
      {view === 'vehicles' && <VehiclesView vehicles={vehicles} drivers={drivers} reload={loadVehicles} />}
    </div>
  )
}

// ================= Kelionės lapai =================

const emptySheet = (vehicleId = '') => ({
  id: 0, vehicle_id: vehicleId, trip_date: todayIso(), driver: '', route: '', purpose: '',
  odometer_start: '', odometer_end: '', fuel_norm_l100: '', fuel_bought_l: '', fuel_doc: '', notes: '',
})

function SheetsView({ month, vehicles, drivers, onGoVehicles }: { month: string; vehicles: Vehicle[]; drivers: string[]; onGoVehicles: () => void }) {
  const [rows, setRows] = useState<TripSheet[]>([])
  const [vehicleFilter, setVehicleFilter] = useState('')
  const [f, setF] = useState(emptySheet())
  const [fuelStart, setFuelStart] = useState<number | null>(null)
  const [hasPrev, setHasPrev] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [printing, setPrinting] = useState<TripSheet | null>(null)
  const printRef = useRef<HTMLDivElement>(null)
  const { from, to } = monthBounds(month)
  const active = vehicles.filter((v) => v.is_active || String(v.id) === f.vehicle_id)

  const load = () => getTripSheets({ from, to, vehicle_id: vehicleFilter ? +vehicleFilter : undefined }).then((r) => setRows(r.data)).catch((e) => setErr(errText(e)))
  useEffect(() => { load() }, [month, vehicleFilter]) // eslint-disable-line react-hooks/exhaustive-deps

  // vienas aktyvus automobilis - parenkamas iš karto
  useEffect(() => {
    const act = vehicles.filter((v) => v.is_active)
    if (!f.vehicle_id && act.length === 1) setF((x) => ({ ...x, vehicle_id: String(act[0].id) }))
  }, [vehicles]) // eslint-disable-line react-hooks/exhaustive-deps

  // pasirinkus automobilį ir datą - spidometras ir kuro likutis iš ankstesnio lapo, norma - iš automobilio pagal sezoną
  useEffect(() => {
    if (!f.vehicle_id || !f.trip_date) { setFuelStart(null); return }
    getTripDefaults({ vehicle_id: +f.vehicle_id, date: f.trip_date, id: f.id || undefined }).then((r) => {
      const d = r.data
      setFuelStart(d.fuel_start_l)
      setHasPrev(d.has_previous)
      if (!f.id) {
        setF((x) => ({
          ...x,
          odometer_start: String(d.odometer_start),
          fuel_norm_l100: String(d.fuel_norm_l100),
          driver: x.driver || d.driver || '',
        }))
      }
    }).catch(() => setFuelStart(null))
  }, [f.vehicle_id, f.trip_date, f.id])

  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch })
  const km = f.odometer_end !== '' && f.odometer_start !== '' ? +f.odometer_end - +f.odometer_start : null
  const used = km != null && km >= 0 && f.fuel_norm_l100 !== '' ? Math.round(km * +f.fuel_norm_l100) / 100 : null
  const fuelEnd = fuelStart != null && used != null ? Math.round((fuelStart + (+f.fuel_bought_l || 0) - used) * 100) / 100 : null

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr(null)
    try {
      await saveTripSheet({
        vehicle_id: +f.vehicle_id, trip_date: f.trip_date, driver: f.driver.trim(), route: f.route.trim(), purpose: f.purpose.trim(),
        odometer_start: +f.odometer_start, odometer_end: +f.odometer_end, fuel_norm_l100: +f.fuel_norm_l100,
        fuel_bought_l: +f.fuel_bought_l || 0, fuel_doc: f.fuel_doc.trim() || null, notes: f.notes.trim() || null,
      }, f.id || undefined)
      setF({ ...emptySheet(f.vehicle_id), driver: f.driver })
      await load()
    } catch (e2) { setErr(errText(e2)) } finally { setBusy(false) }
  }

  const edit = (s: TripSheet) => {
    setF({
      id: s.id, vehicle_id: String(s.vehicle_id), trip_date: s.trip_date.slice(0, 10), driver: s.driver, route: s.route, purpose: s.purpose,
      odometer_start: String(s.odometer_start), odometer_end: String(s.odometer_end), fuel_norm_l100: String(s.fuel_norm_l100),
      fuel_bought_l: s.fuel_bought_l ? String(s.fuel_bought_l) : '', fuel_doc: s.fuel_doc ?? '', notes: s.notes ?? '',
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const act = async (fn: () => Promise<unknown>) => {
    setErr(null)
    try { await fn(); await load() } catch (e) { setErr(errText(e)) }
  }

  // pasirinktas lapas atvaizduojamas paslėptame bloke ir atspausdinamas atskirame rėmelyje
  useEffect(() => {
    if (!printing || !printRef.current) return
    printElement(printRef.current, `Kelionės lapas ${printing.vehicle?.plate ?? ''} ${fmtDate(printing.trip_date)}`)
    setPrinting(null)
  }, [printing])

  const toExcel = () => downloadCsv(`Kelionės_lapai_${month}`,
    ['Data', 'Valst. Nr.', 'Markė', 'Vairuotojas', 'Maršrutas', 'Kelionės tikslas', 'Spidometras pradžioje, km', 'Spidometras pabaigoje, km',
      'Nuvažiuota, km', 'Kuro likutis išvykstant, l', 'Įpilta (pirkta), l', 'Čekio / sąskaitos Nr.', 'Norma, l/100 km', 'Sunaudota pagal normą, l',
      'Likutis baigus darbą, l', 'Būsena', 'Pastabos'],
    rows.map((r) => [fmtDate(r.trip_date), r.vehicle?.plate, r.vehicle?.make, r.driver, r.route, r.purpose, r.odometer_start, r.odometer_end,
      r.km, r.fuel_start_l, r.fuel_bought_l, r.fuel_doc, r.fuel_norm_l100, r.fuel_used_l, r.fuel_end_l, r.is_locked ? 'Įspajamota' : 'Įvesta', r.notes]))

  const tot = useMemo(() => ({
    km: rows.reduce((s, r) => s + r.km, 0),
    bought: rows.reduce((s, r) => s + r.fuel_bought_l, 0),
    used: rows.reduce((s, r) => s + r.fuel_used_l, 0),
  }), [rows])

  return (
    <div className="grid gap-6">
      <Card title={f.id ? 'Taisyti kelionės lapą' : 'Naujas kelionės lapas'} icon="truck" noPrint>
        {!vehicles.length ? (
          <p className="text-sm text-stone-600">
            Pirmiausia įveskite automobilį skiltyje{' '}
            <button type="button" className="font-semibold text-amber-800 hover:underline" onClick={onGoVehicles}>„Automobiliai“</button>.
          </p>
        ) : (
          <form onSubmit={submit} className="grid gap-4 p-1">
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-[1.4fr_1fr_1.2fr]">
              <Field label="Automobilis (valst. Nr., markė)" required>
                <select className={inputCls} value={f.vehicle_id} onChange={(e) => set({ vehicle_id: e.target.value })} required>
                  <option value="">— pasirinkite —</option>
                  {active.map((v) => <option key={v.id} value={v.id}>{vLabel(v)}</option>)}
                </select>
              </Field>
              <Field label="Išvykimo data" required>
                <input type="date" className={inputCls} value={f.trip_date} onChange={(e) => set({ trip_date: e.target.value })} required />
              </Field>
              <Field label="Vairuotojas" required>
                <input className={inputCls} list="dl-drivers" maxLength={100} value={f.driver} onChange={(e) => set({ driver: e.target.value })} required />
                <datalist id="dl-drivers">{drivers.map((d) => <option key={d} value={d} />)}</datalist>
              </Field>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Maršrutas" required>
                <input className={inputCls} maxLength={255} placeholder="pvz. Alytus – Vilnius – Alytus" value={f.route} onChange={(e) => set({ route: e.target.value })} required />
              </Field>
              <Field label="Kelionės tikslas" required>
                <input className={inputCls} maxLength={255} placeholder="pvz. prekių pristatymas į parduotuves" value={f.purpose} onChange={(e) => set({ purpose: e.target.value })} required />
              </Field>
            </div>

            <div className="overflow-x-auto rounded-lg ring-1 ring-stone-200">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-[#F1EEE8] text-stone-800 [&>th]:px-3 [&>th]:py-2.5">
                    <th className="text-left" colSpan={3}>Spidometro parodymai, km</th>
                    <th className="border-l border-stone-300/60 text-left" colSpan={5}>Kuras, l</th>
                  </tr>
                  <tr className="bg-[#FAF8F5] text-xs text-stone-700 [&>th]:px-3 [&>th]:py-2">
                    <th className="text-left">Dienos pradžioje <span className="text-red-600">*</span></th>
                    <th className="text-left">Dienos pabaigoje <span className="text-red-600">*</span></th>
                    <th className="text-right">Nuvažiuota</th>
                    <th className="border-l border-stone-300/60 text-right">Likutis išvykstant</th>
                    <th className="text-left">Įpilta (pirkta)</th>
                    <th className="text-left">Norma, l/100 km <span className="text-red-600">*</span></th>
                    <th className="text-right">Sunaudota pagal normą</th>
                    <th className="text-right">Likutis baigus darbą</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="[&>td]:px-3 [&>td]:py-2.5">
                    <td><input type="number" min="0" step="1" className={`${inputCls} text-right`} value={f.odometer_start} onChange={(e) => set({ odometer_start: e.target.value })} required /></td>
                    <td><input type="number" min="0" step="1" className={`${inputCls} text-right`} value={f.odometer_end} onChange={(e) => set({ odometer_end: e.target.value })} required /></td>
                    <td className={`text-right text-base font-semibold tabular-nums ${km != null && km < 0 ? 'text-red-700' : ''}`}>{km == null ? '—' : fmtKm(km)}</td>
                    <td className="border-l border-stone-200 text-right tabular-nums">{fuelStart == null ? '—' : fmtL(fuelStart)}</td>
                    <td><input type="number" min="0" step="0.01" className={`${inputCls} text-right`} value={f.fuel_bought_l} onChange={(e) => set({ fuel_bought_l: e.target.value })} /></td>
                    <td><input type="number" min="0" step="0.01" className={`${inputCls} text-right`} value={f.fuel_norm_l100} onChange={(e) => set({ fuel_norm_l100: e.target.value })} required /></td>
                    <td className="text-right tabular-nums">{used == null ? '—' : fmtL(used)}</td>
                    <td className={`text-right text-base font-semibold tabular-nums ${fuelEnd != null && fuelEnd < 0 ? 'text-red-700' : ''}`}>{fuelEnd == null ? '—' : fmtL(fuelEnd)}</td>
                  </tr>
                </tbody>
              </table>
              <p className="border-t border-stone-100 px-3 py-1.5 text-xs text-stone-500">
                {hasPrev
                  ? 'Spidometras ir kuro likutis išvykstant paimti iš ankstesnio šio automobilio kelionės lapo.'
                  : 'Pirmas šio automobilio lapas – likutis išvykstant imamas iš automobilio kortelės (pradinis kuro likutis).'}
                {' '}Sunaudota = nuvažiuota km × norma / 100; likutis baigus darbą = likutis išvykstant + įpilta − sunaudota.
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-[1fr_2fr]">
              <Field label="Kuro čekio / sąskaitos Nr.">
                <input className={inputCls} maxLength={50} value={f.fuel_doc} onChange={(e) => set({ fuel_doc: e.target.value })} />
              </Field>
              <Field label="Pastabos">
                <input className={inputCls} maxLength={255} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
              </Field>
            </div>
            <div className="flex justify-end gap-2 border-t border-stone-100 pt-3">
              <button className={btnCls} disabled={busy}>{busy ? 'Saugoma…' : f.id ? 'Išsaugoti pakeitimus' : 'Išsaugoti'}</button>
              {f.id > 0 && <button type="button" className={ghostBtnCls} onClick={() => setF(emptySheet(f.vehicle_id))}>Atšaukti</button>}
            </div>
            <Err msg={err} />
          </form>
        )}
      </Card>

      <Card title={`Kelionės lapai · ${month}`} icon="route"
        actions={
          <span className="no-print flex flex-wrap items-center justify-end gap-2">
            <select className={`${inputCls.replace('w-full', '')} w-64`} value={vehicleFilter} onChange={(e) => setVehicleFilter(e.target.value)}>
              <option value="">Visi automobiliai</option>
              {vehicles.map((v) => <option key={v.id} value={v.id}>{vLabel(v)}</option>)}
            </select>
            <button type="button" className={ghostBtnCls} disabled={!rows.length} onClick={toExcel}>Excel</button>
          </span>
        }>
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            { label: 'Kelionės lapų', value: String(rows.length) },
            { label: 'Nuvažiuota, km', value: fmtKm(tot.km) },
            { label: 'Įpilta, l', value: fmtL(tot.bought) },
            { label: 'Sunaudota pagal normą, l', value: fmtL(tot.used) },
          ].map((t) => (
            <div key={t.label} className="rounded-lg bg-[#FAF9F7] px-4 py-3 ring-1 ring-stone-200">
              <div className="text-xs font-medium uppercase tracking-wide text-stone-500">{t.label}</div>
              <div className="mt-1 text-xl font-bold tabular-nums text-stone-900">{t.value}</div>
            </div>
          ))}
        </div>
        <Table
          rows={rows}
          empty="Šio mėnesio kelionės lapų nėra"
          rowClass={(r) => (r.warnings?.length ? 'bg-red-50/60' : f.id === r.id ? 'bg-amber-50' : '')}
          cols={[
            { header: 'Data', render: (r) => fmtDate(r.trip_date) },
            { header: 'Automobilis', render: (r) => <><b>{r.vehicle?.plate}</b><span className="block text-xs text-stone-500">{r.vehicle?.make}</span></> },
            { header: 'Vairuotojas', render: (r) => r.driver },
            { header: 'Maršrutas / tikslas', render: (r) => <>{r.route}<span className="block text-xs text-stone-500">{r.purpose}</span></> },
            { header: 'Spidometras', align: 'right', render: (r) => <span className="whitespace-nowrap">{fmtKm(r.odometer_start)} – {fmtKm(r.odometer_end)}</span> },
            { header: 'Km', align: 'right', render: (r) => <b>{fmtKm(r.km)}</b> },
            { header: 'Išvykstant, l', align: 'right', render: (r) => fmtL(r.fuel_start_l) },
            { header: 'Įpilta, l', align: 'right', render: (r) => <>{r.fuel_bought_l ? fmtL(r.fuel_bought_l) : '—'}{r.fuel_doc && <span className="block text-xs text-stone-500">{r.fuel_doc}</span>}</> },
            { header: 'Norma', align: 'right', render: (r) => fmtL(r.fuel_norm_l100) },
            { header: 'Sunaudota, l', align: 'right', render: (r) => fmtL(r.fuel_used_l) },
            { header: 'Baigus, l', align: 'right', render: (r) => <b className={r.fuel_end_l < 0 ? 'text-red-700' : ''}>{fmtL(r.fuel_end_l)}</b> },
            { header: 'Būsena', align: 'center', render: (r) => (
              <span className="grid justify-items-center gap-1">
                {r.is_locked ? <Badge tone="green">Įspajamota</Badge> : <Badge>Įvesta</Badge>}
                {r.warnings?.map((w) => <span key={w} className="text-xs text-red-700">{w}</span>)}
              </span>
            ) },
            { header: 'Veiksmai', align: 'center', render: (r) => (
              <span className="no-print flex justify-center gap-3 whitespace-nowrap text-sm">
                <button className="text-stone-700 hover:underline" onClick={() => setPrinting(r)}>Spausdinti</button>
                {!r.is_locked && <button className="text-stone-700 hover:underline" onClick={() => edit(r)}>Taisyti</button>}
                <button className={r.is_locked ? 'text-blue-600 hover:underline' : 'text-stone-700 hover:underline'} onClick={() => act(() => lockTripSheet(r.id))}>
                  {r.is_locked ? 'Atrakinti' : 'Įspajamoti'}
                </button>
                {!r.is_locked && <button className="text-red-600 hover:underline" onClick={() => window.confirm('Ištrinti kelionės lapą? Vėlesnių lapų kuro likučiai bus perskaičiuoti.') && act(() => deleteTripSheet(r.id))}>Trinti</button>}
              </span>
            ) },
          ]}
        />
      </Card>
      {printing && <div className="hidden"><div ref={printRef}><TripSheetPrint s={printing} /></div></div>}
    </div>
  )
}

/** Spausdinamas vieno kelionės lapo vaizdas (A4) su parašų vietomis. */
function TripSheetPrint({ s }: { s: TripSheet }) {
  const cellL = { textAlign: 'left' as const, fontWeight: 500, padding: '6px 10px', border: '1px solid #999', width: '45%' }
  const cellR = { padding: '6px 10px', border: '1px solid #999' }
  const row = (label: string, value: ReactNode) => <tr><th style={cellL}>{label}</th><td style={cellR}>{value}</td></tr>
  const box = { borderCollapse: 'collapse' as const, width: '100%', fontSize: 13, marginTop: 12 }
  return (
    <div style={{ fontFamily: 'Arial, sans-serif', color: '#000' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
        <span>UAB „Romnesa“</span><span>Kelionės lapas Nr. {s.id}</span>
      </div>
      <h1 style={{ textAlign: 'center', fontSize: 20, fontWeight: 700, margin: '14px 0 4px' }}>AUTOMOBILIO KELIONĖS LAPAS</h1>
      <p style={{ textAlign: 'center', fontSize: 13, margin: 0 }}>{fmtDate(s.trip_date)}</p>
      <table style={box}><tbody>
        {row('Automobilio markė', s.vehicle?.make ?? '—')}
        {row('Valstybinis numeris', <b>{s.vehicle?.plate ?? '—'}</b>)}
        {row('Vairuotojas', s.driver)}
        {row('Išvykimo data', fmtDate(s.trip_date))}
        {row('Maršrutas', s.route)}
        {row('Kelionės tikslas', s.purpose)}
      </tbody></table>
      <table style={box}><tbody>
        {row('Spidometro parodymai dienos pradžioje, km', fmtKm(s.odometer_start))}
        {row('Spidometro parodymai dienos pabaigoje, km', fmtKm(s.odometer_end))}
        {row('Nuvažiuota, km', <b>{fmtKm(s.km)}</b>)}
      </tbody></table>
      <table style={box}><tbody>
        {row('Kuro likutis išvykstant, l', fmtL(s.fuel_start_l))}
        {row('Pirkta degalų, l', `${fmtL(s.fuel_bought_l)}${s.fuel_doc ? ` (${s.fuel_doc})` : ''}`)}
        {row('Kuro sunaudojimo norma, l/100 km', fmtL(s.fuel_norm_l100))}
        {row('Sunaudota pagal normą, l', fmtL(s.fuel_used_l))}
        {row('Kuro likutis baigus darbą, l', <b>{fmtL(s.fuel_end_l)}</b>)}
      </tbody></table>
      {s.notes && <p style={{ fontSize: 13, marginTop: 12 }}>Pastabos: {s.notes}</p>}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 40, marginTop: 48, fontSize: 12 }}>
        {['Vairuotojas', 'Atsakingas asmuo'].map((t) => (
          <div key={t} style={{ borderTop: '1px solid #000', paddingTop: 4 }}>{t} (vardas, pavardė, parašas)</div>
        ))}
      </div>
    </div>
  )
}

// ================= Mėnesio kuro balansas =================

function BalanceView({ month }: { month: string }) {
  const [rows, setRows] = useState<FuelBalanceRow[]>([])
  const [err, setErr] = useState<string | null>(null)
  const { from, to } = monthBounds(month)
  useEffect(() => { getFuelBalance({ from, to }).then((r) => setRows(r.data)).catch((e) => setErr(errText(e))) }, [from, to])

  const sum = (k: 'km' | 'fuel_start_l' | 'fuel_bought_l' | 'fuel_used_l' | 'fuel_end_l') => rows.reduce((s, r) => s + r[k], 0)
  const round2 = (n: number) => Math.round(n * 100) / 100

  const toExcel = () => downloadCsv(`Kuro_balansas_${month}`,
    ['Valst. Nr.', 'Markė', 'Kuro rūšis', 'Vairuotojai', 'Kelionės lapų', 'Norma, l/100 km', 'Spidometras mėn. pradžioje', 'Spidometras mėn. pabaigoje',
      'Nuvažiuota per mėnesį, km', 'Likutis mėn. pradžioje, l', 'Įpilta per mėnesį, l', 'Sunaudota pagal normą, l', 'Likutis mėn. pabaigoje, l'],
    [
      ...rows.map((r) => [r.vehicle.plate, r.vehicle.make, r.vehicle.fuel_type, r.drivers.join(', '), r.sheets, r.vehicle.fuel_norm_l100,
        r.odometer_start, r.odometer_end, r.km, r.fuel_start_l, r.fuel_bought_l, r.fuel_used_l, r.fuel_end_l]),
      ['Iš viso', '', '', '', rows.reduce((t, r) => t + r.sheets, 0), '', '', '', sum('km'),
        round2(sum('fuel_start_l')), round2(sum('fuel_bought_l')), round2(sum('fuel_used_l')), round2(sum('fuel_end_l'))],
    ])

  return (
    <Card title={`Mėnesio kuro balansas · ${month}`} icon="chart"
      actions={<button type="button" className={`${ghostBtnCls} no-print`} disabled={!rows.length} onClick={toExcel}>Excel</button>}>
      <Err msg={err} />
      {!rows.length ? <p className="py-4 text-center text-sm text-stone-400">Automobilių nėra</p> : (
        <div className="overflow-x-auto rounded-lg ring-1 ring-stone-200">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-[#F1EEE8] text-stone-800 [&>th]:px-3 [&>th]:py-2.5">
                <th className="text-left">Automobilis</th>
                <th className="text-left">Vairuotojai</th>
                <th className="text-right">Norma, l/100 km</th>
                <th className="text-right">Spidometras mėn. pradžioje / pabaigoje</th>
                <th className="text-right">Nuvažiuota per mėnesį, km</th>
                <th className="text-right">Likutis mėn. pradžioje, l</th>
                <th className="text-right">Įpilta per mėnesį, l</th>
                <th className="text-right">Sunaudota pagal normą, l</th>
                <th className="text-right">Likutis mėn. pabaigoje, l</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.vehicle.id} className="border-t border-stone-100 [&>td]:px-3 [&>td]:py-2">
                  <td><b>{r.vehicle.plate}</b><span className="block text-xs text-stone-500">{r.vehicle.make} · {r.vehicle.fuel_type}</span></td>
                  <td className="text-xs">{r.drivers.join(', ') || '—'}<span className="block text-stone-500">lapų {r.sheets}{r.unlocked > 0 && `, neįspajamota ${r.unlocked}`}</span></td>
                  <td className="text-right tabular-nums">{fmtL(r.vehicle.fuel_norm_l100)}</td>
                  <td className="text-right tabular-nums whitespace-nowrap">{fmtKm(r.odometer_start)} / {fmtKm(r.odometer_end)}</td>
                  <td className="text-right font-semibold tabular-nums">{fmtKm(r.km)}</td>
                  <td className="text-right tabular-nums">{fmtL(r.fuel_start_l)}</td>
                  <td className="text-right tabular-nums">{fmtL(r.fuel_bought_l)}</td>
                  <td className="text-right tabular-nums">{fmtL(r.fuel_used_l)}</td>
                  <td className={`text-right font-bold tabular-nums ${r.fuel_end_l < 0 ? 'text-red-700' : ''}`}>{fmtL(r.fuel_end_l)}</td>
                </tr>
              ))}
              {rows.length > 1 && (
                <tr className="border-t-2 border-stone-300 bg-amber-50 font-bold [&>td]:px-3 [&>td]:py-2">
                  <td colSpan={4}>Iš viso</td>
                  <td className="text-right tabular-nums">{fmtKm(sum('km'))}</td>
                  <td className="text-right tabular-nums">{fmtL(sum('fuel_start_l'))}</td>
                  <td className="text-right tabular-nums">{fmtL(sum('fuel_bought_l'))}</td>
                  <td className="text-right tabular-nums">{fmtL(sum('fuel_used_l'))}</td>
                  <td className="text-right tabular-nums">{fmtL(sum('fuel_end_l'))}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-stone-500">
        Likutis mėnesio pabaigoje = likutis mėnesio pradžioje + įpilta per mėnesį − sunaudota pagal nustatytą kuro normą (nuvažiuoti km × norma / 100).
      </p>
    </Card>
  )
}

// ================= Automobiliai =================

const emptyVehicle = () => ({
  id: 0, make: '', plate: '', fuel_type: 'dyzelinas', fuel_norm_l100: '', fuel_norm_winter_l100: '', initial_odometer: '', initial_fuel_l: '',
  default_driver: '', is_active: true, notes: '',
})

function VehiclesView({ vehicles, drivers, reload }: { vehicles: Vehicle[]; drivers: string[]; reload: () => Promise<unknown> }) {
  const [f, setF] = useState(emptyVehicle())
  const [err, setErr] = useState<string | null>(null)
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch })

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    try {
      await saveVehicle({
        make: f.make.trim(), plate: f.plate.trim(), fuel_type: f.fuel_type, fuel_norm_l100: +f.fuel_norm_l100,
        fuel_norm_winter_l100: f.fuel_norm_winter_l100 === '' ? null : +f.fuel_norm_winter_l100,
        initial_odometer: +f.initial_odometer || 0, initial_fuel_l: +f.initial_fuel_l || 0,
        default_driver: f.default_driver.trim() || null, is_active: f.is_active, notes: f.notes.trim() || null,
      }, f.id || undefined)
      setF(emptyVehicle())
      await reload()
    } catch (e2) { setErr(errText(e2)) }
  }

  const edit = (v: Vehicle) => setF({
    id: v.id, make: v.make, plate: v.plate, fuel_type: v.fuel_type, fuel_norm_l100: String(v.fuel_norm_l100),
    fuel_norm_winter_l100: v.fuel_norm_winter_l100 == null ? '' : String(v.fuel_norm_winter_l100),
    initial_odometer: String(v.initial_odometer), initial_fuel_l: String(v.initial_fuel_l), default_driver: v.default_driver ?? '',
    is_active: v.is_active, notes: v.notes ?? '',
  })

  const remove = async (v: Vehicle) => {
    if (!window.confirm(`Ištrinti automobilį ${v.plate}?`)) return
    setErr(null)
    try { await deleteVehicle(v.id); await reload() } catch (e) { setErr(errText(e)) }
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
      <Card title="Automobiliai" icon="truck">
        <Table
          rows={vehicles}
          empty="Automobilių dar nėra"
          rowClass={(v) => (v.is_active ? (f.id === v.id ? 'bg-amber-50' : '') : 'text-stone-400')}
          cols={[
            { header: 'Valst. Nr.', render: (v) => <b className="whitespace-nowrap">{v.plate}</b> },
            { header: 'Markė, modelis', render: (v) => v.make },
            { header: 'Kuras', render: (v) => v.fuel_type },
            { header: 'Norma vasarą, l/100 km', align: 'right', render: (v) => fmtL(v.fuel_norm_l100) },
            { header: 'Norma žiemą, l/100 km', align: 'right', render: (v) => (v.fuel_norm_winter_l100 == null ? '—' : fmtL(v.fuel_norm_winter_l100)) },
            { header: 'Pradinis spidometras', align: 'right', render: (v) => fmtKm(v.initial_odometer) },
            { header: 'Pradinis kuro likutis, l', align: 'right', render: (v) => fmtL(v.initial_fuel_l) },
            { header: 'Vairuotojas', render: (v) => v.default_driver ?? '—' },
            { header: 'Lapų', align: 'right', render: (v) => v.trip_sheets_count ?? 0 },
            { header: 'Būsena', align: 'center', render: (v) => (v.is_active ? <Badge tone="green">Aktyvus</Badge> : <Badge>Neaktyvus</Badge>) },
            { header: 'Veiksmai', align: 'center', render: (v) => (
              <span className="no-print flex justify-center gap-3 whitespace-nowrap text-sm">
                <button className="text-stone-700 hover:underline" onClick={() => edit(v)}>Taisyti</button>
                {!v.trip_sheets_count && <button className="text-red-600 hover:underline" onClick={() => remove(v)}>Trinti</button>}
              </span>
            ) },
          ]}
        />
      </Card>

      <Card title={f.id ? 'Taisyti automobilį' : 'Naujas automobilis'} icon="plus" noPrint>
        <form onSubmit={submit} className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Valstybinis numeris" required><input className={`${inputCls} uppercase`} maxLength={20} value={f.plate} onChange={(e) => set({ plate: e.target.value })} required /></Field>
            <Field label="Markė, modelis" required><input className={inputCls} maxLength={100} placeholder="pvz. VW Crafter" value={f.make} onChange={(e) => set({ make: e.target.value })} required /></Field>
            <Field label="Kuro rūšis" required>
              <select className={inputCls} value={f.fuel_type} onChange={(e) => set({ fuel_type: e.target.value })}>
                {FUEL_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                {!FUEL_TYPES.includes(f.fuel_type) && <option value={f.fuel_type}>{f.fuel_type}</option>}
              </select>
            </Field>
            <Field label="Kuro norma vasarą, l/100 km" required><input type="number" min="0" step="0.01" className={inputCls} value={f.fuel_norm_l100} onChange={(e) => set({ fuel_norm_l100: e.target.value })} required /></Field>
            <Field label="Kuro norma žiemą, l/100 km"><input type="number" min="0" step="0.01" className={inputCls} placeholder="kaip vasarą" value={f.fuel_norm_winter_l100} onChange={(e) => set({ fuel_norm_winter_l100: e.target.value })} /></Field>
            <Field label="Spidometras pradedant apskaitą, km"><input type="number" min="0" step="1" className={inputCls} value={f.initial_odometer} onChange={(e) => set({ initial_odometer: e.target.value })} /></Field>
            <Field label="Kuro likutis pradedant apskaitą, l"><input type="number" min="0" step="0.01" className={inputCls} value={f.initial_fuel_l} onChange={(e) => set({ initial_fuel_l: e.target.value })} /></Field>
          </div>
          <Field label="Pagrindinis vairuotojas">
            <input className={inputCls} list="dl-vdrivers" maxLength={100} value={f.default_driver} onChange={(e) => set({ default_driver: e.target.value })} />
            <datalist id="dl-vdrivers">{drivers.map((d) => <option key={d} value={d} />)}</datalist>
          </Field>
          <Field label="Pastabos"><input className={inputCls} maxLength={255} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.is_active} onChange={(e) => set({ is_active: e.target.checked })} /> Aktyvus</label>
          <div className="flex gap-2">
            <button className={btnCls}>{f.id ? 'Išsaugoti pakeitimus' : 'Pridėti automobilį'}</button>
            {f.id > 0 && <button type="button" className={ghostBtnCls} onClick={() => setF(emptyVehicle())}>Atšaukti</button>}
          </div>
          <p className="text-xs text-stone-500">Kuro norma kelionės lapui paimama iš automobilio pagal lapo datą: gruodžio–vasario mėn. – žiemos norma (jei įvesta), kitais mėnesiais – vasaros. Konkrečiame lape normą galima pakeisti. Patvirtinus naujas normas (pvz. kitais metais), jas tiesiog įveskite čia – jos bus taikomos naujiems lapams, o jau išsaugoti lapai lieka su ta norma, pagal kurią buvo užpildyti.</p>
          <Err msg={err} />
        </form>
      </Card>
    </div>
  )
}
