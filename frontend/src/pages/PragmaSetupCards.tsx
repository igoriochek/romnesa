import { useEffect, useMemo, useState, type ChangeEvent } from 'react'
import {
  api, errText, getCompaniesInfo, getPackagingMaterials, getPragmaProducts, getRawMaterials, importCompanies, importPragmaProducts, searchCompanies,
  type CompaniesInfo, type CompanyImportRow, type CompanyRow, type PackagingMaterial, type PragmaProductInput, type PragmaProductsData, type RawMaterial,
} from '../api'
import { PRAGMA_ITEMS, type PragmaItem } from '../pragmaItems'
import { Card, Err, Table, btnCls, fmtEur, inputCls } from '../ui'
import { readXlsx } from '../xlsx'

/** Mato vieneto normalizavimas palyginimui (Pragma: „kg.“, „vnt.“, „ltr“, „dėž.“, „rul.“). */
export const unitNorm = (u: string | null | undefined) => {
  const s = (u ?? '').toLowerCase().replace(/\.$/, '').trim()
  return s === 'l' || s === 'ltr' ? 'l' : s
}
export const pragmaItem = (code: string | null | undefined) => (code ? PRAGMA_ITEMS.find((i) => i.code === code.trim()) : undefined)

// ---------- Pragmos įmonių sąrašas (įmonių kodai, pirkėjai) ir parduodamos prekės ----------

const cellNum = (s: string | undefined) => { const n = parseFloat(String(s ?? '').replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) ? n : null }

/** Įmonių sąrašo lapas: stulpeliai „Trumpas pavadinimas“, „Pilnas pavadinimas“, „Įmonės kodas“, (pirkėjams) „PVM mokėtojo kodas“, „Šalies kodas“. */
function parseCompanies(sheets: { name: string; rows: string[][] }[]) {
  for (const sh of sheets) {
    const hi = sh.rows.findIndex((r) => r.some((c) => /įmonės kodas/i.test(c)))
    if (hi < 0) continue
    const h = sh.rows[hi].map((c) => c.toLowerCase())
    const ci = h.findIndex((c) => c.includes('įmonės kodas'))
    const fi = h.findIndex((c) => c.includes('pilnas') || c === 'pavadinimas')
    let si = h.findIndex((c) => c.includes('trumpas'))
    if (si < 0) si = fi
    const vi = h.findIndex((c) => c.includes('pvm'))
    const ki = h.findIndex((c) => c.includes('šalies'))
    if (si < 0) continue
    const rows: CompanyImportRow[] = sh.rows.slice(hi + 1).map((r) => ({
      short_name: (r[si] ?? '').trim().slice(0, 100),
      name: fi >= 0 ? (r[fi] ?? '').trim().slice(0, 255) || null : null,
      company_code: (r[ci] ?? '').trim().slice(0, 60) || null,
      vat_code: vi >= 0 ? (r[vi] ?? '').trim().slice(0, 60) || null : null,
      country: ki >= 0 ? (r[ki] ?? '').trim().slice(0, 4) || null : null,
    })).filter((r) => r.short_name)
    // pirkėjų sąrašas atpažįstamas pagal lapo pavadinimą arba PVM / šalies stulpelius
    const customers = /pirk/i.test(sh.name) || vi >= 0 || ki >= 0
    return { rows, customers, sheet: sh.name }
  }
  return null
}

/**
 * Parduodamų prekių lapas (Pragmos ataskaita „Gaminių pardavimai pagal prekių grupes“): grupės pavadinimas atskiroje eilutėje,
 * prekės eilutėje – pavadinimas, Nom. Nr., kiekis, vid. kaina su PVM, suma su PVM, suma be PVM.
 */
function parseProducts(sheets: { name: string; rows: string[][] }[]) {
  for (const sh of sheets) {
    const hi = sh.rows.findIndex((r) => r.some((c) => /^nom\.?\s*nr\.?$|^nomnr$/i.test(c.trim())))
    if (hi < 0) continue
    const ni = sh.rows[hi].findIndex((c) => /^nom\.?\s*nr\.?$|^nomnr$/i.test(c.trim()))
    const period = sh.rows.slice(0, hi).flat().find((c) => /\d{4}\s*m\./.test(c)) ?? null
    let group: string | null = null
    const rows: PragmaProductInput[] = []
    for (const r of sh.rows.slice(hi + 1)) {
      const filled = r.filter((c) => String(c ?? '').trim() !== '')
      if (filled.length === 1 && String(r[0] ?? '').trim()) { group = r[0].trim().slice(0, 100); continue }
      const code = String(r[ni] ?? '').trim(), name = String(r[ni - 1] ?? '').replace(/\s+/g, ' ').trim()
      if (!code || !name) continue
      const qty = cellNum(r[ni + 1])
      // matas: „Konditerijos gaminiai“ – kg, „… vienetais“ – vnt.; kitur pagal kiekį (trupmeninis – kg)
      const unit: 'kg' | 'vnt' = /vienet/i.test(group ?? '') ? 'vnt' : /^konditerijos gaminiai$/i.test(group ?? '') ? 'kg'
        : qty != null && Math.abs(qty - Math.round(qty)) > 0.0005 ? 'kg' : /\bkg\b/i.test(name) && !/\d\s*kg/i.test(name) ? 'kg' : 'vnt'
      rows.push({ code: code.slice(0, 40), name: name.slice(0, 150), group_name: group, unit, qty,
        avg_price_vat: cellNum(r[ni + 3]), sum_vat: cellNum(r[ni + 4]), sum_novat: cellNum(r[ni + 5]) })
    }
    if (rows.length) return { rows, period: period ? period.slice(0, 60) : null }
  }
  return null
}

/**
 * Įkeliamas Pragmos tiekėjų / pirkėjų sąrašas iš Excel. Pagal jį randami įmonių kodai banko išraše ir pirkimų eksporte,
 * o pirkėjų sąrašas (su PVM kodu ir šalimi) naudojamas pardavimams. Jei faile yra parduodamų prekių lapas – įkeliamos ir prekės.
 */
export function CompaniesCard({ onChanged }: { onChanged?: () => void }) {
  const [info, setInfo] = useState<CompaniesInfo | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [mode, setMode] = useState<'merge' | 'replace'>('merge')
  const [q, setQ] = useState('')
  const [onlyCustomers, setOnlyCustomers] = useState(true)
  const [found, setFound] = useState<CompanyRow[] | null>(null)
  const load = () => getCompaniesInfo().then((r) => setInfo(r.data)).catch(() => {})
  useEffect(() => { load() }, [])
  useEffect(() => {
    const t = window.setTimeout(() => {
      searchCompanies(q.trim(), onlyCustomers).then((r) => setFound(r.data)).catch(() => setFound([]))
    }, 250)
    return () => window.clearTimeout(t)
  }, [q, onlyCustomers, info?.updated_at])

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setErr(null); setMsg(null)
    try {
      setBusy('Skaitomas failas…')
      const sheets = await readXlsx(f)
      const comp = parseCompanies(sheets)
      const prod = parseProducts(sheets)
      if (!comp && !prod) throw new Error('Faile nerastas lapas su stulpeliais „Trumpas pavadinimas“ ir „Įmonės kodas“ arba prekių sąrašas su „NomNr“.')
      const done: string[] = []
      if (comp) {
        if (!comp.rows.length) throw new Error('Įmonių sąrašas tuščias.')
        if (mode === 'replace' && !window.confirm(`Pakeisti visą įmonių sąrašą (${info?.total ?? 0} įm.) nauju (${comp.rows.length} įm.)?`)) { setBusy(null); return }
        let added = 0, updated = 0
        for (let i = 0; i < comp.rows.length; i += 1000) {
          setBusy(`Įkeliamos įmonės ${Math.min(i + 1000, comp.rows.length)} / ${comp.rows.length}…`)
          const r = await importCompanies(comp.rows.slice(i, i + 1000), { replace: mode === 'replace' && i === 0, merge: mode === 'merge', customers: comp.customers })
          added += r.data.added ?? 0; updated += r.data.updated ?? 0
          setInfo(r.data)
        }
        done.push(mode === 'merge' ? `${comp.customers ? 'Pirkėjai' : 'Įmonės'}: pridėta ${added}, papildyta ${updated}` : `Įmonių sąrašas pakeistas (${comp.rows.length})`)
      }
      if (prod) {
        setBusy(`Įkeliamos prekės (${prod.rows.length})…`)
        await importPragmaProducts(prod.rows, prod.period)
        done.push(`parduodamų prekių: ${prod.rows.length}`)
      }
      setMsg(done.join('; ') + '.')
      onChanged?.()
    } catch (e2) { setErr(e2 instanceof Error && !('response' in e2) ? e2.message : errText(e2)) } finally { setBusy(null) }
  }

  return (
    <Card title="Pragmos įmonių ir pirkėjų sąrašas" icon="user">
      <div className="flex flex-wrap items-end gap-4">
        <label className="text-sm">
          <span className="mb-1 block font-medium text-stone-700">Excel failas iš Pragmos (tiekėjų / pirkėjų sąrašas, prekių sąrašas)</span>
          <input type="file" accept=".xlsx" className={`${inputCls.replace('w-full', '')} w-96`} onChange={onFile} disabled={!!busy} />
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium text-stone-700">Įkėlimo būdas</span>
          <select className={`${inputCls.replace('w-full', '')} w-64`} value={mode} onChange={(e) => setMode(e.target.value as 'merge' | 'replace')} disabled={!!busy}>
            <option value="merge">Papildyti esamą sąrašą</option>
            <option value="replace">Pakeisti visą sąrašą</option>
          </select>
        </label>
        <p className="text-sm text-stone-700">
          {info ? <>Įmonių: <b>{info.total.toLocaleString('lt-LT')}</b>, su kodu: <b>{info.with_code.toLocaleString('lt-LT')}</b>, pirkėjų: <b>{(info.customers ?? 0).toLocaleString('lt-LT')}</b>{info.updated_at && <span className="text-stone-500"> · {info.updated_at.slice(0, 10)}</span>}</> : '…'}
        </p>
        {busy && <span className="text-sm text-amber-800">{busy}</span>}
      </div>
      <Err msg={err} />
      {msg && <p className="mt-2 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-900 ring-1 ring-green-200">{msg}</p>}
      <p className="mt-2 text-xs text-stone-500">
        Pragma įmonę atpažįsta tik pagal įmonės kodą. Sistema kodą randa pagal pavadinimą šiame sąraše (banko išraše – mokėtojams be kodo, pvz. Booking.com;
        pirkimų eksporte – tiekėjams). „Papildyti“ – esamos įmonės (pagal trumpą pavadinimą) papildomos tik tuščiais laukais, naujos pridedamos;
        „Pakeisti“ – senas sąrašas ištrinamas. Ranka įvestas kodas visada svarbesnis.
      </p>

      <div className="mt-4 border-t border-[var(--line-soft)] pt-4">
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <input className={`${inputCls.replace('w-full', '')} w-80`} placeholder="Ieškoti: pavadinimas, įmonės ar PVM kodas" value={q} onChange={(e) => setQ(e.target.value)} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-amber-700" checked={onlyCustomers} onChange={(e) => setOnlyCustomers(e.target.checked)} /> Tik pirkėjai</label>
          {found && <span className="text-xs text-stone-500">{found.length >= 100 ? 'Rodoma pirmų 100 – patikslinkite paiešką' : `Rasta: ${found.length}`}</span>}
        </div>
        <div className="max-h-[420px] overflow-auto">
          <Table rows={found ?? []} empty={onlyCustomers && !info?.customers ? 'Pirkėjų sąrašas dar neįkeltas – įkelkite „Pirkėjų sąrašas“ Excel failą' : 'Nerasta'} cols={[
            { header: 'Trumpas pavadinimas', render: (c) => <b>{c.short_name}</b> },
            { header: 'Pilnas pavadinimas', render: (c) => <span className="text-sm">{c.name ?? '—'}</span> },
            { header: 'Įmonės kodas', render: (c) => <span className="font-mono text-xs">{c.company_code ?? '—'}</span> },
            { header: 'PVM kodas / pastaba', render: (c) => <span className="font-mono text-xs">{c.vat_code ?? '—'}</span> },
            { header: 'Šalis', render: (c) => c.country ?? '—' },
          ]} />
        </div>
      </div>
    </Card>
  )
}

/** Parduodamų prekių sąrašas (Nom. Nr.) ir pakuotų gaminių susiejimas su Pragmos preke – pardavimų dokumentams. */
export function PragmaProductsCard() {
  const [data, setData] = useState<PragmaProductsData | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [saved, setSaved] = useState<number | null>(null)
  const load = () => getPragmaProducts().then((r) => setData(r.data)).catch((e) => setErr(errText(e)))
  useEffect(() => { load() }, [])
  const products = data?.products ?? []
  const byCode = useMemo(() => new Map(products.map((p) => [p.code, p])), [products])
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return s ? products.filter((p) => p.name.toLowerCase().includes(s) || p.code.includes(s) || (p.group_name ?? '').toLowerCase().includes(s)) : products
  }, [products, q])
  const period = products.find((p) => p.period)?.period
  const total = products.reduce((a, p) => a + (p.sum_novat ?? 0), 0)
  const sellable = products.filter((p) => /konditerijos|kulinarin/i.test(p.group_name ?? ''))

  const map = async (id: number, code: string) => {
    setErr(null)
    try {
      await api.put(`/packed-products/${id}`, { pragma_code: code || null })
      setData((d) => d && { ...d, packed: d.packed.map((x) => (x.id === id ? { ...x, pragma_code: code || null } : x)) })
      setSaved(id); window.setTimeout(() => setSaved(null), 1500)
    } catch (e) { setErr(errText(e)) }
  }

  return (
    <Card title="Parduodamos prekės (Pragma Nom. Nr.)" icon="tag">
      {!products.length ? (
        <p className="text-sm text-stone-600">Prekių sąrašas dar neįkeltas. Įkelkite Excel failą su lapu „Parduodamų prekių sąrašas“ (kortelėje „Pragmos įmonių ir pirkėjų sąrašas“) – prekės įkeliamos kartu su pirkėjais.</p>
      ) : (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-3">
              <input className={`${inputCls.replace('w-full', '')} w-72`} placeholder="Ieškoti prekės, Nom. Nr. ar grupės" value={q} onChange={(e) => setQ(e.target.value)} />
              <span className="text-xs text-stone-500">{products.length} prek.{period && <> · kiekiai ir sumos: {period}</>} · iš viso be PVM <b>{fmtEur(total)} €</b></span>
            </div>
            <div className="max-h-[520px] overflow-auto">
              <Table rows={shown} empty="Nerasta" cols={[
                { header: 'Grupė', render: (p) => <span className="text-xs text-stone-600">{p.group_name ?? '—'}</span> },
                { header: 'Prekė', render: (p) => <b className="text-sm">{p.name}</b> },
                { header: 'Nom. Nr.', render: (p) => <span className="font-mono text-xs">{p.code}</span> },
                { header: 'Matas', render: (p) => p.unit ?? '—' },
                { header: 'Kiekis', align: 'right', render: (p) => <span className="tabular-nums">{p.qty == null ? '—' : p.qty.toLocaleString('lt-LT', { maximumFractionDigits: 3 })}</span> },
                { header: 'Vid. kaina su PVM', align: 'right', render: (p) => <span className="tabular-nums">{p.avg_price_vat == null ? '—' : fmtEur(p.avg_price_vat)}</span> },
                { header: 'Suma be PVM, €', align: 'right', render: (p) => <span className="tabular-nums">{p.sum_novat == null ? '—' : fmtEur(p.sum_novat)}</span> },
              ]} />
            </div>
          </div>
          <div>
            <p className="mb-2 text-sm font-semibold text-stone-800">Pakuoti gaminiai → Pragmos prekė</p>
            <p className="mb-2 text-xs text-stone-500">Pasirinkite, kuria Pragmos preke (Nom. Nr.) parduodamas kiekvienas mūsų pakuotas gaminys. Bus naudojama pardavimų dokumentams ir eksportui į Pragmą.</p>
            <div className="grid gap-1.5">
              {(data?.packed ?? []).filter((x) => x.is_active).map((x) => (
                <label key={x.id} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-2 text-sm">
                  <span className="truncate" title={x.name}>{x.name}{saved === x.id && <span className="ml-1.5 text-xs text-green-700">išsaugota</span>}</span>
                  <select className={`${inputCls} py-1 text-[13px]`} value={x.pragma_code ?? ''} onChange={(e) => map(x.id, e.target.value)}>
                    <option value="">— nepriskirta —</option>
                    {x.pragma_code && !byCode.has(x.pragma_code) && <option value={x.pragma_code}>{x.pragma_code} (nėra sąraše)</option>}
                    {sellable.map((p) => <option key={p.id} value={p.code}>{p.name} · {p.code} ({p.unit})</option>)}
                  </select>
                </label>
              ))}
            </div>
          </div>
        </div>
      )}
      <Err msg={err} />
    </Card>
  )
}

// ---------- Nom. Nr. priskyrimas ----------

const words = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/×/g, 'x').replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w.length > 2)
/**
 * Pasiūlymas tik esant aiškiam sutapimui: sutampa pirmas žodis (pvz. „Cukrus“ – „Cukrus“)
 * arba matmenys (pvz. „350x450“). Kitais atvejais paliekama nepriskirta - naudotojas parenka pats.
 */
function suggest(name: string, kind: PragmaItem['kind']): PragmaItem | undefined {
  const a = words(name)
  const dims = a.filter((w) => /\d/.test(w) && w.length >= 4)
  let best: PragmaItem | undefined, score = 0
  for (const it of PRAGMA_ITEMS.filter((i) => i.kind === kind)) {
    const b = words(it.name)
    const first = a[0] && b[0] && a[0] === b[0]
    const dim = dims.some((d) => b.includes(d))
    if (!first && !dim) continue
    const s = (first ? 2 : 0) + (dim ? 2 : 0) + a.filter((w) => b.includes(w)).length
    if (s > score) { score = s; best = it }
  }
  return best
}

type Row = { id: string; kind: PragmaItem['kind']; recId: number; name: string; unit: string; code: string | null; factor: number | null }

const factorStr = (n: number | null | undefined) => (n == null ? '' : String(+n.toFixed(6)).replace('.', ','))
const parseFactor = (s: string) => { const n = parseFloat(s.replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : null }

export function NomNrCard({ onChanged }: { onChanged?: () => void }) {
  const [rows, setRows] = useState<Row[]>([])
  const [sel, setSel] = useState<Record<string, string>>({})
  const [fac, setFac] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const load = () => Promise.all([getRawMaterials(), getPackagingMaterials()]).then(([m, p]) => {
    const list: Row[] = [
      ...m.data.data.filter((x: RawMaterial) => x.is_active !== false && x.unit !== undefined).map((x) => ({ id: `m${x.id}`, kind: 'material' as const, recId: x.id, name: x.name, unit: x.unit, code: x.pragma_code ?? null, factor: x.pragma_factor ?? null })),
      ...p.data.data.filter((x: PackagingMaterial) => x.is_active !== false).map((x) => ({ id: `p${x.id}`, kind: 'packaging' as const, recId: x.id, name: x.name, unit: x.unit, code: x.code, factor: x.pragma_factor ?? null })),
    ]
    setRows(list)
    setSel(Object.fromEntries(list.map((r) => [r.id, r.code ?? suggest(r.name, r.kind)?.code ?? ''])))
    setFac(Object.fromEntries(list.map((r) => [r.id, factorStr(r.factor)])))
  }).catch((e) => setErr(errText(e)))
  useEffect(() => { load() }, [])

  // trūksta Nom. Nr. arba matas skiriasi, o koeficientas neįvestas
  const needsFactor = (r: Row) => { const it = pragmaItem(r.code); return !!it && unitNorm(it.unit) !== unitNorm(r.unit) && !r.factor }
  const missing = rows.filter((r) => !r.code || needsFactor(r))
  const shown = useMemo(() => (showAll ? rows : missing), [rows, missing, showAll])

  const save = async (r: Row) => {
    setErr(null)
    const code = (sel[r.id] ?? '').trim() || null
    const it = pragmaItem(code)
    const pragma_factor = it && unitNorm(it.unit) !== unitNorm(r.unit) ? parseFactor(fac[r.id] ?? '') : null
    try {
      if (r.kind === 'material') await api.put(`/raw-materials/${r.recId}`, { pragma_code: code, pragma_factor })
      else await api.put(`/packaging-materials/${r.recId}`, { code, pragma_factor })
      await load(); onChanged?.()
    } catch (e) { setErr(errText(e)) }
  }

  return (
    <Card title="Žaliavų ir pakuočių Nom. Nr. (Pragma)" icon="tag"
      actions={<label className="no-print flex items-center gap-2 text-sm"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Rodyti ir jau priskirtus</label>}>
      <p className="mb-3 text-sm text-stone-700">Be Nom. Nr. arba be mato koeficiento liko: <b>{missing.filter((r) => r.kind === 'material').length}</b> žaliavų ir <b>{missing.filter((r) => r.kind === 'packaging').length}</b> pakuočių. Siūlomas atitikmuo parinktas pagal pavadinimą – patikrinkite ir spauskite „Išsaugoti“.</p>
      <Table
        rows={shown}
        empty="Visoms žaliavoms ir pakuotėms Nom. Nr. priskirtas"
        cols={[
          { header: 'Tipas', render: (r) => (r.kind === 'material' ? 'Žaliava' : 'Pakuotė') },
          { header: 'Pavadinimas sistemoje', render: (r) => <b>{r.name}</b> },
          { header: 'Matas', render: (r) => r.unit },
          { header: 'Pragmos prekė (Nom. Nr.)', render: (r) => {
            const it = pragmaItem(sel[r.id])
            const mismatch = it && unitNorm(it.unit) !== unitNorm(r.unit)
            return (
              <span className="grid gap-1">
                <select className={`${inputCls.replace('w-full', '')} w-96`} value={sel[r.id] ?? ''} onChange={(e) => setSel({ ...sel, [r.id]: e.target.value })}>
                  <option value="">— nepriskirta —</option>
                  {PRAGMA_ITEMS.filter((i) => i.kind === r.kind).map((i) => <option key={i.code} value={i.code}>{i.code} · {i.name} ({i.unit})</option>)}
                </select>
                {mismatch && (
                  <span className="flex flex-wrap items-center gap-1 text-xs text-amber-800">
                    Pragmoje matas „{it.unit}“, sistemoje „{r.unit}“: 1 {r.unit} =
                    <input className="w-20 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-right" inputMode="decimal" placeholder="?"
                      value={fac[r.id] ?? ''} onChange={(e) => setFac({ ...fac, [r.id]: e.target.value })} />
                    {it.unit}
                    {!parseFactor(fac[r.id] ?? '') && <span>– be koeficiento eksportas bus sustabdytas</span>}
                  </span>
                )}
              </span>
            )
          } },
          { header: '', render: (r) => (
            <button type="button" className={btnCls} disabled={(sel[r.id] ?? '') === (r.code ?? '') && (fac[r.id] ?? '') === factorStr(r.factor)} onClick={() => save(r)}>Išsaugoti</button>
          ) },
        ]}
      />
      <Err msg={err} />
      <p className="mt-2 text-xs text-stone-500">Sąrašas – iš „Romnesos“ atsiųstų Pragmos prekių sąrašų ({PRAGMA_ITEMS.length} prekės: šakočių ir kulinarijos žaliavos, įpokavimo medžiagos, vėdarinių žarnų žaliavos). Jei matas skiriasi (pvz. kiaušiniai: gamyboje kg, Pragmoje vnt.), įveskite koeficientą – eksporte kiekis bus perskaičiuotas į Pragmos matą, o kaina – atitinkamai padalinta.</p>
    </Card>
  )
}
