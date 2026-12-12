import { useEffect, useState } from 'react'
import { api, AUTH_EXPIRED_EVENT, PASSWORD_CHANGE_EVENT, getHealth, getMe, getToken, logout, type HealthResponse, type User } from './api'
import { PRINT_AREA_ID, exportPdf, printPage } from './print'
import LoginPage from './pages/LoginPage'
import Dashboard from './pages/Dashboard'
import BatchesPage from './pages/BatchesPage'
import ProductionsPage from './pages/ProductionsPage'
import PackagingPage from './pages/PackagingPage'
import MovementsPage from './pages/MovementsPage'
import OutflowsPage from './pages/OutflowsPage'
import TraceabilityPage from './pages/TraceabilityPage'
import ClassifiersPage from './pages/ClassifiersPage'
import HistoryPage from './pages/HistoryPage'
import WarehouseStockCard from './pages/StockPage'
import ReportsPage, { type ReportId, type ReportRequest } from './pages/ReportsPage'
import WriteoffActsPage from './pages/WriteoffActsPage'
import PayrollPage from './pages/PayrollPage'
import TripSheetsPage from './pages/TripSheetsPage'
import PragmaPage from './pages/PragmaPage'
import JournalsPage from './pages/JournalsPage'
import EggsPage from './pages/EggsPage'
import SalesPage from './pages/SalesPage'
import PurchaseInvoicesPage from './pages/PurchaseInvoicesPage'
import ChangePasswordForm from './pages/ChangePasswordForm'
import { Dropdown, type IconName } from './ui'
import { MegaNav, type NavGroup, type NavItem } from './nav'

const TABS = [
  { id: 'dash', label: 'Suvestinė' },
  { id: 'batches', label: 'Partijos' },
  { id: 'eggs', label: 'Kiaušiniai' },
  { id: 'production', label: 'Gamyba' },
  { id: 'packaging', label: 'Pakavimas' },
  { id: 'movements', label: 'Judėjimai' },
  { id: 'outflows', label: 'Perdavimai' },
  { id: 'sales', label: 'Pardavimai' },
  { id: 'acts', label: 'Nurašymo aktai' },
  { id: 'trace', label: 'Atsekamumas' },
  { id: 'stock', label: 'Likučiai' },
  { id: 'reports', label: 'Ataskaitos' },
  { id: 'payroll', label: 'Darbo užmokestis' },
  { id: 'trips', label: 'Kelionės lapai' },
  { id: 'invoices', label: 'Pirkimai' },
  { id: 'bank', label: 'Pragma' },
  { id: 'journals', label: 'Žurnalai' },
  { id: 'history', label: 'Istorija' },
  { id: 'classifiers', label: 'Klasifikatoriai' },
] as const

type TabId = (typeof TABS)[number]['id']

/** Kiekvieno modulio aprašas meniu ir puslapio antraštėje. */
const ITEMS: Record<TabId, NavItem<TabId>> = {
  dash: { id: 'dash', label: 'Suvestinė', icon: 'chart', desc: 'Šiandienos gamyba, likučiai ir įspėjimai' },
  batches: { id: 'batches', label: 'Partijos', icon: 'layers', desc: 'Žaliavų gavimas, likučiai ir galiojimas' },
  eggs: { id: 'eggs', label: 'Kiaušiniai', icon: 'leaf', desc: 'Kiaušinių mušimas ir masės partijos' },
  production: { id: 'production', label: 'Gamyba', icon: 'factory', desc: 'Kepimai pagal receptūras ir savikaina' },
  packaging: { id: 'packaging', label: 'Pakavimas', icon: 'box', desc: 'Fasavimas, pakuotės ir transportinės dėžės' },
  movements: { id: 'movements', label: 'Judėjimai', icon: 'truck', desc: 'Išsiuntimai, grąžinimai ir BLS sandėlis' },
  outflows: { id: 'outflows', label: 'Perdavimai', icon: 'swap', desc: 'Žaliavų išdavimas ne gamybai' },
  acts: { id: 'acts', label: 'Nurašymo aktai', icon: 'pencil', desc: 'Nurašymų aktų sudarymas ir spausdinimas' },
  stock: { id: 'stock', label: 'Likučiai', icon: 'list', desc: 'Sandėlių likučiai pasirinktai dienai' },
  trace: { id: 'trace', label: 'Atsekamumas', icon: 'search', desc: 'Nuo žaliavos partijos iki pirkėjo' },
  invoices: { id: 'invoices', label: 'Pirkimai', icon: 'doc', desc: 'Tiekėjų sąskaitos, skenavimas ir pajamavimas' },
  sales: { id: 'sales', label: 'Pardavimai', icon: 'tag', desc: 'Darbuotojų pirkimai ir restorano pardavimai' },
  payroll: { id: 'payroll', label: 'Darbo užmokestis', icon: 'user', desc: 'Darbo lapai, įkainiai ir suvestinė' },
  trips: { id: 'trips', label: 'Kelionės lapai', icon: 'route', desc: 'Automobiliai, maršrutai ir kuro balansas' },
  reports: { id: 'reports', label: 'Ataskaitos', icon: 'chart', desc: 'Sunaudojimas, savikaina, likučiai' },
  bank: { id: 'bank', label: 'Pragma', icon: 'copy', desc: 'Banko išrašai ir pirkimų eksportas' },
  journals: { id: 'journals', label: 'Žurnalai', icon: 'check', desc: 'Maisto saugos (RVASVT) temperatūros ir patikrinimai' },
  classifiers: { id: 'classifiers', label: 'Klasifikatoriai', icon: 'gear', desc: 'Receptūros, žaliavos, sandėliai, pirkėjai' },
  history: { id: 'history', label: 'Istorija', icon: 'history', desc: 'Kas, ką ir kada pakeitė' },
}

/** Meniu: grupės su skiltimis (išskleidžiami skydeliai). */
const NAV: NavGroup<TabId>[] = [
  { id: 'home', label: 'Suvestinė', direct: 'dash' },
  { id: 'prod', label: 'Gamyba', tagline: 'Nuo žaliavos iki supakuoto gaminio', sections: [
    { title: 'Žaliavos', items: ['batches', 'eggs'] },
    { title: 'Gamyba', items: ['production', 'packaging'] },
  ] },
  { id: 'wh', label: 'Sandėlis', tagline: 'Judėjimai, likučiai ir kontrolė', sections: [
    { title: 'Judėjimas', items: ['movements', 'outflows', 'acts'] },
    { title: 'Kontrolė', items: ['stock', 'trace'] },
  ] },
  { id: 'trade', label: 'Prekyba', tagline: 'Pirkimai ir pardavimai', sections: [
    { title: 'Pirkimai ir pardavimai', items: ['invoices', 'sales'] },
  ] },
  { id: 'acc', label: 'Apskaita', tagline: 'Darbuotojai, transportas, eksportas', sections: [
    { title: 'Darbuotojai ir transportas', items: ['payroll', 'trips'] },
    { title: 'Ataskaitos ir eksportas', items: ['reports', 'bank'] },
  ] },
  { id: 'haccp', label: 'Žurnalai', direct: 'journals' },
  { id: 'sys', label: 'Sistema', tagline: 'Žinynai ir pakeitimų istorija', sections: [
    { title: 'Žinynai ir istorija', items: ['classifiers', 'history'] },
  ] },
]
const groupOf = (t: TabId) => NAV.find((g) => g.direct === t || g.sections?.some((s) => s.items.includes(t))) ?? NAV[0]

// Viršutinės juostos meniu ataskaitos - Ataskaitų skirtukas jas suformuoja ir iškart spausdina / eksportuoja
const MENU_REPORTS: { type: ReportId; label: string; icon: IconName }[] = [
  { type: 'batches', label: 'Partijų sąrašas / gavimo žurnalas', icon: 'doc' },
  { type: 'usage', label: 'Sunaudojimas', icon: 'doc' },
  { type: 'cost', label: 'Gaminių savikaina', icon: 'chart' },
  { type: 'balances', label: 'Likučiai', icon: 'doc' },
  { type: 'trace', label: 'Atsekamumas', icon: 'route' },
]

function App() {
  // undefined = tikrinama, null = neprisijungta
  const [user, setUser] = useState<User | null | undefined>(getToken() ? undefined : null)

  useEffect(() => {
    if (getToken()) getMe().then((res) => setUser(res.data), () => setUser(null))
    const expired = () => setUser(null)
    // serveris atsisakė vykdyti, kol nepakeistas numatytasis slaptažodis
    const mustChange = () => setUser((u) => (u ? { ...u, must_change_password: true } : u))
    window.addEventListener(AUTH_EXPIRED_EVENT, expired)
    window.addEventListener(PASSWORD_CHANGE_EVENT, mustChange)
    return () => {
      window.removeEventListener(AUTH_EXPIRED_EVENT, expired)
      window.removeEventListener(PASSWORD_CHANGE_EVENT, mustChange)
    }
  }, [])

  if (user === undefined) return <div className="min-h-screen bg-[#F8F7F4]" />
  if (user === null) return <LoginPage onLogin={setUser} />

  const doLogout = () => logout().finally(() => setUser(null))

  if (user.must_change_password) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#F8F7F4] px-4">
        <ChangePasswordForm forced onDone={setUser} />
        <button className="text-sm text-stone-500 hover:text-stone-800" onClick={doLogout}>Atsijungti</button>
      </div>
    )
  }

  return <Shell user={user} onUser={setUser} onLogout={doLogout} />
}

function Shell({ user, onUser, onLogout }: { user: User; onUser: (u: User) => void; onLogout: () => void }) {
  const [tab, setTab] = useState<TabId>('dash')
  const [pwOpen, setPwOpen] = useState(false)
  const [pdfBusy, setPdfBusy] = useState(false)
  const [reportReq, setReportReq] = useState<ReportRequest | null>(null)
  const tabLabel = TABS.find((t) => t.id === tab)?.label ?? ''
  const group = groupOf(tab)
  const go = (t: TabId) => { setTab(t); setReportReq(null); window.scrollTo({ top: 0 }) }

  const doPdf = async (label = tabLabel) => {
    setPdfBusy(true)
    try { await exportPdf(`Romnesa_${label.replace(/\s+/g, '_')}_${new Date().toLocaleDateString('sv-SE')}`) }
    catch { window.alert('Nepavyko sukurti PDF. Bandykite „Spausdinti“ → „Išsaugoti kaip PDF“.') }
    finally { setPdfBusy(false) }
  }

  const openReport = (type: ReportId, action: 'print' | 'pdf') => {
    setTab('reports')
    setReportReq((r) => ({ type, action, n: (r?.n ?? 0) + 1 }))
  }

  const menu = (action: 'print' | 'pdf') => [
    { label: 'Šis puslapis', icon: (action === 'print' ? 'printer' : 'pdf') as IconName, onClick: () => (action === 'print' ? printPage() : doPdf()) },
    'sep' as const,
    ...MENU_REPORTS.map((r) => ({ label: `${r.label}${action === 'pdf' ? ' (PDF)' : ''}`, icon: r.icon, onClick: () => openReport(r.type, action) })),
  ]

  const [health, setHealth] = useState<HealthResponse | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    getHealth()
      .then((res) => setHealth(res.data))
      .catch(() => setError(`Nepavyko prisijungti prie API (${api.defaults.baseURL})`))
  }, [])

  const connected = health !== null && error === null

  return (
    <div className="min-h-screen text-[var(--ink)]">
      <header className="app-header no-print sticky top-0 z-40 text-[#F6F2EA]">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-5 gap-y-1 px-6">
          <button type="button" onClick={() => go('dash')} className="flex items-center gap-3 py-2.5 text-left" title="Į suvestinę">
            <span aria-hidden className="grid h-9 w-9 place-items-center rounded-full border border-[var(--honey)]/50 bg-[var(--espresso-2)] font-display text-[19px] font-semibold text-[var(--honey)]">R</span>
            <span className="leading-tight">
              <span className="block font-display text-[17px] font-semibold tracking-[-0.01em]">Romnesa</span>
              <span className="flex items-center gap-1.5 text-[11px] tracking-[0.14em] text-[#F6F2EA]/55 uppercase">
                Šakočių apskaita
                <span title={connected ? 'Serveris pasiekiamas' : error ?? 'Jungiamasi…'}
                  className={`inline-block h-1.5 w-1.5 rounded-full ${connected ? 'bg-green-400' : error ? 'bg-red-400' : 'bg-amber-300'}`} />
              </span>
            </span>
          </button>
          <span aria-hidden className="mx-1 hidden h-7 w-px bg-white/10 lg:block" />
          <nav aria-label="Pagrindinis meniu" className="order-3 w-full lg:order-none lg:w-auto">
            <MegaNav groups={NAV} items={ITEMS} active={tab} onGo={go} />
          </nav>
          <span className="flex-1" />
          <div className="flex flex-wrap items-center gap-1.5 py-2">
            {error && <span className="mr-2 text-xs text-red-200">{error}</span>}
            <Dropdown dark label="Spausdinti" icon="printer" items={menu('print')} />
            <Dropdown dark label={pdfBusy ? 'Ruošiama…' : 'PDF'} icon="pdf" items={menu('pdf')} disabled={pdfBusy} />
            <Dropdown dark label={user.name} icon="user" items={[
              { label: `${user.name} (${user.username})`, icon: 'user', onClick: () => setPwOpen(true) },
              'sep',
              { label: 'Keisti slaptažodį', icon: 'key', onClick: () => setPwOpen(true) },
              { label: 'Atsijungti', icon: 'logout', onClick: onLogout },
            ]} />
          </div>
        </div>
        <div aria-hidden className="sakotis-edge" />
      </header>

      <main id={PRINT_AREA_ID} key={tab} className="page-enter mx-auto max-w-[1600px] px-6 pt-7 pb-10">
        <div className="no-print mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
          <div>
            <p className="text-[11px] font-semibold tracking-[0.16em] text-[var(--crust)] uppercase">{tab === 'journals' ? 'Maisto sauga' : group.direct ? 'Apžvalga' : group.label}</p>
            <h1 className="font-display text-[32px] leading-[1.1] font-semibold tracking-[-0.015em]">{ITEMS[tab].label}</h1>
          </div>
          <p className="max-w-xl pb-1 text-sm text-stone-600">{ITEMS[tab].desc}</p>
        </div>
        {tab !== 'acts' && tab !== 'reports' && (
          <div className="print-only mb-4 border-b border-stone-300 pb-2">
            <p className="text-xs text-stone-600">UAB „Romnesa“ · Šakočių apskaita</p>
            <h2 className="text-lg font-bold">{tabLabel}</h2>
            <p className="text-xs text-stone-600">Spausdinta {new Date().toLocaleString('lt-LT')} · {user.name}</p>
          </div>
        )}
        {tab === 'dash' && <Dashboard />}
        {tab === 'batches' && <BatchesPage />}
        {tab === 'production' && <ProductionsPage />}
        {tab === 'packaging' && <PackagingPage />}
        {tab === 'movements' && <MovementsPage />}
        {tab === 'outflows' && <OutflowsPage />}
        {tab === 'acts' && <WriteoffActsPage />}
        {tab === 'trace' && <TraceabilityPage />}
        {tab === 'stock' && <WarehouseStockCard />}
        {tab === 'reports' && (
          <ReportsPage
            request={reportReq}
            // palaukiam, kol React nupieš ataskaitą, tada spausdinam / darom PDF
            onReady={(action, label) => setTimeout(() => (action === 'print' ? printPage() : doPdf(label)), 200)}
          />
        )}
        {tab === 'payroll' && <PayrollPage />}
        {tab === 'trips' && <TripSheetsPage />}
        {tab === 'eggs' && <EggsPage />}
        {tab === 'sales' && <SalesPage />}
        {tab === 'invoices' && <PurchaseInvoicesPage />}
        {tab === 'bank' && <PragmaPage />}
        {tab === 'journals' && <JournalsPage />}
        {tab === 'history' && <HistoryPage />}
        {tab === 'classifiers' && <ClassifiersPage />}
      </main>

      {pwOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4" onClick={() => setPwOpen(false)}>
          <div onClick={(e) => e.stopPropagation()}>
            <ChangePasswordForm onDone={(u) => { onUser(u); setPwOpen(false); window.alert('Slaptažodis pakeistas.') }} onCancel={() => setPwOpen(false)} />
          </div>
        </div>
      )}
    </div>
  )
}

export default App
