import { Fragment, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  addJournalItem, deleteJournalEntry, deleteJournalItem, errText, getJournalEntries, getJournals, getStorageConditions, getWorkers,
  lockJournalEntry, saveJournalEntry, updateJournal, updateJournalItem,
  type Journal, type JournalEntry, type StorageCondition,
} from '../api'
import { downloadCsv } from '../csv'
import { Badge, Card, Err, Field, Table, btnCls, fmtDate, ghostBtnCls, inputCls, todayIso } from '../ui'

/**
 * Elektroniniai maisto saugos (RVASVT) žurnalai pagal įmonės procedūras PR-02…PR-08.
 * Filtrai: cechas, procedūra, tipas, paieška; įrašams - laikotarpis, objektas, atsakingas, tik nukrypimai;
 * temperatūrų žurnaluose rodomos neužpildytos darbo dienos.
 */

const CECH: Record<string, string> = { sakociai: 'Šakočių cechas', kulinarija: 'Kulinarinis cechas' }
const KIND: Record<string, string> = { temperature: 'Temperatūros', checklist: 'Patikrinimas', log: 'Registracija' }
const VIEWS = [
  { id: 'journals', label: 'Žurnalai' },
  { id: 'deviations', label: 'Nukrypimai ir neužpildytos dienos' },
  { id: 'storage', label: 'Žaliavų laikymo sąlygos' },
] as const
type View = (typeof VIEWS)[number]['id']
const RESP_KEY = 'romnesa_journal_responsible'

const monthBounds = (m: string) => {
  const [y, mo] = m.split('-').map(Number)
  const last = `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`
  return { from: `${m}-01`, to: last > todayIso() ? todayIso() : last }
}
const limitText = (j: Pick<Journal, 'temp_min' | 'temp_max' | 'humidity_max'>) => {
  const t = j.temp_min != null || j.temp_max != null ? `${j.temp_min ?? '…'}…${j.temp_max ?? '…'} °C` : ''
  const h = j.humidity_max != null ? `drėgmė ≤ ${j.humidity_max} %` : ''
  return [t, h].filter(Boolean).join(', ')
}
const fmtNum = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString('lt-LT', { maximumFractionDigits: 1 }))
/** Darbo dienos (pr–pn) laikotarpyje, ne vėlesnės už šiandien. */
function workdays(from: string, to: string): string[] {
  const out: string[] = []
  const end = to > todayIso() ? todayIso() : to
  for (let d = new Date(from + 'T00:00:00'); d.toISOString().slice(0, 10) <= end; d.setDate(d.getDate() + 1)) {
    const wd = d.getDay()
    if (wd !== 0 && wd !== 6) out.push(new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10))
  }
  return out
}
const resultTone = (r: string | null) => (r === 'blogai' || r === 'neatitinka' || r === 'neatlikta' ? 'red' : r === 'patenkinamai' ? 'amber' : 'green')

export default function JournalsPage() {
  const [view, setView] = useState<View>('journals')
  const [month, setMonth] = useState(todayIso().slice(0, 7))
  const { from, to } = monthBounds(month)
  const [cech, setCech] = useState<string>('sakociai')
  const [proc, setProc] = useState('')
  const [kind, setKind] = useState('')
  const [q, setQ] = useState('')
  const [journals, setJournals] = useState<Journal[]>([])
  const [sel, setSel] = useState<number | null>(null)
  const [workers, setWorkers] = useState<string[]>([])
  const [err, setErr] = useState<string | null>(null)

  const load = () => getJournals({ from, to }).then((r) => setJournals(r.data)).catch((e) => setErr(errText(e)))
  useEffect(() => { load() }, [from, to]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { getWorkers().then((r) => setWorkers(r.data.filter((w) => w.is_active).map((w) => w.name))).catch(() => {}) }, [])

  const procedures = useMemo(() => [...new Set(journals.filter((j) => !cech || j.cech === cech).map((j) => j.procedure))].sort(), [journals, cech])
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase()
    return journals.filter((j) => (!cech || j.cech === cech) && (!proc || j.procedure === proc) && (!kind || j.kind === kind)
      && (!n || `${j.code} ${j.name} ${j.location ?? ''} ${j.items.map((i) => i.name).join(' ')}`.toLowerCase().includes(n)))
  }, [journals, cech, proc, kind, q])
  const current = journals.find((j) => j.id === sel) ?? null
  useEffect(() => { if (!sel && shown.length) setSel(shown[0].id) }, [shown, sel])

  return (
    <div className="grid gap-4">
      <div className="no-print flex flex-wrap items-end gap-3">
        <div className="flex gap-1 rounded-lg bg-white p-1 ring-1 ring-stone-200">
          {VIEWS.map((v) => (
            <button key={v.id} type="button" onClick={() => setView(v.id)}
              className={`rounded-md px-3 py-1.5 text-sm ${view === v.id ? 'bg-amber-100 font-semibold text-stone-900' : 'text-stone-600 hover:bg-stone-50'}`}>{v.label}</button>
          ))}
        </div>
        {view !== 'storage' && <>
          <Field label="Mėnuo"><input type="month" className={inputCls} value={month} max={todayIso().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} /></Field>
          <Field label="Cechas">
            <select className={inputCls} value={cech} onChange={(e) => { setCech(e.target.value); setProc(''); setSel(null) }}>
              <option value="">Visi</option><option value="sakociai">Šakočių cechas</option><option value="kulinarija">Kulinarinis cechas</option>
            </select>
          </Field>
        </>}
      </div>
      <Err msg={err} />

      {view === 'journals' && (
        <div className="grid items-start gap-6 xl:grid-cols-[380px_1fr]">
          <Card title={`Žurnalai (${shown.length})`} icon="list" noPrint>
            <div className="mb-3 grid grid-cols-2 gap-2">
              <select className={inputCls} value={proc} onChange={(e) => setProc(e.target.value)}>
                <option value="">Visos procedūros</option>{procedures.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="">Visi tipai</option>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <input className={`${inputCls} col-span-2`} placeholder="Paieška: kodas, pavadinimas, vieta, objektas…" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <div className="grid max-h-[70vh] gap-1.5 overflow-y-auto pr-1">
              {shown.map((j) => (
                <button key={j.id} type="button" onClick={() => setSel(j.id)}
                  className={`rounded-lg px-3 py-2 text-left text-sm ring-1 ${sel === j.id ? 'bg-amber-50 ring-amber-300' : 'bg-white ring-stone-200 hover:bg-stone-50'}`}>
                  <span className="flex items-center justify-between gap-2"><b className="text-stone-900">{j.code}</b>
                    <span className="flex gap-1">{j.period_deviations > 0 && <Badge tone="red">{j.period_deviations} nukr.</Badge>}<Badge>{KIND[j.kind]}</Badge></span></span>
                  <span className="block text-stone-700">{j.name}</span>
                  <span className="block text-xs text-stone-500">{!cech && `${CECH[j.cech]} · `}įrašų šį mėn.: {j.period_entries}{j.last_entry_date && ` · paskutinis ${fmtDate(j.last_entry_date)}`}</span>
                </button>
              ))}
              {!shown.length && <p className="py-4 text-center text-sm text-stone-400">Žurnalų nerasta</p>}
            </div>
          </Card>
          {current ? <JournalDetail key={current.id} j={current} from={from} to={to} workers={workers} reload={load} /> : <Card title="Žurnalas" icon="doc"><p className="text-sm text-stone-500">Pasirinkite žurnalą kairėje.</p></Card>}
        </div>
      )}
      {view === 'deviations' && <DeviationsView journals={journals.filter((j) => !cech || j.cech === cech)} cech={cech} from={from} to={to} onOpen={(id) => { setSel(id); setView('journals') }} />}
      {view === 'storage' && <StorageView />}
    </div>
  )
}

// ================= Vienas žurnalas =================

function JournalDetail({ j, from, to, workers, reload }: { j: Journal; from: string; to: string; workers: string[]; reload: () => void }) {
  const [rows, setRows] = useState<JournalEntry[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [itemF, setItemF] = useState('')
  const [respF, setRespF] = useState('')
  const [devOnly, setDevOnly] = useState(false)
  const [settings, setSettings] = useState(false)
  const load = () => getJournalEntries({ journal_id: j.id, from, to }).then((r) => setRows(r.data)).catch((e) => setErr(errText(e)))
  useEffect(() => { load() }, [j.id, from, to]) // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = rows.filter((r) => (!itemF || String(r.journal_item_id) === itemF) && (!respF || (r.responsible ?? '').toLowerCase().includes(respF.toLowerCase())) && (!devOnly || r.is_deviation))
  const missing = useMemo(() => {
    if (j.kind !== 'temperature') return []
    const have = new Set(rows.map((r) => r.entry_date.slice(0, 10)))
    return workdays(from, to).filter((d) => !have.has(d))
  }, [rows, j.kind, from, to])
  const act = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); await load(); reload() } catch (e) { setErr(errText(e)) } }

  const toExcel = () => downloadCsv(`Zurnalas_${j.code.replace(/[^\w-]+/g, '_')}_${from}_${to}`,
    ['Data', 'Laikas', 'Objektas', 'Temperatūra, °C', 'Drėgmė, %', 'Vertinimas', 'Kiekis', ...(j.fields ?? []).map((f) => f.label), 'Atsakingas', 'Pastabos', 'Nukrypimas', 'Būsena'],
    filtered.map((r) => [fmtDate(r.entry_date), r.entry_time, r.item ? `${r.item.section ? r.item.section + ' – ' : ''}${r.item.name}` : '', r.temperature, r.humidity, r.result, r.qty,
      ...(j.fields ?? []).map((f) => r.data?.[f.key] ?? ''), r.responsible, r.notes, r.is_deviation ? 'taip' : '', r.is_locked ? 'Įspajamota' : 'Įvesta']))

  return (
    <div className="grid gap-6">
      <Card title={<span>{j.code} · {j.name}</span>} icon="doc"
        actions={<button type="button" className={`${ghostBtnCls} no-print`} onClick={() => setSettings((s) => !s)}>{settings ? 'Uždaryti nustatymus' : 'Nustatymai'}</button>}>
        <div className="grid gap-2 text-sm md:grid-cols-2 xl:grid-cols-4">
          <span><span className="text-stone-500">Cechas:</span> {CECH[j.cech]}</span>
          <span><span className="text-stone-500">Procedūra:</span> {j.procedure} · {KIND[j.kind]}</span>
          <span><span className="text-stone-500">Dažnumas:</span> {j.frequency ?? '—'}</span>
          <span><span className="text-stone-500">Vieta:</span> {j.location ?? '—'}</span>
          {j.kind === 'temperature' && <span className="md:col-span-2"><span className="text-stone-500">Kritinės ribos:</span> <b>{limitText(j) || <span className="text-amber-700">nenurodytos – įveskite nustatymuose</span>}</b></span>}
        </div>
        {j.notes && <p className="mt-2 rounded bg-[#fbf7f2] px-3 py-2 text-xs text-stone-600 ring-1 ring-stone-200">{j.notes}</p>}
        {settings && <JournalSettings j={j} onSaved={reload} />}
      </Card>

      <EntryForm j={j} workers={workers} onSaved={() => { load(); reload() }} />

      <Card title={`Įrašai · ${from} – ${to}`} icon="list"
        actions={<button type="button" className={`${ghostBtnCls} no-print`} disabled={!filtered.length} onClick={toExcel}>Excel</button>}>
        <div className="no-print mb-3 flex flex-wrap items-end gap-3">
          {j.items.length > 0 && (
            <Field label="Objektas">
              <select className={`${inputCls.replace('w-full', '')} w-72`} value={itemF} onChange={(e) => setItemF(e.target.value)}>
                <option value="">Visi objektai</option>
                {j.items.map((i) => <option key={i.id} value={i.id}>{i.section ? `${i.section} – ` : ''}{i.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="Atsakingas"><input className={`${inputCls.replace('w-full', '')} w-48`} value={respF} onChange={(e) => setRespF(e.target.value)} /></Field>
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={devOnly} onChange={(e) => setDevOnly(e.target.checked)} /> Tik nukrypimai</label>
        </div>
        {missing.length > 0 && (
          <p className="mb-3 rounded bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
            Neužpildytos darbo dienos ({missing.length}): {missing.map((d) => d.slice(5).replace('-', '.')).join(', ')}
          </p>
        )}
        <Table
          rows={filtered}
          empty="Šiuo laikotarpiu įrašų nėra"
          rowClass={(r) => (r.is_deviation ? 'bg-red-50' : '')}
          cols={[
            { header: 'Data', render: (r) => <span className="whitespace-nowrap">{fmtDate(r.entry_date)}{r.entry_time && <span className="block text-xs text-stone-500">{r.entry_time}</span>}</span> },
            ...(j.items.length ? [{ header: 'Objektas', render: (r: JournalEntry) => <span className="text-xs">{r.item?.section && <span className="block text-stone-500">{r.item.section}</span>}{r.item?.name ?? '—'}</span> }] : []),
            ...(j.kind === 'temperature' ? [
              { header: 'Temperatūra', align: 'right' as const, render: (r: JournalEntry) => <b className={r.is_deviation ? 'text-red-700' : ''}>{fmtNum(r.temperature)} °C</b> },
              ...(j.humidity_max != null ? [{ header: 'Drėgmė', align: 'right' as const, render: (r: JournalEntry) => (r.humidity == null ? '—' : `${fmtNum(r.humidity)} %`) }] : []),
            ] : []),
            ...(j.kind === 'checklist' ? [{ header: 'Vertinimas', align: 'center' as const, render: (r: JournalEntry) => (r.result ? <Badge tone={resultTone(r.result)}>{r.result}</Badge> : '—') },
              ...(j.items.some((i) => i.qty != null) ? [{ header: 'Kiekis', align: 'right' as const, render: (r: JournalEntry) => <>{r.qty ?? '—'}{r.item?.qty != null && <span className="text-xs text-stone-500"> / {r.item.qty}</span>}</> }] : [])] : []),
            ...(j.fields ?? []).map((f) => ({ header: f.label, render: (r: JournalEntry) => r.data?.[f.key] || '—' })),
            { header: 'Atsakingas', render: (r) => r.responsible ?? '—' },
            { header: 'Pastabos', render: (r) => <span className="text-xs">{r.notes ?? ''}</span> },
            { header: 'Būsena', align: 'center', render: (r) => (r.is_locked ? <Badge tone="green">Įspajamota</Badge> : <Badge>Įvesta</Badge>) },
            { header: 'Veiksmai', align: 'center', render: (r) => (
              <span className="no-print flex justify-center gap-3 whitespace-nowrap text-sm">
                <button className={r.is_locked ? 'text-blue-600 hover:underline' : 'text-stone-700 hover:underline'} onClick={() => act(() => lockJournalEntry(r.id))}>{r.is_locked ? 'Atrakinti' : 'Įspajamoti'}</button>
                {!r.is_locked && <button className="text-red-600 hover:underline" onClick={() => window.confirm('Ištrinti įrašą?') && act(() => deleteJournalEntry(r.id))}>Trinti</button>}
              </span>
            ) },
          ]}
        />
        <Err msg={err} />
      </Card>
    </div>
  )
}

// ================= Įrašo forma =================

function EntryForm({ j, workers, onSaved }: { j: Journal; workers: string[]; onSaved: () => void }) {
  const remembered = (() => { try { return localStorage.getItem(RESP_KEY) ?? '' } catch { return '' } })()
  const [date, setDate] = useState(todayIso())
  const [time, setTime] = useState('')
  const [resp, setResp] = useState(remembered)
  const [temp, setTemp] = useState('')
  const [hum, setHum] = useState('')
  const [notes, setNotes] = useState('')
  const [data, setData] = useState<Record<string, string>>({})
  const [res, setRes] = useState<Record<number, string>>({})
  const [qty, setQty] = useState<Record<number, string>>({})
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const results = j.results ?? ['atitinka', 'neatitinka']
  const tNum = temp === '' ? null : Number(temp.replace(',', '.'))
  const out = tNum != null && ((j.temp_min != null && tNum < j.temp_min) || (j.temp_max != null && tNum > j.temp_max))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr(null)
    try {
      await saveJournalEntry({
        journal_id: j.id, entry_date: date, entry_time: time || null, responsible: resp.trim(), notes: notes.trim() || null,
        temperature: j.kind === 'temperature' ? tNum : null,
        humidity: j.kind === 'temperature' && hum !== '' ? Number(hum.replace(',', '.')) : null,
        data: Object.keys(data).length ? Object.fromEntries(Object.entries(data).filter(([, v]) => v !== '')) : null,
        items: j.kind === 'checklist' ? j.items.map((i) => ({ journal_item_id: i.id, result: res[i.id] || null, qty: qty[i.id] === undefined || qty[i.id] === '' ? null : +qty[i.id] }))
          .filter((i) => i.result || i.qty != null) : undefined,
      })
      try { localStorage.setItem(RESP_KEY, resp.trim()) } catch { /* nesvarbu */ }
      setTemp(''); setHum(''); setNotes(''); setData({}); setRes({}); setQty({})
      onSaved()
    } catch (e2) { setErr(errText(e2)) } finally { setBusy(false) }
  }
  const allOk = () => setRes(Object.fromEntries(j.items.map((i) => [i.id, results[0]])))
  const sections = [...new Set(j.items.map((i) => i.section ?? ''))]

  return (
    <Card title="Naujas įrašas" icon="plus" noPrint>
      <form onSubmit={submit} className="grid gap-4">
        <div className="grid gap-4 md:grid-cols-4">
          <Field label="Data" required><input type="date" className={inputCls} value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} required /></Field>
          <Field label="Laikas"><input type="time" className={inputCls} value={time} onChange={(e) => setTime(e.target.value)} /></Field>
          <Field label="Atsakingas (vardas, pavardė)" required>
            <input className={inputCls} list="dl-journal-resp" maxLength={100} value={resp} onChange={(e) => setResp(e.target.value)} required />
            <datalist id="dl-journal-resp">{workers.map((w) => <option key={w} value={w} />)}</datalist>
          </Field>
          {j.kind === 'temperature' && (
            <Field label={`Temperatūra, °C${limitText(j) ? ` (${limitText(j)})` : ''}`} required>
              <input type="text" inputMode="decimal" className={`${inputCls} ${out ? 'border-red-400 bg-red-50' : ''}`} value={temp} onChange={(e) => setTemp(e.target.value)} required />
            </Field>
          )}
        </div>
        {j.kind === 'temperature' && (j.humidity_max != null) && (
          <div className="grid gap-4 md:grid-cols-4">
            <Field label={`Drėgmė, % (≤ ${j.humidity_max})`}><input type="text" inputMode="decimal" className={inputCls} value={hum} onChange={(e) => setHum(e.target.value)} /></Field>
          </div>
        )}
        {out && <p className="text-sm font-medium text-red-700">⚠ Temperatūra už kritinių ribų – įrašas bus pažymėtas kaip nukrypimas. Pastabose nurodykite koregavimo veiksmus.</p>}
        {(j.fields ?? []).length > 0 && (
          <div className="grid gap-4 md:grid-cols-4">
            {(j.fields ?? []).map((f) => (
              <Field key={f.key} label={f.label}>
                {f.type === 'select'
                  ? <select className={inputCls} value={data[f.key] ?? ''} onChange={(e) => setData({ ...data, [f.key]: e.target.value })}><option value="">—</option>{(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}</select>
                  : <input className={inputCls} inputMode={f.type === 'number' ? 'decimal' : undefined} maxLength={255} value={data[f.key] ?? ''} onChange={(e) => setData({ ...data, [f.key]: e.target.value })} />}
              </Field>
            ))}
          </div>
        )}
        {j.kind === 'checklist' && (
          j.items.length === 0
            ? <p className="text-sm text-amber-800">Šiam žurnalui dar nėra objektų – pridėkite juos „Nustatymuose“.</p>
            : (
              <div className="overflow-x-auto rounded-lg ring-1 ring-stone-200">
                <div className="flex items-center justify-between bg-[#f8f1e7] px-3 py-2 text-sm">
                  <span>Pažymėkite vertinimą tik patikrintiems objektams.</span>
                  <button type="button" className="font-semibold text-amber-800 hover:underline" onClick={allOk}>Visiems „{results[0]}“</button>
                </div>
                <table className="w-full text-sm">
                  <tbody>
                    {sections.map((s) => (
                      <Fragment key={`s-${s}`}>{s && <tr className="bg-stone-50"><td colSpan={4} className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-stone-600">{s}</td></tr>}
                        {j.items.filter((i) => (i.section ?? '') === s).map((i) => (
                          <tr key={i.id} className="border-t border-stone-100 [&>td]:px-3 [&>td]:py-1.5">
                            <td>{i.name}{i.frequency && <span className="ml-2 text-xs text-stone-500">{i.frequency}</span>}</td>
                            {i.qty != null && <td className="w-28 text-right text-xs text-stone-500">turi būti {i.qty}</td>}
                            {i.qty != null && <td className="w-24"><input type="number" min="0" className={`${inputCls} text-right`} placeholder="yra" value={qty[i.id] ?? ''} onChange={(e) => setQty({ ...qty, [i.id]: e.target.value })} /></td>}
                            <td className="w-[340px]" colSpan={i.qty != null ? 1 : 3}>
                              <span className="flex flex-wrap gap-1">
                                {results.map((r) => (
                                  <button key={r} type="button" onClick={() => setRes({ ...res, [i.id]: res[i.id] === r ? '' : r })}
                                    className={`rounded px-2 py-0.5 text-xs ring-1 ${res[i.id] === r ? (resultTone(r) === 'red' ? 'bg-red-100 ring-red-300 font-semibold' : resultTone(r) === 'amber' ? 'bg-amber-100 ring-amber-300 font-semibold' : 'bg-green-100 ring-green-300 font-semibold') : 'bg-white ring-stone-200'}`}>{r}</button>
                                ))}
                              </span>
                            </td>
                          </tr>
                        ))}</Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )
        )}
        <Field label="Pastabos / koregavimo veiksmai"><input className={inputCls} maxLength={255} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <div className="flex justify-end"><button className={btnCls} disabled={busy}>{busy ? 'Saugoma…' : 'Išsaugoti įrašą'}</button></div>
        <Err msg={err} />
      </form>
    </Card>
  )
}

// ================= Nustatymai =================

function JournalSettings({ j, onSaved }: { j: Journal; onSaved: () => void }) {
  const [f, setF] = useState({ name: j.name, frequency: j.frequency ?? '', location: j.location ?? '', temp_min: j.temp_min?.toString() ?? '', temp_max: j.temp_max?.toString() ?? '', humidity_max: j.humidity_max?.toString() ?? '', notes: j.notes ?? '' })
  const [it, setIt] = useState({ section: '', name: '', frequency: '', qty: '' })
  const [err, setErr] = useState<string | null>(null)
  const num = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')))
  const save = async (e: FormEvent) => {
    e.preventDefault(); setErr(null)
    try {
      await updateJournal(j.id, { name: f.name.trim(), frequency: f.frequency.trim() || null, location: f.location.trim() || null, temp_min: num(f.temp_min), temp_max: num(f.temp_max), humidity_max: num(f.humidity_max), notes: f.notes.trim() || null })
      onSaved()
    } catch (e2) { setErr(errText(e2)) }
  }
  const addItem = async (e: FormEvent) => {
    e.preventDefault(); setErr(null)
    try { await addJournalItem(j.id, { section: it.section.trim() || null, name: it.name.trim(), frequency: it.frequency.trim() || null, qty: it.qty === '' ? null : +it.qty }); setIt({ ...it, name: '', qty: '' }); onSaved() } catch (e2) { setErr(errText(e2)) }
  }
  const act = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); onSaved() } catch (e) { setErr(errText(e)) } }

  return (
    <div className="no-print mt-4 grid gap-4 border-t border-stone-200 pt-4">
      <form onSubmit={save} className="grid gap-3 md:grid-cols-3">
        <Field label="Pavadinimas"><input className={inputCls} maxLength={200} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
        <Field label="Dažnumas"><input className={inputCls} maxLength={120} value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value })} /></Field>
        <Field label="Vieta"><input className={inputCls} maxLength={200} value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} /></Field>
        {j.kind === 'temperature' && <>
          <Field label="Kritinė riba nuo, °C"><input className={inputCls} inputMode="decimal" value={f.temp_min} onChange={(e) => setF({ ...f, temp_min: e.target.value })} /></Field>
          <Field label="Kritinė riba iki, °C"><input className={inputCls} inputMode="decimal" value={f.temp_max} onChange={(e) => setF({ ...f, temp_max: e.target.value })} /></Field>
          <Field label="Didžiausia drėgmė, %"><input className={inputCls} inputMode="decimal" value={f.humidity_max} onChange={(e) => setF({ ...f, humidity_max: e.target.value })} /></Field>
        </>}
        <div className="md:col-span-3"><Field label="Pastabos"><textarea className={`${inputCls} min-h-16`} maxLength={2000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field></div>
        <div className="md:col-span-3"><button className={btnCls}>Išsaugoti nustatymus</button></div>
      </form>
      {j.kind === 'checklist' && (
        <div className="grid gap-2">
          <h3 className="text-sm font-semibold text-stone-800">Objektai / patikrinimo punktai ({j.items.length})</h3>
          <div className="max-h-80 overflow-y-auto rounded ring-1 ring-stone-200">
            <table className="w-full text-sm">
              <tbody>
                {j.items.map((i) => (
                  <tr key={i.id} className="border-t border-stone-100 [&>td]:px-2 [&>td]:py-1">
                    <td className="w-40 text-xs text-stone-500">{i.section ?? ''}</td>
                    <td><input className={inputCls} defaultValue={i.name} maxLength={255} onBlur={(e) => e.target.value.trim() && e.target.value !== i.name && act(() => updateJournalItem(i.id, { name: e.target.value.trim() }))} /></td>
                    <td className="w-28"><input className={inputCls} placeholder="dažnumas" defaultValue={i.frequency ?? ''} maxLength={60} onBlur={(e) => e.target.value !== (i.frequency ?? '') && act(() => updateJournalItem(i.id, { frequency: e.target.value.trim() || null }))} /></td>
                    <td className="w-20"><input className={inputCls} type="number" min="0" placeholder="kiekis" defaultValue={i.qty ?? ''} onBlur={(e) => e.target.value !== String(i.qty ?? '') && act(() => updateJournalItem(i.id, { qty: e.target.value === '' ? null : +e.target.value }))} /></td>
                    <td className="w-14 text-center"><button type="button" className="text-red-600 hover:underline" onClick={() => window.confirm(`Pašalinti „${i.name}“?`) && act(() => deleteJournalItem(i.id))}>Trinti</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <form onSubmit={addItem} className="grid gap-2 md:grid-cols-[1fr_2fr_1fr_100px_auto]">
            <input className={inputCls} placeholder="Grupė / vieta" maxLength={120} value={it.section} onChange={(e) => setIt({ ...it, section: e.target.value })} />
            <input className={inputCls} placeholder="Objektas" maxLength={255} value={it.name} onChange={(e) => setIt({ ...it, name: e.target.value })} required />
            <input className={inputCls} placeholder="Dažnumas" maxLength={60} value={it.frequency} onChange={(e) => setIt({ ...it, frequency: e.target.value })} />
            <input className={inputCls} type="number" min="0" placeholder="Kiekis" value={it.qty} onChange={(e) => setIt({ ...it, qty: e.target.value })} />
            <button className={ghostBtnCls}>Pridėti</button>
          </form>
        </div>
      )}
      <Err msg={err} />
    </div>
  )
}

// ================= Nukrypimai ir neužpildytos dienos =================

function DeviationsView({ journals, cech, from, to, onOpen }: { journals: Journal[]; cech: string; from: string; to: string; onOpen: (id: number) => void }) {
  const [all, setAll] = useState<JournalEntry[]>([])
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { getJournalEntries({ cech: cech || undefined, from, to }).then((r) => setAll(r.data)).catch((e) => setErr(errText(e))) }, [cech, from, to])
  const dev = all.filter((r) => r.is_deviation)
  const days = workdays(from, to)
  const gaps = journals.filter((j) => j.kind === 'temperature' && j.is_active).map((j) => {
    const have = new Set(all.filter((r) => r.journal_id === j.id).map((r) => r.entry_date.slice(0, 10)))
    return { id: j.id, j, missing: days.filter((d) => !have.has(d)) }
  }).filter((g) => g.missing.length)

  return (
    <div className="grid gap-6">
      <Card title={`Nukrypimai · ${from} – ${to} (${dev.length})`} icon="info">
        <Err msg={err} />
        <Table
          rows={dev}
          empty="Nukrypimų nėra"
          rowClass={() => 'bg-red-50/60'}
          cols={[
            { header: 'Data', render: (r) => <span className="whitespace-nowrap">{fmtDate(r.entry_date)} {r.entry_time ?? ''}</span> },
            { header: 'Žurnalas', render: (r) => <button className="text-left text-amber-800 hover:underline" onClick={() => onOpen(r.journal_id)}><b>{r.journal?.code}</b><span className="block text-xs text-stone-600">{r.journal?.name}</span></button> },
            { header: 'Objektas', render: (r) => r.item?.name ?? '—' },
            { header: 'Reikšmė', render: (r) => (r.temperature != null ? <b className="text-red-700">{fmtNum(r.temperature)} °C{r.journal && limitText(r.journal) ? <span className="block text-xs font-normal text-stone-500">ribos {limitText(r.journal)}</span> : null}</b> : r.humidity != null ? `${fmtNum(r.humidity)} %` : <Badge tone="red">{r.result ?? '—'}</Badge>) },
            { header: 'Atsakingas', render: (r) => r.responsible ?? '—' },
            { header: 'Koregavimo veiksmai / pastabos', render: (r) => r.notes ?? <span className="text-xs text-amber-700">neįrašyta</span> },
          ]}
        />
      </Card>
      <Card title="Neužpildytos darbo dienos (temperatūrų žurnalai)" icon="history">
        <Table
          rows={gaps}
          empty="Visi temperatūrų žurnalai užpildyti"
          cols={[
            { header: 'Žurnalas', render: (g) => <button className="text-left text-amber-800 hover:underline" onClick={() => onOpen(g.j.id)}><b>{g.j.code}</b><span className="block text-xs text-stone-600">{g.j.name}</span></button> },
            { header: 'Neužpildyta dienų', align: 'right', render: (g) => <b>{g.missing.length}</b> },
            { header: 'Datos', render: (g) => <span className="text-xs">{g.missing.map((d) => d.slice(5).replace('-', '.')).join(', ')}</span> },
          ]}
        />
        <p className="mt-2 text-xs text-stone-500">Tikrinamos darbo dienos (pirmadienis–penktadienis) iki šiandien. Elektroniniai įrašai pradedami vesti nuo įdiegimo dienos – ankstesni įrašai lieka popieriniuose žurnaluose.</p>
      </Card>
    </div>
  )
}

function StorageView() {
  const [rows, setRows] = useState<StorageCondition[]>([])
  useEffect(() => { getStorageConditions().then((r) => setRows(r.data)).catch(() => {}) }, [])
  return (
    <Card title="Maisto žaliavų ir produktų priėmimo bei laikymo sąlygos" icon="leaf">
      <Table rows={rows} cols={[
        { header: 'Produktų grupė', render: (r) => <b>{r.product_group}</b> },
        { header: 'Aplinkos temperatūra', render: (r) => r.temperature ?? '—' },
        { header: 'Santykinė drėgmė', render: (r) => r.humidity ?? '—' },
        { header: 'Kiti reikalavimai', render: (r) => r.other ?? '—' },
      ]} />
      <p className="mt-2 text-xs text-stone-500">Iš žurnalo DI-04/PR-04 (žaliavų sandėlis) lentelės.</p>
    </Card>
  )
}
