import { useEffect, useState } from 'react'
import { errText, getBlsPlan, saveBlsCheck, saveBlsTarget, type BlsPlanRow, type PackedProduct, type Shop } from '../api'
import { downloadCsv } from '../csv'
import { Card, Err, Field, btnCls, fmtDate, fmtKg, ghostBtnCls, inputCls, todayIso } from '../ui'

/**
 * BLS likučių stebėjimas ir pristatymų planavimas (aprašas „BLS tarpinio sandėlio aprašymas“):
 * pardavimų vadovė mato BLS programoje esamus mūsų produkcijos likučius ir pagal juos nustato, kiek bei kokios
 * produkcijos reikia kitam išvežimui (pristatoma du kartus per savaitę).
 * Čia: BLS programos likučių įvedimas (patikra), palyginimas su apskaičiuotu likučiu ir siūlomas išvežti kiekis
 * = norimas likutis − dabartinis likutis BLS.
 */
export default function BlsPlanCard({ shops, packed, refreshKey }: { shops: Shop[]; packed: PackedProduct[]; refreshKey: number }) {
  const [rows, setRows] = useState<BlsPlanRow[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [checkDate, setCheckDate] = useState(todayIso())
  const [shopId, setShopId] = useState(shops[0] ? String(shops[0].id) : '')
  const [check, setCheck] = useState<Record<number, string>>({})
  const [extra, setExtra] = useState('')
  const load = () => getBlsPlan().then((r) => setRows(r.data)).catch((e) => setErr(errText(e)))
  useEffect(() => { load() }, [refreshKey])
  useEffect(() => { if (!shopId && shops[0]) setShopId(String(shops[0].id)) }, [shops.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const shopRows = rows.filter((r) => String(r.shop_id) === shopId)
  const productIds = [...shopRows.map((r) => r.packed_product_id), ...(extra ? [+extra] : [])].filter((v, i, a) => a.indexOf(v) === i)
  const num = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')))

  const saveCheck = async () => {
    setErr(null); setMsg(null)
    const data = productIds.map((id) => ({ packed_product_id: id, qty_kg: num(check[id] ?? '') })).filter((r) => r.qty_kg != null)
    if (!data.length) { setErr('Įveskite bent vieno produkto likutį iš BLS programos.'); return }
    try {
      const r = await saveBlsCheck({ check_date: checkDate, shop_id: +shopId, rows: data })
      setMsg(`Išsaugota ${r.data.saved} produktų BLS likučių patikra (${checkDate}).`); setCheck({}); setExtra(''); load()
    } catch (e) { setErr(errText(e)) }
  }
  const saveTarget = async (r: { packed_product_id: number }, v: string) => {
    setErr(null)
    try { await saveBlsTarget({ shop_id: +shopId, packed_product_id: r.packed_product_id, target_kg: num(v) }); load() } catch (e) { setErr(errText(e)) }
  }
  const sum = (k: 'suggest_kg' | 'calc_kg') => shopRows.reduce((a, r) => a + (r[k] ?? 0), 0)
  const toExcel = () => downloadCsv(`BLS_pristatymo_planas_${todayIso()}`,
    ['Produktas', 'Apskaičiuotas likutis, kg', 'BLS patikra', 'BLS likutis, kg', 'Skirtumas, kg', 'Norimas likutis, kg', 'Siūloma išvežti, kg', 'Siūloma išvežti, vnt.'],
    shopRows.map((r) => [r.product, r.calc_kg, r.check_date, r.check_kg, r.diff_kg, r.target_kg, r.suggest_kg, r.suggest_units]))

  if (!shops.length) return null
  return (
    <Card title="BLS likučių stebėjimas ir kito pristatymo planas" icon="truck"
      actions={<span className="no-print flex gap-2">
        {shops.length > 1 && <select className={`${inputCls.replace('w-full', '')} w-40`} value={shopId} onChange={(e) => setShopId(e.target.value)}>{shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
        <button type="button" className={ghostBtnCls} disabled={!shopRows.length} onClick={toExcel}>Excel</button>
      </span>}>
      <p className="mb-3 text-sm text-stone-600">
        Pristatoma 2 k./sav. Įveskite BLS programoje matomus likučius – planas skaičiuojamas nuo jų (jei patikros nėra – nuo apskaičiuoto likučio: išvežta − paskirstyta).
        <b> Siūloma išvežti = norimas likutis − likutis BLS.</b>
      </p>
      <div className="overflow-x-auto rounded-lg ring-1 ring-stone-200">
        <table className="w-full text-sm">
          <thead className="bg-stone-100 text-left text-xs text-stone-600"><tr className="[&>th]:px-2 [&>th]:py-2">
            <th>Produktas</th><th className="text-right">Apskaičiuota, kg</th><th className="text-right">BLS programoje, kg</th><th className="text-right">Skirtumas</th>
            <th className="no-print w-32 text-right">Nauja patikra, kg</th><th className="w-28 text-right">Norimas likutis, kg</th><th className="text-right">Siūloma išvežti</th>
          </tr></thead>
          <tbody>
            {productIds.map((id) => {
              const r = shopRows.find((x) => x.packed_product_id === id) ?? { packed_product_id: id, product: packed.find((p) => p.id === id)?.name ?? `#${id}`, calc_kg: 0, check_date: null, check_kg: null, diff_kg: null, target_kg: null, suggest_kg: null, suggest_units: null } as BlsPlanRow
              return (
                <tr key={id} className="border-t border-stone-100 [&>td]:px-2 [&>td]:py-1.5">
                  <td><b>{r.product}</b></td>
                  <td className="text-right tabular-nums">{fmtKg(r.calc_kg)}</td>
                  <td className="text-right tabular-nums">{r.check_kg == null ? <span className="text-stone-400">—</span> : <>{fmtKg(r.check_kg)}<span className="block text-xs text-stone-500">{fmtDate(r.check_date)}</span></>}</td>
                  <td className={`text-right tabular-nums ${r.diff_kg && Math.abs(r.diff_kg) > 0.5 ? 'text-amber-800' : 'text-stone-500'}`} title="Apskaičiuota − BLS programoje (dar neužregistruotas paskirstymas)">{r.diff_kg == null ? '—' : fmtKg(r.diff_kg)}</td>
                  <td className="no-print"><input className={`${inputCls} text-right`} inputMode="decimal" placeholder="kg" value={check[id] ?? ''} onChange={(e) => setCheck({ ...check, [id]: e.target.value })} /></td>
                  <td><input className={`${inputCls} text-right`} inputMode="decimal" defaultValue={r.target_kg ?? ''} placeholder="—" onBlur={(e) => { if (e.target.value !== String(r.target_kg ?? '')) saveTarget(r, e.target.value) }} /></td>
                  <td className="text-right">{r.suggest_kg == null ? <span className="text-xs text-stone-400">nustatykite norimą likutį</span>
                    : <b className={r.suggest_kg > 0 ? 'text-green-800' : 'text-stone-500'}>{fmtKg(r.suggest_kg)} kg{r.suggest_units ? <span className="block text-xs font-normal">≈ {r.suggest_units} vnt.</span> : null}</b>}</td>
                </tr>
              )
            })}
            {!productIds.length && <tr><td colSpan={7} className="px-2 py-4 text-center text-stone-400">Į BLS dar nieko neišvežta</td></tr>}
          </tbody>
          {shopRows.length > 0 && <tfoot><tr className="border-t border-stone-300 font-semibold [&>td]:px-2 [&>td]:py-1.5"><td>Iš viso</td><td className="text-right">{fmtKg(sum('calc_kg'))}</td><td colSpan={4} /><td className="text-right">{fmtKg(sum('suggest_kg'))} kg</td></tr></tfoot>}
        </table>
      </div>
      <div className="no-print mt-3 flex flex-wrap items-end gap-2">
        <Field label="Patikros data (BLS programa)"><input type="date" className={inputCls} value={checkDate} max={todayIso()} onChange={(e) => setCheckDate(e.target.value)} /></Field>
        <Field label="Pridėti produktą">
          <select className={`${inputCls.replace('w-full', '')} w-56`} value={extra} onChange={(e) => setExtra(e.target.value)}>
            <option value="">—</option>{packed.filter((p) => !productIds.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <button type="button" className={btnCls} onClick={saveCheck}>Išsaugoti BLS likučius</button>
      </div>
      <Err msg={err} />
      {msg && <p className="mt-2 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-900 ring-1 ring-green-200">{msg}</p>}
    </Card>
  )
}
