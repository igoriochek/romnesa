import { useEffect, useRef, useState } from 'react'
import { Icon, type IconName } from './ui'

/**
 * Pagrindinis meniu: grupės viršutinėje juostoje, išskleidžiami skydeliai su skiltimis.
 * Atsidaro užvedus pelę arba paspaudus (lietimui); uždaromas Esc, paspaudus šalia arba pasirinkus modulį.
 */

export interface NavItem<T extends string> { id: T; label: string; desc: string; icon: IconName }
export interface NavGroup<T extends string> {
  id: string
  label: string
  /** Tiesioginė nuoroda be skydelio. */
  direct?: T
  tagline?: string
  sections?: { title: string; items: T[] }[]
}

export function MegaNav<T extends string>({ groups, items, active, onGo }: {
  groups: NavGroup<T>[]; items: Record<T, NavItem<T>>; active: T; onGo: (id: T) => void
}) {
  const [open, setOpen] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const closeTimer = useRef<number | null>(null)
  const cancelClose = () => { if (closeTimer.current) { window.clearTimeout(closeTimer.current); closeTimer.current = null } }
  const scheduleClose = () => { cancelClose(); closeTimer.current = window.setTimeout(() => setOpen(null), 160) }

  useEffect(() => {
    if (!open) return
    const outside = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(null) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null) }
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', esc) }
  }, [open])
  useEffect(() => () => cancelClose(), [])

  const groupHas = (g: NavGroup<T>) => g.direct === active || !!g.sections?.some((s) => s.items.includes(active))
  const go = (id: T) => { setOpen(null); onGo(id) }

  return (
    <div ref={root} className="flex flex-wrap items-stretch gap-0.5" onMouseLeave={scheduleClose} onMouseEnter={cancelClose}>
      {groups.map((g, gi) => {
        const isActive = groupHas(g)
        const isOpen = open === g.id
        const trigger = `group/trigger relative flex items-center gap-1.5 whitespace-nowrap px-3 pt-2.5 pb-3 text-[14px] transition-colors ${
          isActive ? 'font-semibold text-white' : 'text-[#F6F2EA]/70 hover:text-white'} ${isOpen ? 'text-white' : ''}`
        const marker = isActive && <span aria-hidden className="absolute inset-x-3 bottom-0 h-[3px] rounded-t-full bg-[var(--honey)]" />
        if (g.direct) {
          const id = g.direct
          return (
            <button key={g.id} type="button" className={trigger} aria-current={isActive ? 'page' : undefined}
              onMouseEnter={() => setOpen(null)} onClick={() => go(id)}>
              {g.label}{marker}
            </button>
          )
        }
        const cols = g.sections?.length ?? 1
        const alignRight = gi >= groups.length - 2
        return (
          <div key={g.id} className="relative" onMouseEnter={() => { cancelClose(); setOpen(g.id) }}>
            <button type="button" className={trigger} aria-haspopup="true" aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? null : g.id)}
              onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(g.id); setTimeout(() => root.current?.querySelector<HTMLButtonElement>(`[data-menu="${g.id}"] button`)?.focus(), 0) } }}>
              {g.label}
              <Icon name="chevron" className={`h-3.5 w-3.5 opacity-60 transition-transform duration-200 ${isOpen ? 'rotate-180 opacity-100' : ''}`} />
              {marker}
            </button>
            {isOpen && (
              <div data-menu={g.id} role="menu"
                className={`menu-panel absolute top-full z-50 mt-1.5 overflow-hidden rounded-xl border border-[var(--line)] bg-[#FFFDF9] text-[var(--ink)] shadow-[0_18px_40px_-12px_rgba(36,21,13,0.35),0_2px_6px_rgba(36,21,13,0.08)] ${alignRight ? 'right-0 origin-top-right' : 'left-0'}`}
                style={{ width: cols > 1 ? 300 * cols + 40 : 340 }}>
                <div className="flex items-baseline justify-between gap-4 border-b border-[var(--line-soft)] bg-[var(--paper)] px-5 py-3">
                  <span className="font-display text-[19px] font-semibold">{g.label}</span>
                  {g.tagline && <span className="text-xs text-stone-500">{g.tagline}</span>}
                </div>
                <div className="grid gap-x-3 p-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                  {g.sections?.map((s) => (
                    <div key={s.title} className="grid content-start gap-0.5">
                      <p className="px-2.5 pt-1.5 pb-1 text-[10.5px] font-semibold tracking-[0.12em] text-[var(--crust)] uppercase">{s.title}</p>
                      {s.items.map((id) => {
                        const it = items[id]
                        const on = id === active
                        return (
                          <button key={id} type="button" role="menuitem" onClick={() => go(id)}
                            className={`group/item relative flex items-start gap-3 rounded-lg px-2.5 py-2 text-left transition-colors focus:outline-none focus-visible:bg-[var(--paper)] ${on ? 'bg-[var(--paper)]' : 'hover:bg-[var(--paper)]'}`}>
                            {on && <span aria-hidden className="absolute top-2.5 bottom-2.5 left-0 w-[3px] rounded-r bg-[var(--amber)]" />}
                            <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-md border transition-colors ${on ? 'border-[var(--amber)]/40 bg-[#FCEBD0] text-[var(--crust)]' : 'border-[var(--line)] bg-white text-stone-500 group-hover/item:border-[var(--amber)]/40 group-hover/item:text-[var(--crust)]'}`}>
                              <Icon name={it.icon} className="h-4 w-4" />
                            </span>
                            <span className="min-w-0">
                              <span className={`block text-[14px] leading-tight ${on ? 'font-semibold' : 'font-medium'}`}>{it.label}</span>
                              <span className="mt-0.5 block text-[12.5px] leading-snug text-stone-500">{it.desc}</span>
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
