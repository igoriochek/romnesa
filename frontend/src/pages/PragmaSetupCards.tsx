import { useEffect, useMemo, useState, type ChangeEvent } from 'react'
import {
  api, errText, getCompaniesInfo, getPackagingMaterials, getRawMaterials, importCompanies,
  type CompaniesInfo, type PackagingMaterial, type RawMaterial,
} from '../api'
import { PRAGMA_ITEMS, type PragmaItem } from '../pragmaItems'
import { Card, Err, Table, btnCls, inputCls } from '../ui'
import { readXlsx } from '../xlsx'

/** Mato vieneto normalizavimas palyginimui (Pragma: „kg.“, „vnt.“, „ltr“, „dėž.“, „rul.“). */
export const unitNorm = (u: string | null | undefined) => {
  const s = (u ?? '').toLowerCase().replace(/\.$/, '').trim()
  return s === 'l' || s === 'ltr' ? 'l' : s
}
export const pragmaItem = (code: string | null | undefined) => (code ? PRAGMA_ITEMS.find((i) => i.code === code.trim()) : undefined)

// ---------- Pragmos įmonių sąrašas (įmonių kodai) ----------

/**
 * Įkeliamas Pragmos tiekėjų / pirkėjų sąrašas iš Excel (stulpeliai „Trumpas pavadinimas“, „Pilnas pavadinimas“,
 * „Įmonės kodas“). Pagal jį randami įmonių kodai banko išraše ir pirkimų eksporte.
 */
export function CompaniesCard({ onChanged }: { onChanged?: () => void }) {
  const [info, setInfo] = useState<CompaniesInfo | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const load = () => getCompaniesInfo().then((r) => setInfo(r.data)).catch(() => {})
  useEffect(() => { load() }, [])

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setErr(null)
    try {
      setBusy('Skaitomas failas…')
      const sheets = await readXlsx(f)
      // lapas, kuriame yra stulpelis „Įmonės kodas“
      let rows: string[][] = [], ci = -1, si = -1, fi = -1
      for (const sh of sheets) {
        const hi = sh.rows.findIndex((r) => r.some((c) => /įmonės kodas/i.test(c)))
        if (hi < 0) continue
        const h = sh.rows[hi].map((c) => c.toLowerCase())
        ci = h.findIndex((c) => c.includes('įmonės kodas'))
        si = h.findIndex((c) => c.includes('trumpas'))
        fi = h.findIndex((c) => c.includes('pilnas') || c === 'pavadinimas')
        if (si < 0) si = fi
        rows = sh.rows.slice(hi + 1)
        break
      }
      if (ci < 0 || si < 0) throw new Error('Faile nerastas lapas su stulpeliais „Trumpas pavadinimas“ ir „Įmonės kodas“.')
      const data = rows.map((r) => ({ short_name: (r[si] ?? '').slice(0, 100), name: fi >= 0 ? (r[fi] ?? '').slice(0, 255) || null : null, company_code: (r[ci] ?? '').slice(0, 60) || null }))
        .filter((r) => r.short_name)
      if (!data.length) throw new Error('Sąrašas tuščias.')
      for (let i = 0; i < data.length; i += 1000) {
        setBusy(`Įkeliama ${Math.min(i + 1000, data.length)} / ${data.length}…`)
        const r = await importCompanies(data.slice(i, i + 1000), i === 0)
        setInfo(r.data)
      }
      onChanged?.()
    } catch (e2) { setErr(e2 instanceof Error && !('response' in e2) ? e2.message : errText(e2)) } finally { setBusy(null) }
  }

  return (
    <Card title="Pragmos įmonių sąrašas (įmonių kodai)" icon="user">
      <div className="flex flex-wrap items-end gap-4">
        <label className="text-sm">
          <span className="mb-1 block font-medium text-stone-700">Excel failas iš Pragmos (tiekėjų / pirkėjų sąrašas)</span>
          <input type="file" accept=".xlsx" className={`${inputCls.replace('w-full', '')} w-96`} onChange={onFile} disabled={!!busy} />
        </label>
        <p className="text-sm text-stone-700">
          {info ? <>Įkelta įmonių: <b>{info.total.toLocaleString('lt-LT')}</b>, su kodu: <b>{info.with_code.toLocaleString('lt-LT')}</b>{info.updated_at && <span className="text-stone-500"> · {info.updated_at.slice(0, 10)}</span>}</> : '…'}
        </p>
        {busy && <span className="text-sm text-amber-800">{busy}</span>}
      </div>
      <Err msg={err} />
      <p className="mt-2 text-xs text-stone-500">
        Pragma įmonę atpažįsta tik pagal įmonės kodą. Sistema kodą randa pagal pavadinimą šiame sąraše (banko išraše – mokėtojams be kodo, pvz. Booking.com;
        pirkimų eksporte – tiekėjams). Įkeliant naują failą senas sąrašas pakeičiamas. Ranka įvestas kodas visada svarbesnis.
      </p>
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

type Row = { id: string; kind: PragmaItem['kind']; recId: number; name: string; unit: string; code: string | null }

export function NomNrCard({ onChanged }: { onChanged?: () => void }) {
  const [rows, setRows] = useState<Row[]>([])
  const [sel, setSel] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const load = () => Promise.all([getRawMaterials(), getPackagingMaterials()]).then(([m, p]) => {
    const list: Row[] = [
      ...m.data.data.filter((x: RawMaterial) => x.is_active !== false && x.unit !== undefined).map((x) => ({ id: `m${x.id}`, kind: 'material' as const, recId: x.id, name: x.name, unit: x.unit, code: x.pragma_code ?? null })),
      ...p.data.data.filter((x: PackagingMaterial) => x.is_active !== false).map((x) => ({ id: `p${x.id}`, kind: 'packaging' as const, recId: x.id, name: x.name, unit: x.unit, code: x.code })),
    ]
    setRows(list)
    setSel(Object.fromEntries(list.map((r) => [r.id, r.code ?? suggest(r.name, r.kind)?.code ?? ''])))
  }).catch((e) => setErr(errText(e)))
  useEffect(() => { load() }, [])

  const missing = rows.filter((r) => !r.code)
  const shown = useMemo(() => (showAll ? rows : missing), [rows, missing, showAll])

  const save = async (r: Row) => {
    setErr(null)
    const code = (sel[r.id] ?? '').trim() || null
    try {
      if (r.kind === 'material') await api.put(`/raw-materials/${r.recId}`, { pragma_code: code })
      else await api.put(`/packaging-materials/${r.recId}`, { code })
      await load(); onChanged?.()
    } catch (e) { setErr(errText(e)) }
  }

  return (
    <Card title="Žaliavų ir pakuočių Nom. Nr. (Pragma)" icon="tag"
      actions={<label className="no-print flex items-center gap-2 text-sm"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Rodyti ir jau priskirtus</label>}>
      <p className="mb-3 text-sm text-stone-700">Be Nom. Nr. liko: <b>{missing.filter((r) => r.kind === 'material').length}</b> žaliavų ir <b>{missing.filter((r) => r.kind === 'packaging').length}</b> pakuočių. Siūlomas atitikmuo parinktas pagal pavadinimą – patikrinkite ir spauskite „Išsaugoti“.</p>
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
                {mismatch && <span className="text-xs text-amber-800">⚠ Pragmoje matas „{it.unit}“, sistemoje „{r.unit}“ – kiekį reikės perskaičiuoti (eksportas bus sustabdytas).</span>}
              </span>
            )
          } },
          { header: '', render: (r) => (
            <button type="button" className={btnCls} disabled={(sel[r.id] ?? '') === (r.code ?? '')} onClick={() => save(r)}>Išsaugoti</button>
          ) },
        ]}
      />
      <Err msg={err} />
      <p className="mt-2 text-xs text-stone-500">Sąrašas – iš „Romnesos“ atsiųsto Pragmos prekių sąrašo (21 žaliava, 40 įpokavimo medžiagų). Jei prekės sąraše nėra (pvz. pienas), ją reikia sukurti Pragmoje ir pranešti Nom. Nr.</p>
    </Card>
  )
}
