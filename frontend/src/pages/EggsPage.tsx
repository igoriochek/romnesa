import { useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  deleteEggBreaking, errText, getEggBreakings, getEggStock, getWorkers, lockEggBreaking, saveEggBreaking,
  type EggBreaking, type EggStock, type Worker,
} from '../api'
import { downloadCsv } from '../csv'
import { Badge, Card, Err, Field, Table, btnCls, fmtDate, fmtEur, fmtKg, ghostBtnCls, inputCls, todayIso } from '../ui'

/**
 * Kiaušinių apskaita (aprašas „Romnesa_kiausiniu_apskaita_IT“):
 * sveiki kiaušiniai apskaitomi vienetais, mušimo operacija nurašo sunaudotus vienetus ir pajamuoja kiaušinių masę kg
 * (pilni kibiriukai × kibiriuko masė + papildoma masė). Vidutinė kiaušinio masė skaičiuojama iš faktinių duomenų –
 * pastovaus koeficiento nėra. Viena operacija atnaujina sandėlį, gamybą (masės partija), atsekamumą ir darbo užmokestį.
 */

const nf = (n: number | null | undefined, d = 0) => (n == null ? '—' : n.toLocaleString('lt-LT', { minimumFractionDigits: d, maximumFractionDigits: d }))
const num = (s: string) => (s.trim() === '' ? 0 : Number(s.replace(',', '.')))
const MIX_KG = 5.5 // paprasto šakočio vienam tešlos maišymui (aprašo 6 skyrius)

export default function EggsPage() {
  const [stock, setStock] = useState<EggStock | null>(null)
  const [rows, setRows] = useState<EggBreaking[]>([])
  const [workers, setWorkers] = useState<Worker[]>([])
  const [month, setMonth] = useState(todayIso().slice(0, 7))
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [f, setF] = useState({ date: todayIso(), worker_id: '', batch_id: '', eggs: '', buckets: '', bucket_kg: '', extra: '', shells: '', notes: '', payroll: true })
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }))

  const [y, mo] = month.split('-').map(Number)
  const from = `${month}-01`, to = `${month}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`
  const load = () => {
    getEggStock(f.date).then((r) => { setStock(r.data); setF((x) => (x.bucket_kg ? x : { ...x, bucket_kg: String(r.data.bucket_kg) })) }).catch((e) => setErr(errText(e)))
    getEggBreakings({ from, to }).then((r) => setRows(r.data)).catch((e) => setErr(errText(e)))
  }
  useEffect(load, [month, f.date]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { getWorkers().then((r) => setWorkers(r.data.filter((w) => w.is_active))).catch(() => {}) }, [])

  // ---- automatiškai apskaičiuojami duomenys ----
  const usable = (stock?.whole.batches ?? []).filter((b) => b.usable)
  const chosen = usable.find((b) => String(b.id) === f.batch_id)
  const available = chosen ? chosen.balance : usable.reduce((a, b) => a + b.balance, 0)
  const eggs = Math.round(num(f.eggs))
  const bucketKg = num(f.bucket_kg) || stock?.bucket_kg || 11
  const mass = Math.round((Math.round(num(f.buckets)) * bucketKg + num(f.extra)) * 1000) / 1000
  const avgG = eggs > 0 && mass > 0 ? (mass / eggs) * 1000 : null
  const left = available - eggs
  const short = eggs > 0 && left < 0
  // savikaina ir tikėtina masė: FIFO iš pasirinktos / seniausių partijų (masė – pagal siuntos svėrimą arba 0,056 kg/vnt.)
  const eggKgDefault = stock?.egg_kg_default ?? 0.056
  const { estCost, expMass } = useMemo(() => {
    let need = eggs, c = 0, m = 0, ok = true
    for (const b of chosen ? [chosen] : usable) {
      if (need <= 0) break
      const t = Math.min(need, b.balance)
      if (b.unit_cost_eur == null) ok = false
      c += t * (b.unit_cost_eur ?? 0); m += t * (b.egg_kg ?? eggKgDefault); need -= t
    }
    if (need > 0) m += need * eggKgDefault
    return { estCost: ok && need <= 0 ? c : null, expMass: eggs > 0 ? Math.round(m * 1000) / 1000 : null }
  }, [eggs, chosen, usable, eggKgDefault])
  const devPct = expMass && mass ? ((mass - expMass) / expMass) * 100 : null

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setErr(null); setMsg(null)
    if (short) { setErr('Nepakankamas kiaušinių likutis sandėlyje.'); return }
    setBusy(true)
    try {
      const r = await saveEggBreaking({
        break_date: f.date, worker_id: f.worker_id ? +f.worker_id : null, eggs_count: eggs, buckets_full: Math.round(num(f.buckets)),
        bucket_kg: bucketKg, extra_kg: num(f.extra), shells_kg: f.shells.trim() === '' ? null : num(f.shells), notes: f.notes.trim() || null,
        payroll: f.payroll, sources: chosen ? [{ material_batch_id: chosen.id, qty: eggs }] : undefined,
      })
      setMsg(`Užregistruota ${r.data.number}: nurašyta ${nf(eggs)} vnt. kiaušinių, pajamuota ${fmtKg(r.data.mass_kg)} kg kiaušinių masės (partija ${r.data.mass_batch?.batch_number})${r.data.work_entry_id ? ', sukurtas darbo užmokesčio įrašas' : ''}.`)
      setF((x) => ({ ...x, eggs: '', buckets: '', extra: '', shells: '', notes: '', batch_id: '' }))
      load()
    } catch (e2) { setErr(errText(e2)) } finally { setBusy(false) }
  }
  const act = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); load() } catch (e) { setErr(errText(e)) } }

  const tot = rows.reduce((a, r) => ({ eggs: a.eggs + r.eggs_count, mass: a.mass + r.mass_kg, buckets: a.buckets + r.buckets_full, shells: a.shells + (r.shells_kg ?? 0), cost: a.cost + (r.cost_eur ?? 0) }), { eggs: 0, mass: 0, buckets: 0, shells: 0, cost: 0 })
  const toExcel = () => downloadCsv(`Kiausiniu_musimas_${month}`,
    ['Data', 'Nr.', 'Darbuotojas', 'Sunaudota, vnt.', 'Pilnų kibiriukų', 'Kibiriuko masė, kg', 'Papildoma masė, kg', 'Gauta masė, kg', 'Tikėtina masė, kg', 'Vid. kiaušinio masė, g', 'Lukštai, kg', 'Savikaina, €', '€/kg', 'Kiaušinių partijos', 'Masės partija'],
    rows.map((r) => [r.break_date, r.number, r.worker?.name ?? '', r.eggs_count, r.buckets_full, r.bucket_kg, r.extra_kg, r.mass_kg, r.expected_mass_kg ?? '', r.avg_egg_g, r.shells_kg, r.cost_eur,
      r.cost_eur != null && r.mass_kg ? Math.round((r.cost_eur / r.mass_kg) * 10000) / 10000 : '', r.sources.map((s) => `${s.batch?.batch_number} (${s.qty})`).join(', '), r.mass_batch?.batch_number ?? '']))

  const Calc = ({ label, value, tone }: { label: string; value: string; tone?: 'red' }) => (
    <div className={`rounded-lg px-3 py-2 ring-1 ${tone === 'red' ? 'bg-red-50 ring-red-200' : 'bg-white ring-stone-200'}`}>
      <p className="text-xs text-stone-500">{label}</p><p className={`text-lg font-semibold ${tone === 'red' ? 'text-red-700' : 'text-stone-900'}`}>{value}</p>
    </div>
  )

  return (
    <div className="grid gap-6">
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Card title="Kiaušinių mušimo registravimas" icon="chef" noPrint>
          <form onSubmit={submit} className="grid gap-4">
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Data" required><input type="date" className={inputCls} value={f.date} max={todayIso()} onChange={(e) => set({ date: e.target.value, batch_id: '' })} required /></Field>
              <Field label="Darbuotojas (mušėjas)">
                <select className={inputCls} value={f.worker_id} onChange={(e) => set({ worker_id: e.target.value })}>
                  <option value="">— pasirinkite —</option>
                  {workers.map((w) => <option key={w.id} value={w.id}>{w.name}{w.workshop === 'kulinarija' ? ' (kulinarija)' : ''}</option>)}
                </select>
              </Field>
              <Field label="Kiaušinių partija">
                <select className={inputCls} value={f.batch_id} onChange={(e) => set({ batch_id: e.target.value })}>
                  <option value="">Automatiškai – seniausios (FIFO)</option>
                  {usable.map((b) => <option key={b.id} value={b.id}>{b.batch_number} · {b.supplier ?? '—'} · likutis {nf(b.balance)} vnt.</option>)}
                </select>
              </Field>
              <Field label="Kiaušinių galiojimo terminas">
                <input className={inputCls} disabled value={chosen ? chosen.expiry_date : usable[0]?.expiry_date ?? '—'} />
              </Field>
            </div>

            <div className="rounded-lg bg-[#FAF9F7] p-3 ring-1 ring-stone-200">
              <p className="mb-2 text-sm font-semibold text-stone-800">Kiaušinių sunaudojimas</p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Field label="Likutis sandėlyje (vnt.)"><input className={inputCls} disabled value={nf(available)} /></Field>
                <Field label="Sunaudota kiaušinių (vnt.)" required><input className={`${inputCls} ${short ? 'border-red-400 bg-red-50' : ''}`} inputMode="numeric" value={f.eggs} onChange={(e) => set({ eggs: e.target.value })} required /></Field>
                <Field label="Paruošta pilnų kibiriukų (vnt.)" required><input className={inputCls} inputMode="numeric" value={f.buckets} onChange={(e) => set({ buckets: e.target.value })} required /></Field>
                <Field label="Vieno pilno kibiriuko masė (kg)"><input className={inputCls} inputMode="decimal" value={f.bucket_kg} onChange={(e) => set({ bucket_kg: e.target.value })} /></Field>
                <Field label="Papildoma kiaušinių masė (kg)"><input className={inputCls} inputMode="decimal" value={f.extra} onChange={(e) => set({ extra: e.target.value })} /></Field>
                <Field label="Lukštų svoris (kg)"><input className={inputCls} inputMode="decimal" value={f.shells} onChange={(e) => set({ shells: e.target.value })} /></Field>
              </div>
            </div>

            <div>
              <p className="mb-2 text-sm font-semibold text-stone-800">Automatiškai apskaičiuojami duomenys</p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Calc label="Gauta kiaušinių masės" value={`${fmtKg(mass)} kg`} />
                <Calc label="Kiaušinių likutis sandėlyje" value={`${nf(Math.max(left, 0))} vnt.`} tone={short ? 'red' : undefined} />
                <Calc label="Vidutinė vieno kiaušinio masė be lukšto" value={avgG ? `${nf(avgG, 1)} g` : '—'} />
                <Calc label="Darbo užmokesčio apskaitai" value={`${nf(Math.round(num(f.buckets)))} kib. (${fmtKg(mass)} kg)`} />
                <Calc label="Masės savikaina" value={estCost != null && eggs ? `${fmtEur(estCost)} €` : '—'} />
                <Calc label="Masės kaina, €/kg" value={estCost != null && mass ? fmtEur(Math.round((estCost / mass) * 10000) / 10000) : '—'} />
                <Calc label="Tikėtina masė pagal siuntų svorį" value={expMass ? `${fmtKg(expMass)} kg` : '—'} />
                <Calc label="Nuokrypis nuo tikėtinos masės" value={devPct == null ? '—' : `${devPct > 0 ? '+' : ''}${nf(devPct, 1)} %`} tone={devPct != null && Math.abs(devPct) > 10 ? 'red' : undefined} />
                <Calc label={`Tešlos maišymų (po ${nf(MIX_KG, 1)} kg)`} value={mass ? nf(mass / MIX_KG, 1) : '—'} />
                <Calc label="Lukštai nuo sunaudotų" value={num(f.shells) && eggs ? `${nf((num(f.shells) / (num(f.shells) + mass)) * 100, 1)} %` : '—'} />
              </div>
              {short && <p className="mt-2 text-sm font-medium text-red-700">Nepakankamas kiaušinių likutis sandėlyje.</p>}
              {avgG != null && (avgG < 35 || avgG > 75) && <p className="mt-2 text-sm text-amber-800">Vidutinė kiaušinio masė neįprasta ({nf(avgG, 1)} g) – patikrinkite kiekius.</p>}
            </div>

            <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
              <Field label="Pastabos"><input className={inputCls} maxLength={255} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
              <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-amber-800" checked={f.payroll} onChange={(e) => set({ payroll: e.target.checked })} /> Perduoti į darbo užmokestį</label>
            </div>
            <div className="flex flex-wrap gap-2">
              <button className={btnCls} disabled={busy || short || !eggs || !mass}>{busy ? 'Saugoma…' : 'Išsaugoti ir nurašyti žaliavas'}</button>
              <button type="button" className={ghostBtnCls} onClick={() => window.print()}>Spausdinti</button>
            </div>
            <Err msg={err} />
            {msg && <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-900 ring-1 ring-green-200">{msg}</p>}
            <p className="text-xs text-stone-500">
              Gauta masė = pilnų kibiriukų skaičius × kibiriuko masė + papildoma masė. Likutis = pradinis likutis − sunaudoti vienetai.
              Tikėtina masė = sunaudoti vienetai × vieno kiaušinio masė pagal pasvertą siuntą (įvedama „Partijos“ skiltyje), nepasvertoms – {nf(eggKgDefault * 1000, 0)} g/vnt.
              Išsaugojus: kiaušiniai (vnt.) nurašomi iš partijų, sukuriama kiaušinių masės partija (kg) su sunaudotų kiaušinių savikaina,
              išsaugomas ryšys su kiaušinių partijomis (Atsekamumas), o mušėjui sukuriamas įrašas „Darbo užmokestis“ skiltyje.
            </p>
          </form>
        </Card>

        <div className="grid gap-6">
          <Card title="Sveiki kiaušiniai (vnt.)" icon="box">
            <Table rows={stock?.whole.batches ?? []} empty="Kiaušinių likučio nėra – pajamuokite „Pirkimai“ arba „Partijos“ skiltyje (žaliava „Kiaušiniai (sveiki)“)" cols={[
              { header: 'Partija', render: (b) => <b>{b.batch_number}</b> },
              { header: 'Tiekėjas', render: (b) => <span className="text-xs">{b.supplier ?? '—'}</span> },
              { header: 'Galioja iki', render: (b) => <span className={b.usable ? '' : 'text-red-700'}>{fmtDate(b.expiry_date)}</span> },
              { header: 'Likutis, vnt.', align: 'right', render: (b) => <b className="tabular-nums">{nf(b.balance)}</b> },
              { header: '1 vnt., g', align: 'right', render: (b) => <span className="tabular-nums" title={b.weighed_mass_kg != null ? `Pasverta siunta: ${fmtKg(b.weighed_mass_kg)} kg` : 'Siunta nepasverta – naudojama 56 g/vnt.'}>{nf((b.egg_kg ?? eggKgDefault) * 1000, 1)}{b.weighed_mass_kg == null && <span className="block text-[11px] text-amber-700">nepasverta</span>}</span> },
              { header: '€/vnt.', align: 'right', render: (b) => (b.unit_cost_eur == null ? '—' : nf(b.unit_cost_eur, 4)) },
            ]} />
          </Card>
          <Card title="Kiaušinių masė (kg)" icon="layers">
            <Table rows={stock?.mass.batches ?? []} empty="Kiaušinių masės likučio nėra" cols={[
              { header: 'Partija', render: (b) => <b>{b.batch_number}</b> },
              { header: 'Gauta', render: (b) => fmtDate(b.received_date) },
              { header: 'Galioja iki', render: (b) => <span className={b.usable ? '' : 'text-red-700'}>{fmtDate(b.expiry_date)}</span> },
              { header: 'Likutis, kg', align: 'right', render: (b) => <b className="tabular-nums">{fmtKg(b.balance)}</b> },
              { header: '€/kg', align: 'right', render: (b) => (b.unit_cost_eur == null ? '—' : nf(b.unit_cost_eur, 4)) },
            ]} />
            <p className="mt-2 text-xs text-stone-500">Kiaušinių masė gamyboje nurašoma pagal receptūras (žaliava „{stock?.mass.material.name ?? 'Kiaušiniai'}“, FIFO).</p>
          </Card>
        </div>
      </div>

      <Card title={`Kiaušinių mušimo žurnalas · ${month}`} icon="list"
        actions={<span className="no-print flex items-end gap-2"><input type="month" className={`${inputCls.replace('w-full', '')} w-44`} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /><button type="button" className={ghostBtnCls} disabled={!rows.length} onClick={toExcel}>Excel</button></span>}>
        {rows.length > 0 && (
          <div className="mb-3 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Calc label="Sunaudota kiaušinių" value={`${nf(tot.eggs)} vnt.`} />
            <Calc label="Gauta masės" value={`${fmtKg(tot.mass)} kg`} />
            <Calc label="Kibiriukų" value={nf(tot.buckets)} />
            <Calc label="Vid. kiaušinio masė" value={tot.eggs ? `${nf((tot.mass / tot.eggs) * 1000, 1)} g` : '—'} />
            <Calc label="Lukštai / atliekos" value={`${fmtKg(tot.shells)} kg`} />
            <Calc label="Masės savikaina" value={`${fmtEur(tot.cost)} €`} />
          </div>
        )}
        <Table rows={rows} empty="Šį mėnesį mušimų neužregistruota" cols={[
          { header: 'Data', render: (r) => <span className="whitespace-nowrap">{fmtDate(r.break_date)}<span className="block text-xs text-stone-500">{r.number}</span></span> },
          { header: 'Darbuotojas', render: (r) => r.worker?.name ?? '—' },
          { header: 'Kiaušinių partijos', render: (r) => <span className="text-xs">{r.sources.map((s) => <span key={s.id} className="block">{s.batch?.batch_number} · {nf(s.qty)} vnt.</span>)}</span> },
          { header: 'Sunaudota, vnt.', align: 'right', render: (r) => nf(r.eggs_count) },
          { header: 'Kibiriukai', align: 'right', render: (r) => <>{r.buckets_full}{r.extra_kg ? <span className="text-xs text-stone-500"> + {fmtKg(r.extra_kg)} kg</span> : null}</> },
          { header: 'Masė, kg', align: 'right', render: (r) => {
            const dev = r.expected_mass_kg ? ((r.mass_kg - r.expected_mass_kg) / r.expected_mass_kg) * 100 : null
            return <><b>{fmtKg(r.mass_kg)}</b>{r.expected_mass_kg ? <span className={`block text-xs ${dev != null && Math.abs(dev) > 10 ? 'text-red-700' : 'text-stone-500'}`} title="Tikėtina masė pagal siuntų svorį ir nuokrypis">tikėt. {fmtKg(r.expected_mass_kg)} ({dev! > 0 ? '+' : ''}{nf(dev!, 1)} %)</span> : null}</>
          } },
          { header: 'Vid., g', align: 'right', render: (r) => nf(r.avg_egg_g, 1) },
          { header: 'Lukštai, kg', align: 'right', render: (r) => (r.shells_kg == null ? '—' : fmtKg(r.shells_kg)) },
          { header: 'Savikaina, €', align: 'right', render: (r) => <>{r.cost_eur == null ? '—' : fmtEur(r.cost_eur)}{r.cost_eur != null && r.mass_kg ? <span className="block text-xs text-stone-500">{nf(r.cost_eur / r.mass_kg, 4)} €/kg</span> : null}</> },
          { header: 'Masės partija', render: (r) => <span className="text-xs">{r.mass_batch?.batch_number ?? '—'}{r.work_entry_id ? <span className="block text-green-700">DU įrašas</span> : null}</span> },
          { header: 'Veiksmai', align: 'center', render: (r) => (
            <span className="no-print flex justify-center gap-3 whitespace-nowrap text-sm">
              {r.is_locked ? <Badge tone="green">Įspajamota</Badge> : null}
              <button className="text-stone-700 hover:underline" onClick={() => act(() => lockEggBreaking(r.id))}>{r.is_locked ? 'Atrakinti' : 'Įspajamoti'}</button>
              {!r.is_locked && <button className="text-red-600 hover:underline" onClick={() => window.confirm(`Anuliuoti ${r.number}? Kiaušinių likutis bus atkurtas, masės partija ir DU įrašas – ištrinti.`) && act(() => deleteEggBreaking(r.id))}>Anuliuoti</button>}
            </span>
          ) },
        ]} />
        <p className="mt-2 text-xs text-stone-500">
          Kiaušinio svoris tikslinamas kiekvieno mušimo metu (faktinė masė ÷ sunaudoti vienetai), todėl gavus naują kiaušinių partiją vidurkis keičiasi automatiškai. „Tikėt.“ – tikėtina masė pagal pasvertas siuntas (nepasvertoms 56 g/vnt.); nuokrypis didesnis nei 10 % pažymimas raudonai.
          Paprasto šakočio vienam maišymui – {nf(MIX_KG, 1)} kg masės: iš vieno 11 kg kibiriuko – 2 maišymai.
        </p>
      </Card>
    </div>
  )
}
