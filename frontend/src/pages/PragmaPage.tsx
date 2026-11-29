import { useState } from 'react'
import BankStatementPage from './BankStatementPage'
import PragmaPurchasesView from './PragmaPurchasesView'

/** Ryšys su buhalterine programa „Pragma 3.2“: banko išrašas ir pirkimų eksportas. */
const VIEWS = [
  { id: 'bank', label: 'Banko išrašas' },
  { id: 'purchases', label: 'Pirkimų eksportas' },
] as const
type View = (typeof VIEWS)[number]['id']

export default function PragmaPage() {
  const [view, setView] = useState<View>('bank')
  return (
    <div className="grid gap-4">
      <div className="no-print flex gap-1 justify-self-start rounded-lg bg-white p-1 ring-1 ring-stone-200">
        {VIEWS.map((v) => (
          <button key={v.id} type="button" onClick={() => setView(v.id)}
            className={`rounded-md px-3 py-1.5 text-sm ${view === v.id ? 'bg-amber-100 font-semibold text-stone-900' : 'text-stone-600 hover:bg-stone-50'}`}>
            {v.label}
          </button>
        ))}
      </div>
      {view === 'bank' ? <BankStatementPage /> : <PragmaPurchasesView />}
    </div>
  )
}
