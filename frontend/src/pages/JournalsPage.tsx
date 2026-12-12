import { Fragment, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  addJournalItem, deleteJournalEntry, deleteJournalItem, errText, getJournalEntries, getJournals, getStorageConditions, getWorkers,
  lockJournalEntry, saveJournalEntry, updateJournal, updateJournalItem,
  type Journal, type JournalEntry, type StorageCondition,
} from '../api'
import { downloadCsv } from '../csv'
import { Badge, Card, Err, Field, Icon, Table, btnCls, fmtDate, ghostBtnCls, inputCls, todayIso, type IconName } from '../ui'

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

/** Neužpildytos darbo dienos – tik nuo pirmo elektroninio įrašo (anksčiau pildyta popieriuje). */
function missingDays(j: Journal, have: Set<string>, from: string, to: string): string[] {
  if (j.kind !== 'temperature' || !j.first_entry_date) return []
  const start = j.first_entry_date > from ? j.first_entry_date : from
  return workdays(start, to).filter((d) => !have.has(d))
}
const isWorkday = (iso: string) => { const d = new Date(iso + 'T00:00:00').getDay(); return d !== 0 && d !== 6 }

/** Trumpa pildymo instrukcija pagal žurnalo tipą (3 žingsniai). */
const STEPS: Record<Journal['kind'], string[]> = {
  temperature: [
    'Išmatuokite temperatūrą nurodytu laiku.',
    'Įrašykite reikšmę, laiką ir savo vardą.',
    'Jei temperatūra už ribų – pastabose parašykite, ką padarėte (pvz. pakoregavote termostatą, perkėlėte produkciją).',
  ],
  checklist: [
    'Apžiūrėkite sąraše nurodytus objektus.',
    'Spauskite „Visiems …“, tada pakeiskite tik neatitinkančius.',
    'Neatitikimą paaiškinkite pastabose – įrašas bus pažymėtas nukrypimu.',
  ],
  log: [
    'Pildykite kiekvieną kartą, kai atliekamas veiksmas (gaunama, išduodama, plaunama, dezinfekuojama).',
    'Užpildykite laukus ir įrašykite savo vardą.',
    'Pastabose – nukrypimai ar papildoma informacija.',
  ],
}
const KIND_GROUP: { kind: Journal['kind']; title: string; icon: IconName }[] = [
  { kind: 'temperature', title: 'Temperatūros matavimai', icon: 'chart' },
  { kind: 'checklist', title: 'Patikrinimai ir valymas', icon: 'check' },
  { kind: 'log', title: 'Registracijos žurnalai', icon: 'doc' },
]
/** „Temperatūrų registravimo žurnalas – kiaušiniai“ → „Kiaušiniai“ + paantraštė. */
const titleOf = (j: Journal) => {
  const k = j.name.indexOf(' – ')
  if (k < 0) return { title: j.name, sub: '' }
  const t = j.name.slice(k + 3)
  return { title: t.charAt(0).toUpperCase() + t.slice(1), sub: j.name.slice(0, k) }
}
const isCurrentMonth = (m: string) => m === todayIso().slice(0, 7)
const todayMissingOf = (j: Journal, month: string) => j.kind === 'temperature' && j.is_active && isWorkday(todayIso()) && !j.today_entries && isCurrentMonth(month)

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg border border-[var(--line)] bg-white p-0.5 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
      {options.map(([k, l]) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} onClick={() => onChange(k)}
          className={`rounded-md px-3 py-1.5 text-sm whitespace-nowrap transition-colors ${value === k ? 'bg-[var(--espresso)] font-medium text-[#F6F2EA]' : 'text-stone-600 hover:bg-[var(--paper)] hover:text-stone-900'}`}>{l}</button>
      ))}
    </div>
  )
}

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

  const inCech = useMemo(() => journals.filter((j) => !cech || j.cech === cech), [journals, cech])
  const procedures = useMemo(() => [...new Set(inCech.map((j) => j.procedure))].sort(), [inCech])
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase()
    const order = KIND_GROUP.map((g) => g.kind)
    return inCech.filter((j) => (!proc || j.procedure === proc) && (!kind || j.kind === kind)
      && (!n || `${j.code} ${j.name} ${j.location ?? ''} ${j.items.map((i) => i.name).join(' ')}`.toLowerCase().includes(n)))
      // sąrašo tvarka: temperatūros, patikrinimai, registracija
      .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
  }, [inCech, proc, kind, q])
  const current = journals.find((j) => j.id === sel) ?? null
  useEffect(() => { if (!sel && shown.length) setSel(shown[0].id) }, [shown, sel])

  // šiandienos būklė: temperatūrų žurnalai
  const tempToday = inCech.filter((j) => j.kind === 'temperature' && j.is_active)
  const missingToday = tempToday.filter((j) => todayMissingOf(j, month))
  const doneToday = tempToday.filter((j) => (j.today_entries ?? 0) > 0).length
  const monthDeviations = inCech.reduce((a, j) => a + (j.period_deviations || 0), 0)

  return (
    <div className="grid gap-5">
      <div className="no-print flex flex-wrap items-center gap-3">
        <Segmented label="Vaizdas" value={view} onChange={setView} options={VIEWS.map((v) => [v.id, v.label] as [View, string])} />
        <span className="flex-1" />
        <Segmented label="Cechas" value={cech} onChange={(v) => { setCech(v); setProc(''); setSel(null) }}
          options={[['sakociai', 'Šakočių cechas'], ['kulinarija', 'Kulinarinis cechas'], ['', 'Visi']]} />
        {view !== 'storage' && (
          <label className="flex items-center gap-2 text-sm text-stone-600">Mėnuo
            <input type="month" className={`${inputCls.replace('w-full', '')} w-44`} value={month} max={todayIso().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          </label>
        )}
      </div>
      <Err msg={err} />

      {view === 'journals' && isCurrentMonth(month) && tempToday.length > 0 && (
        <section className="no-print grid gap-4 rounded-xl border border-[var(--line)] bg-white px-5 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] md:grid-cols-[auto_1fr_auto] md:items-center">
          <div className="flex items-baseline gap-2">
            <span className="font-display text-[34px] leading-none font-semibold tabular-nums">{doneToday}<span className="text-stone-400">/{tempToday.length}</span></span>
            <span className="text-sm leading-tight text-stone-600">temperatūrų žurnalų<br />šiandien užpildyta</span>
          </div>
          <div className="grid gap-2">
            <div className="h-2 overflow-hidden rounded-full bg-[var(--paper-2)]">
              <div className="h-full rounded-full bg-[var(--ok)] transition-[width] duration-700" style={{ width: `${tempToday.length ? (doneToday / tempToday.length) * 100 : 0}%` }} />
            </div>
            {!isWorkday(todayIso())
              ? <p className="text-sm text-stone-500">Šiandien ne darbo diena – matavimai neprivalomi.</p>
              : missingToday.length
                ? <div className="flex flex-wrap items-center gap-1.5 text-sm"><span className="text-stone-500">Dar neužpildyta:</span>
                    {missingToday.map((j) => (
                      <button key={j.id} type="button" onClick={() => { setSel(j.id); setView('journals') }}
                        className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[13px] text-amber-900 hover:border-amber-500">{titleOf(j).title}</button>
                    ))}
                  </div>
                : <p className="text-sm font-medium text-green-800">Visi šiandienos matavimai įrašyti.</p>}
          </div>
          <button type="button" onClick={() => setView('deviations')} className="justify-self-start rounded-lg px-3 py-2 text-left hover:bg-[var(--paper)] md:justify-self-end">
            <span className={`block font-display text-[26px] leading-none font-semibold tabular-nums ${monthDeviations ? 'text-[var(--bad)]' : 'text-stone-400'}`}>{monthDeviations}</span>
            <span className="text-xs text-stone-500">nukrypimų šį mėnesį →</span>
          </button>
        </section>
      )}

      {view === 'journals' && (
        <div className="grid items-start gap-5 xl:grid-cols-[360px_1fr]">
          <aside className="no-print overflow-hidden rounded-xl border border-[var(--line)] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] xl:sticky xl:top-[92px]">
            <div className="grid gap-2 border-b border-[var(--line-soft)] p-3">
              <div className="relative">
                <Icon name="search" className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input className={`${inputCls} pl-8`} placeholder="Ieškoti žurnalo ar objekto…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Paieška" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select className={`${inputCls} text-[13px]`} value={proc} onChange={(e) => setProc(e.target.value)} aria-label="Procedūra">
                  <option value="">Visos procedūros</option>{procedures.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
                <select className={`${inputCls} text-[13px]`} value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Tipas">
                  <option value="">Visi tipai</option>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
            </div>
            <div className="max-h-[calc(100vh-260px)] overflow-y-auto py-1">
              {KIND_GROUP.map((g) => {
                const list = shown.filter((j) => j.kind === g.kind)
                if (!list.length) return null
                return (
                  <div key={g.kind} className="pb-1">
                    <p className="sticky top-0 z-10 flex items-center gap-2 bg-white/95 px-4 pt-3 pb-1.5 text-[10.5px] font-semibold tracking-[0.12em] text-[var(--crust)] uppercase backdrop-blur-sm">
                      <Icon name={g.icon} className="h-3.5 w-3.5" />{g.title}<span className="font-normal text-stone-400">{list.length}</span>
                    </p>
                    {list.map((j) => {
                      const { title, sub } = titleOf(j)
                      const miss = todayMissingOf(j, month)
                      const done = j.kind === 'temperature' && isCurrentMonth(month) && !!j.today_entries
                      const on = sel === j.id
                      return (
                        <button key={j.id} type="button" onClick={() => setSel(j.id)} aria-current={on ? 'true' : undefined}
                          className={`relative flex w-full items-start gap-3 px-4 py-2.5 text-left transition-colors ${on ? 'bg-[var(--paper)]' : 'hover:bg-[#FBF8F3]'}`}>
                          {on && <span aria-hidden className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r bg-[var(--amber)]" />}
                          <span className="mt-1.5 shrink-0" title={done ? 'Šiandien įrašyta' : miss ? 'Šiandien dar neįrašyta' : undefined}>
                            {done ? <span className="grid h-3.5 w-3.5 place-items-center rounded-full bg-[var(--ok)] text-white"><Icon name="check" className="h-2.5 w-2.5" /></span>
                              : miss ? <span className="block h-3.5 w-3.5 rounded-full border-2 border-amber-500 bg-amber-100" />
                                : <span className="block h-3.5 w-3.5 rounded-full border border-stone-300 bg-stone-100" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className={`block text-[14.5px] leading-snug ${on ? 'font-semibold' : 'font-medium'} text-[var(--ink)]`}>{title}</span>
                            <span className="mt-0.5 block truncate text-xs text-stone-500"><span className="font-mono">{j.code}</span>{j.kind !== 'temperature' && sub && ` · ${sub}`}{!cech && ` · ${CECH[j.cech]}`}</span>
                          </span>
                          <span className="flex shrink-0 flex-col items-end gap-1 pt-0.5">
                            {j.kind === 'temperature' && <span className={`rounded px-1.5 py-px text-[11.5px] tabular-nums ring-1 ring-inset ${limitText(j) ? 'bg-sky-50 text-sky-900 ring-sky-200' : 'bg-amber-50 text-amber-800 ring-amber-200'}`}>{limitText({ ...j, humidity_max: null }) || 'be ribų'}</span>}
                            {j.period_deviations > 0 && <span className="rounded bg-red-50 px-1.5 py-px text-[11.5px] font-medium text-red-700 ring-1 ring-red-200 ring-inset">{j.period_deviations} nukr.</span>}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )
              })}
              {!shown.length && <p className="py-8 text-center text-sm text-stone-500">Žurnalų nerasta</p>}
            </div>
          </aside>
          {current ? <JournalDetail key={current.id} j={current} month={month} from={from} to={to} workers={workers} reload={load} /> : <Card title="Žurnalas" icon="doc"><p className="text-sm text-stone-500">Pasirinkite žurnalą sąraše.</p></Card>}
        </div>
      )}
      {view === 'deviations' && <DeviationsView journals={inCech} cech={cech} from={from} to={to} onOpen={(id) => { setSel(id); setView('journals') }} />}
      {view === 'storage' && <StorageView />}
    </div>
  )
}

// ================= Vienas žurnalas =================

/** Kritinių ribų juosta su paskutiniu matavimu. */
function RangeBar({ min, max, value }: { min: number | null; max: number | null; value: number | null }) {
  if (min == null && max == null) return null
  const lo = (min ?? (max as number) - 10) - 4, hi = (max ?? (min as number) + 10) + 4
  const pos = (v: number) => `${Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100))}%`
  const out = value != null && ((min != null && value < min) || (max != null && value > max))
  return (
    <div className="relative mt-2 mb-1 h-2 rounded-full bg-red-100">
      <div className="absolute inset-y-0 rounded-full bg-green-200" style={{ left: min != null ? pos(min) : '0%', right: max != null ? `calc(100% - ${pos(max)})` : '0%' }} />
      {value != null && (
        <span className={`absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow ${out ? 'bg-[var(--bad)]' : 'bg-[var(--ok)]'}`} style={{ left: pos(value) }} title={`${fmtNum(value)} °C`} />
      )}
    </div>
  )
}

/** Mėnesio kalendorius: kurios dienos užpildytos, kurių trūksta, kur nukrypimai. */
function MonthStrip({ j, month, rows }: { j: Journal; month: string; rows: JournalEntry[] }) {
  const [y, m] = month.split('-').map(Number)
  const days = new Date(y, m, 0).getDate()
  const byDay = new Map<string, JournalEntry[]>()
  rows.forEach((r) => { const d = r.entry_date.slice(0, 10); byDay.set(d, [...(byDay.get(d) ?? []), r]) })
  const today = todayIso()
  const firstWd = (new Date(y, m - 1, 1).getDay() + 6) % 7
  const cells = Array.from({ length: days }, (_, i) => {
    const d = `${month}-${String(i + 1).padStart(2, '0')}`
    const list = byDay.get(d) ?? []
    const dev = list.some((r) => r.is_deviation)
    const wd = isWorkday(d)
    const started = !!j.first_entry_date && d >= j.first_entry_date
    const state = d > today ? 'future' : list.length ? (dev ? 'dev' : 'ok') : wd && started ? 'miss' : wd ? 'none' : 'off'
    return { d, n: i + 1, list, state }
  })
  const tone: Record<string, string> = {
    ok: 'bg-green-100 text-green-900 ring-green-200', dev: 'bg-red-100 text-red-900 ring-red-300 font-semibold', miss: 'bg-amber-50 text-amber-900 ring-amber-300',
    none: 'bg-white text-stone-400 ring-[var(--line)]', off: 'bg-[var(--paper)] text-stone-300 ring-transparent', future: 'bg-white text-stone-300 ring-[var(--line-soft)]',
  }
  return (
    <div>
      <div className="grid grid-cols-7 gap-1 text-center text-[10.5px] font-medium tracking-wide text-stone-400 uppercase">
        {['Pr', 'An', 'Tr', 'Kt', 'Pn', 'Št', 'Sk'].map((w) => <span key={w}>{w}</span>)}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {Array.from({ length: firstWd }, (_, i) => <span key={`e${i}`} />)}
        {cells.map((c) => (
          <span key={c.d} className={`flex h-9 flex-col items-center justify-center rounded-md text-[12.5px] tabular-nums ring-1 ring-inset ${tone[c.state]} ${c.d === today ? 'outline-2 outline-offset-1 outline-[var(--amber)]' : ''}`}
            title={`${c.d}${c.list.length ? ' · ' + c.list.map((r) => (r.temperature != null ? `${r.entry_time ?? ''} ${fmtNum(r.temperature)} °C` : r.result ?? 'įrašas')).join(', ') : c.state === 'miss' ? ' · neužpildyta' : ''}`}>
            {c.n}
            {c.list.length > 1 && <span className="-mt-0.5 text-[9px] leading-none opacity-70">×{c.list.length}</span>}
          </span>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-stone-500">
        <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-green-200" />įrašyta</span>
        <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-red-200" />nukrypimas</span>
        <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm border border-dashed border-amber-400 bg-amber-50" />neužpildyta</span>
        <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-[var(--paper-2)]" />savaitgalis</span>
      </div>
    </div>
  )
}

function JournalDetail({ j, month, from, to, workers, reload }: { j: Journal; month: string; from: string; to: string; workers: string[]; reload: () => void }) {
  const [rows, setRows] = useState<JournalEntry[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [itemF, setItemF] = useState('')
  const [respF, setRespF] = useState('')
  const [devOnly, setDevOnly] = useState(false)
  const [settings, setSettings] = useState(false)
  const load = () => getJournalEntries({ journal_id: j.id, from, to }).then((r) => setRows(r.data)).catch((e) => setErr(errText(e)))
  useEffect(() => { load() }, [j.id, from, to]) // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = rows.filter((r) => (!itemF || String(r.journal_item_id) === itemF) && (!respF || (r.responsible ?? '').toLowerCase().includes(respF.toLowerCase())) && (!devOnly || r.is_deviation))
  const missing = useMemo(() => missingDays(j, new Set(rows.map((r) => r.entry_date.slice(0, 10))), from, to), [rows, j, from, to])
  const act = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); await load(); reload() } catch (e) { setErr(errText(e)) } }
  const last = useMemo(() => [...rows].filter((r) => r.temperature != null).sort((a, b) => `${b.entry_date}${b.entry_time ?? ''}`.localeCompare(`${a.entry_date}${a.entry_time ?? ''}`))[0] ?? null, [rows])
  const { title, sub } = titleOf(j)

  const toExcel = () => downloadCsv(`Zurnalas_${j.code.replace(/[^\w-]+/g, '_')}_${from}_${to}`,
    ['Data', 'Laikas', 'Objektas', 'Temperatūra, °C', 'Drėgmė, %', 'Vertinimas', 'Kiekis', ...(j.fields ?? []).map((f) => f.label), 'Atsakingas', 'Pastabos', 'Nukrypimas', 'Būsena'],
    filtered.map((r) => [fmtDate(r.entry_date), r.entry_time, r.item ? `${r.item.section ? r.item.section + ' – ' : ''}${r.item.name}` : '', r.temperature, r.humidity, r.result, r.qty,
      ...(j.fields ?? []).map((f) => r.data?.[f.key] ?? ''), r.responsible, r.notes, r.is_deviation ? 'taip' : '', r.is_locked ? 'Įspajamota' : 'Įvesta']))

  const fact = 'rounded-lg border border-[var(--line-soft)] bg-[#FDFBF7] px-3.5 py-2.5'
  return (
    <div className="stagger grid gap-5">
      <section className="rounded-xl border border-[var(--line)] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4 pb-3">
          <div className="min-w-0">
            <p className="text-xs text-stone-500"><span className="font-mono font-medium text-[var(--crust)]">{j.code}</span> · {CECH[j.cech]} · procedūra {j.procedure} · {KIND[j.kind]}</p>
            <h2 className="font-display mt-0.5 text-[26px] leading-tight font-semibold tracking-[-0.01em]">{title}</h2>
            {sub && <p className="text-sm text-stone-500">{sub}</p>}
          </div>
          <button type="button" className={`${ghostBtnCls} no-print`} onClick={() => setSettings((s) => !s)}><Icon name="gear" className="h-4 w-4" />{settings ? 'Uždaryti nustatymus' : 'Nustatymai'}</button>
        </div>
        <div className={`grid gap-3 px-5 pb-4 sm:grid-cols-2 ${j.kind === 'temperature' ? 'xl:grid-cols-6' : 'xl:grid-cols-4'}`}>
          {j.kind === 'temperature' && (
            <div className={`${fact} sm:col-span-2`}>
              <p className="text-xs text-stone-500">Kritinės ribos</p>
              <p className="font-display text-[22px] leading-tight font-semibold tabular-nums">{limitText(j) || <span className="font-sans text-sm font-medium text-amber-800">Nenurodytos – įveskite „Nustatymuose“</span>}</p>
              <RangeBar min={j.temp_min} max={j.temp_max} value={last?.temperature ?? null} />
              {last && <p className="text-xs text-stone-500">Paskutinis matavimas: <b className="text-stone-800 tabular-nums">{fmtNum(last.temperature)} °C</b> · {fmtDate(last.entry_date)}{last.entry_time ? ` ${last.entry_time}` : ''}</p>}
            </div>
          )}
          <div className={fact}><p className="text-xs text-stone-500">Kaip dažnai</p><p className="text-[15px] font-medium">{j.frequency ?? '—'}</p></div>
          <div className={fact}><p className="text-xs text-stone-500">Vieta</p><p className="text-[15px] font-medium">{j.location ?? '—'}</p></div>
          <div className={fact}>
            <p className="text-xs text-stone-500">Šį mėnesį</p>
            <p className="text-[15px] font-medium tabular-nums">{j.period_entries} įraš.{j.period_deviations > 0 && <span className="ml-2 text-red-700">{j.period_deviations} nukr.</span>}</p>
          </div>
          <div className={fact}><p className="text-xs text-stone-500">Paskutinis įrašas</p><p className="text-[15px] font-medium tabular-nums">{j.last_entry_date ? fmtDate(j.last_entry_date) : <span className="text-stone-500">dar nepildyta</span>}</p></div>
        </div>
        <div className={`grid gap-4 border-t border-[var(--line-soft)] px-5 py-4 ${j.kind === 'temperature' ? 'lg:grid-cols-[1fr_320px]' : ''}`}>
          <div className="grid content-start gap-3">
            <div>
              <p className="mb-2 text-[10.5px] font-semibold tracking-[0.12em] text-[var(--crust)] uppercase">Kaip pildyti</p>
              <ol className="grid gap-2">
                {STEPS[j.kind].map((s, i) => (
                  <li key={i} className="flex gap-3 text-sm leading-relaxed text-stone-700">
                    <span className="font-display grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--espresso)] text-[13px] font-semibold text-[var(--honey)]">{i + 1}</span>{s}
                  </li>
                ))}
              </ol>
            </div>
            {j.notes && <p className="rounded-lg border-l-[3px] border-[var(--amber)] bg-[#FDF6EA] px-3 py-2 text-sm leading-relaxed text-stone-700"><b>Pastaba.</b> {j.notes}</p>}
          </div>
          {j.kind === 'temperature' && (
            <div>
              <p className="mb-2 text-[10.5px] font-semibold tracking-[0.12em] text-[var(--crust)] uppercase">Mėnesio užpildymas</p>
              <MonthStrip j={j} month={month} rows={rows} />
            </div>
          )}
        </div>
        {settings && <div className="px-5 pb-5"><JournalSettings j={j} onSaved={reload} /></div>}
      </section>

      <EntryForm j={j} workers={workers} onSaved={() => { load(); reload() }} />

      <Card title={<>Įrašai <span className="font-sans text-sm font-normal text-stone-500 tabular-nums">{from} – {to}</span></>} icon="list"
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
          <p className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Neužpildytos darbo dienos ({missing.length}): <span className="tabular-nums">{missing.map((d) => d.slice(5).replace('-', '.')).join(', ')}</span>
          </p>
        )}
        <Table
          rows={filtered}
          empty="Šiuo laikotarpiu įrašų nėra"
          rowClass={(r) => (r.is_deviation ? 'bg-red-50/70' : '')}
          cols={[
            { header: 'Data', render: (r) => <span className="whitespace-nowrap tabular-nums">{fmtDate(r.entry_date)}{r.entry_time && <span className="block text-xs text-stone-500">{r.entry_time}</span>}</span> },
            ...(j.items.length ? [{ header: 'Objektas', render: (r: JournalEntry) => <span className="text-xs">{r.item?.section && <span className="block text-stone-500">{r.item.section}</span>}{r.item?.name ?? '—'}</span> }] : []),
            ...(j.kind === 'temperature' ? [
              { header: 'Temperatūra', align: 'right' as const, render: (r: JournalEntry) => <span className={`inline-block rounded px-1.5 py-0.5 font-semibold ${r.is_deviation ? 'bg-red-100 text-red-800' : 'text-stone-900'}`}>{fmtNum(r.temperature)} °C</span> },
              ...((j.humidity_max != null || j.records_humidity) ? [{ header: 'Drėgmė', align: 'right' as const, render: (r: JournalEntry) => (r.humidity == null ? '—' : `${fmtNum(r.humidity)} %`) }] : []),
            ] : []),
            ...(j.kind === 'checklist' ? [{ header: 'Vertinimas', align: 'center' as const, render: (r: JournalEntry) => (r.result ? <Badge tone={resultTone(r.result)}>{r.result}</Badge> : '—') },
              ...(j.items.some((i) => i.qty != null) ? [{ header: 'Kiekis', align: 'right' as const, render: (r: JournalEntry) => <>{r.qty ?? '—'}{r.item?.qty != null && <span className="text-xs text-stone-500"> / {r.item.qty}</span>}</> }] : [])] : []),
            ...(j.fields ?? []).map((f) => ({ header: f.label, render: (r: JournalEntry) => r.data?.[f.key] || '—' })),
            { header: 'Atsakingas', render: (r) => r.responsible ?? '—' },
            { header: 'Pastabos', render: (r) => <span className="text-xs">{r.notes ?? ''}</span> },
            { header: 'Būsena', align: 'center', render: (r) => (r.is_locked ? <Badge tone="green">Įspajamota</Badge> : <Badge>Įvesta</Badge>) },
            { header: 'Veiksmai', align: 'center', render: (r) => (
              <span className="no-print flex justify-center gap-3 whitespace-nowrap text-sm">
                <button className={r.is_locked ? 'text-blue-700 hover:underline' : 'text-stone-700 hover:underline'} onClick={() => act(() => lockJournalEntry(r.id))}>{r.is_locked ? 'Atrakinti' : 'Įspajamoti'}</button>
                {!r.is_locked && <button className="text-red-700 hover:underline" onClick={() => window.confirm('Ištrinti įrašą?') && act(() => deleteJournalEntry(r.id))}>Trinti</button>}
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
  const defaults = () => Object.fromEntries((j.fields ?? []).filter((f) => f.default).map((f) => [f.key, f.default as string]))
  const [data, setData] = useState<Record<string, string>>(defaults)
  const [res, setRes] = useState<Record<number, string>>({})
  const [qty, setQty] = useState<Record<number, string>>({})
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const results = j.results ?? ['atitinka', 'neatitinka']
  const tNum = temp === '' ? null : Number(temp.replace(',', '.'))
  const out = tNum != null && ((j.temp_min != null && tNum < j.temp_min) || (j.temp_max != null && tNum > j.temp_max))
  const hasLimits = j.temp_min != null || j.temp_max != null

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr(null); setSaved(false)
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
      setTemp(''); setHum(''); setNotes(''); setData(defaults()); setRes({}); setQty({}); setSaved(true)
      onSaved()
    } catch (e2) { setErr(errText(e2)) } finally { setBusy(false) }
  }
  const allOk = () => setRes(Object.fromEntries(j.items.map((i) => [i.id, results[0]])))
  const sections = [...new Set(j.items.map((i) => i.section ?? ''))]
  const nowTime = () => setTime(new Date().toTimeString().slice(0, 5))

  return (
    <Card title="Naujas įrašas" icon="plus" noPrint>
      <form onSubmit={submit} className="grid gap-4">
        <div className="grid gap-4 md:grid-cols-[180px_180px_1fr]">
          <Field label="Data" required><input type="date" className={inputCls} value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} required /></Field>
          <Field label="Laikas">
            <span className="flex gap-1.5">
              <input type="time" className={inputCls} value={time} onChange={(e) => setTime(e.target.value)} />
              <button type="button" onClick={nowTime} className="shrink-0 rounded-md border border-[var(--line)] px-2 text-xs text-stone-600 hover:bg-[var(--paper)]">Dabar</button>
            </span>
          </Field>
          <Field label="Atsakingas (vardas, pavardė)" required>
            <input className={inputCls} list="dl-journal-resp" maxLength={100} value={resp} onChange={(e) => setResp(e.target.value)} required />
            <datalist id="dl-journal-resp">{workers.map((w) => <option key={w} value={w} />)}</datalist>
          </Field>
        </div>
        {j.kind === 'temperature' && (
          <div className="flex flex-wrap items-end gap-4">
            <label className="block w-[240px]">
              <span className="mb-1 block text-[13px] font-medium text-stone-600">Temperatūra, °C<span className="text-red-700"> *</span></span>
              <span className="relative block">
                <input type="text" inputMode="decimal" required value={temp} onChange={(e) => setTemp(e.target.value)} placeholder="0,0"
                  className={`${inputCls} !py-2.5 pr-12 font-display !text-[26px] font-semibold ${out ? '!border-red-400 !bg-red-50 text-red-800' : tNum != null && hasLimits ? '!border-green-400 !bg-green-50/60' : ''}`} />
                <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-stone-400">°C</span>
              </span>
            </label>
            {(j.humidity_max != null || j.records_humidity) && (
              <div className="w-[180px]"><Field label={j.humidity_max != null ? `Drėgmė, % (≤ ${j.humidity_max})` : 'Oro drėgmė, %'}><input type="text" inputMode="decimal" className={`${inputCls} !py-2.5 text-lg`} value={hum} onChange={(e) => setHum(e.target.value)} /></Field></div>
            )}
            <div className="min-w-[260px] flex-1 pb-1 text-sm" aria-live="polite">
              {tNum == null
                ? <span className="text-stone-500">{hasLimits ? <>Leidžiama: <b className="text-stone-800 tabular-nums">{limitText({ ...j, humidity_max: null })}</b></> : 'Kritinės ribos nenurodytos.'}</span>
                : out
                  ? <span className="inline-flex items-start gap-2 rounded-md bg-red-50 px-3 py-2 font-medium text-red-800 ring-1 ring-red-200"><Icon name="info" className="mt-0.5 h-4 w-4" />Už kritinių ribų ({limitText({ ...j, humidity_max: null })}). Įrašas bus pažymėtas nukrypimu – pastabose nurodykite koregavimo veiksmus.</span>
                  : hasLimits ? <span className="inline-flex items-center gap-2 rounded-md bg-green-50 px-3 py-2 font-medium text-green-800 ring-1 ring-green-200"><Icon name="check" className="h-4 w-4" />Ribose ({limitText({ ...j, humidity_max: null })})</span> : null}
            </div>
          </div>
        )}
        {(j.fields ?? []).length > 0 && (
          <div className="grid gap-4 md:grid-cols-4">
            {(j.fields ?? []).map((f) => (
              <Field key={f.key} label={f.label}>
                {f.type === 'select'
                  ? <select className={inputCls} value={data[f.key] ?? ''} onChange={(e) => setData({ ...data, [f.key]: e.target.value })}><option value="">—</option>{(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}</select>
                  : <>
                    <input className={inputCls} list={f.options?.length ? `dl-jf-${j.id}-${f.key}` : undefined} inputMode={f.type === 'number' ? 'decimal' : undefined} maxLength={255} value={data[f.key] ?? ''} onChange={(e) => setData({ ...data, [f.key]: e.target.value })} />
                    {f.options?.length ? <datalist id={`dl-jf-${j.id}-${f.key}`}>{f.options.map((o) => <option key={o} value={o} />)}</datalist> : null}
                  </>}
              </Field>
            ))}
          </div>
        )}
        {j.kind === 'checklist' && (
          j.items.length === 0
            ? <p className="text-sm text-amber-800">Šiam žurnalui dar nėra objektų – pridėkite juos „Nustatymuose“.</p>
            : (
              <div className="overflow-x-auto rounded-lg border border-[var(--line)]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line-soft)] bg-[var(--paper)] px-3 py-2 text-sm">
                  <span className="text-stone-600">Pažymėkite tik patikrintus objektus · <b className="text-stone-900 tabular-nums">{Object.values(res).filter(Boolean).length}</b> iš {j.items.length}</span>
                  <button type="button" className="rounded-md bg-[var(--ok)] px-3 py-1 text-[13px] font-medium text-white hover:bg-green-800" onClick={allOk}>Visiems „{results[0]}“</button>
                </div>
                <table className="w-full text-sm">
                  <tbody>
                    {sections.map((s) => (
                      <Fragment key={`s-${s}`}>{s && <tr className="bg-[#FDFBF7]"><td colSpan={4} className="px-3 pt-3 pb-1 text-[10.5px] font-semibold tracking-[0.12em] text-[var(--crust)] uppercase">{s}</td></tr>}
                        {j.items.filter((i) => (i.section ?? '') === s).map((i) => (
                          <tr key={i.id} className={`border-t border-[var(--line-soft)] hover:bg-[#FDFBF7] [&>td]:px-3 [&>td]:py-2 ${res[i.id] && resultTone(res[i.id]) === 'red' ? 'bg-red-50' : ''}`}>
                            <td className="leading-snug">{i.name}{i.frequency && <span className="ml-2 whitespace-nowrap rounded bg-[var(--paper-2)] px-1.5 py-0.5 text-xs text-stone-600">{i.frequency}</span>}</td>
                            {i.qty != null && <td className="w-28 text-right text-xs text-stone-500">turi būti {i.qty}</td>}
                            {i.qty != null && <td className="w-24"><input type="number" min="0" className={`${inputCls} text-right`} placeholder="yra" value={qty[i.id] ?? ''} onChange={(e) => setQty({ ...qty, [i.id]: e.target.value })} /></td>}
                            <td className="w-[340px]" colSpan={i.qty != null ? 1 : 3}>
                              <span className="inline-flex rounded-md border border-[var(--line)] bg-white p-0.5">
                                {results.map((r) => (
                                  <button key={r} type="button" onClick={() => setRes({ ...res, [i.id]: res[i.id] === r ? '' : r })} aria-pressed={res[i.id] === r}
                                    className={`min-w-24 rounded px-3 py-1 text-[13px] transition-colors ${res[i.id] === r ? (resultTone(r) === 'red' ? 'bg-red-700 font-medium text-white' : resultTone(r) === 'amber' ? 'bg-amber-500 font-medium text-white' : 'bg-[var(--ok)] font-medium text-white') : 'text-stone-600 hover:bg-[var(--paper)]'}`}>{r}</button>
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
        <Field label="Pastabos / koregavimo veiksmai"><input className={inputCls} maxLength={255} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={j.kind === 'temperature' ? 'pvz. pakoreguotas termostatas, po 30 min. 4,2 °C' : ''} /></Field>
        <div className="flex items-center justify-end gap-3">
          {saved && !busy && <span role="status" className="text-sm text-green-800">Įrašas išsaugotas.</span>}
          <button className={btnCls} disabled={busy}>{busy ? 'Saugoma…' : 'Išsaugoti įrašą'}</button>
        </div>
        <Err msg={err} />
      </form>
    </Card>
  )
}

// ================= Nustatymai =================

function JournalSettings({ j, onSaved }: { j: Journal; onSaved: () => void }) {
  const [f, setF] = useState({ name: j.name, frequency: j.frequency ?? '', location: j.location ?? '', temp_min: j.temp_min?.toString() ?? '', temp_max: j.temp_max?.toString() ?? '', humidity_max: j.humidity_max?.toString() ?? '', records_humidity: !!j.records_humidity, notes: j.notes ?? '' })
  const [it, setIt] = useState({ section: '', name: '', frequency: '', qty: '' })
  const [err, setErr] = useState<string | null>(null)
  const num = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')))
  const save = async (e: FormEvent) => {
    e.preventDefault(); setErr(null)
    try {
      await updateJournal(j.id, { name: f.name.trim(), frequency: f.frequency.trim() || null, location: f.location.trim() || null, temp_min: num(f.temp_min), temp_max: num(f.temp_max), humidity_max: num(f.humidity_max), records_humidity: f.records_humidity, notes: f.notes.trim() || null })
      onSaved()
    } catch (e2) { setErr(errText(e2)) }
  }
  const addItem = async (e: FormEvent) => {
    e.preventDefault(); setErr(null)
    try { await addJournalItem(j.id, { section: it.section.trim() || null, name: it.name.trim(), frequency: it.frequency.trim() || null, qty: it.qty === '' ? null : +it.qty }); setIt({ ...it, name: '', qty: '' }); onSaved() } catch (e2) { setErr(errText(e2)) }
  }
  const act = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); onSaved() } catch (e) { setErr(errText(e)) } }

  return (
    <div className="no-print grid gap-4 rounded-lg border border-[var(--line)] bg-[#FDFBF7] p-4">
      <form onSubmit={save} className="grid gap-3 md:grid-cols-3">
        <Field label="Pavadinimas"><input className={inputCls} maxLength={200} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
        <Field label="Dažnumas"><input className={inputCls} maxLength={120} value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value })} /></Field>
        <Field label="Vieta"><input className={inputCls} maxLength={200} value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} /></Field>
        {j.kind === 'temperature' && <>
          <Field label="Kritinė riba nuo, °C"><input className={inputCls} inputMode="decimal" value={f.temp_min} onChange={(e) => setF({ ...f, temp_min: e.target.value })} /></Field>
          <Field label="Kritinė riba iki, °C"><input className={inputCls} inputMode="decimal" value={f.temp_max} onChange={(e) => setF({ ...f, temp_max: e.target.value })} /></Field>
          <Field label="Didžiausia drėgmė, %"><input className={inputCls} inputMode="decimal" value={f.humidity_max} onChange={(e) => setF({ ...f, humidity_max: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm text-stone-700 md:col-span-3"><input type="checkbox" checked={f.records_humidity} onChange={(e) => setF({ ...f, records_humidity: e.target.checked })} /> Registruoti oro drėgmę (ir be ribos)</label>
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
  const gaps = journals.filter((j) => j.kind === 'temperature' && j.is_active).map((j) => {
    const have = new Set(all.filter((r) => r.journal_id === j.id).map((r) => r.entry_date.slice(0, 10)))
    return { id: j.id, j, missing: missingDays(j, have, from, to) }
  }).filter((g) => g.missing.length)
  const notStarted = journals.filter((j) => j.kind === 'temperature' && j.is_active && !j.first_entry_date)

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
        {notStarted.length > 0 && (
          <p className="mt-3 text-sm text-stone-700">Dar nepradėti vesti ({notStarted.length}): {notStarted.map((j) => (
            <button key={j.id} type="button" className="mr-2 text-amber-800 hover:underline" onClick={() => onOpen(j.id)}>{j.code}</button>
          ))}</p>
        )}
        <p className="mt-2 text-xs text-stone-500">Tikrinamos darbo dienos (pirmadienis–penktadienis) nuo pirmo elektroninio įrašo iki šiandien. Senų popierinių žurnalų įrašai į sistemą nekeliami – vedama nuo dabar.</p>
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
