/**
 * Sąskaitų atpažinimas naršyklėje (duomenys niekur nesiunčiami):
 *  - PDF su tekstu – tekstas paimamas tiesiai (pdf.js), skenuotas PDF / nuotrauka – OCR (Tesseract, lietuvių k.);
 *  - iš teksto išrenkami rekvizitai (tiekėjo kodas, PVM kodas, Nr., datos, sumos) ir eilutės
 *    (kiekis × kaina = suma), kurias vartotojas patikrina prieš išsaugant.
 * Bibliotekos kraunamos tik prireikus (atskiri failai), kad nesunkintų programos.
 */
import type { InvoiceLineKind, PackagingMaterial, RawMaterial } from './api'

export const ROMNESA_CODE = '155612122'
const ROMNESA_VAT = 'LT556121219'

export type Progress = (stage: string, pct?: number) => void

// ---------- tekstas iš failo ----------

async function pdfText(file: Blob, onProgress?: Progress): Promise<{ text: string; scanned: boolean; pageImage?: Blob }> {
  const pdfjs = await import('pdfjs-dist')
  const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise
  const pages: string[] = []
  for (let p = 1; p <= Math.min(doc.numPages, 5); p++) {
    onProgress?.(`Skaitomas PDF (${p}/${doc.numPages})`)
    const page = await doc.getPage(p)
    const tc = await page.getTextContent()
    // grupuojama pagal eilutę (y), rikiuojama pagal x
    const rows = new Map<number, { x: number; s: string }[]>()
    for (const it of tc.items as { str: string; transform: number[] }[]) {
      if (!it.str?.trim()) continue
      const y = Math.round(it.transform[5] / 3)
      if (!rows.has(y)) rows.set(y, [])
      rows.get(y)!.push({ x: it.transform[4], s: it.str })
    }
    pages.push([...rows.entries()].sort((a, b) => b[0] - a[0]).map(([, r]) => r.sort((a, b) => a.x - b.x).map((c) => c.s).join(' ')).join('\n'))
  }
  const text = pages.join('\n')
  if (text.replace(/\s/g, '').length > 80) return { text, scanned: false }
  // skenuotas PDF – pirmas puslapis paverčiamas paveikslėliu OCR'ui
  const page = await doc.getPage(1)
  const vp = page.getViewport({ scale: 2.5 })
  const canvas = document.createElement('canvas')
  canvas.width = vp.width; canvas.height = vp.height
  await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise
  const pageImage = await new Promise<Blob>((res) => canvas.toBlob((b) => res(b!), 'image/png'))
  return { text: '', scanned: true, pageImage }
}

async function ocrImage(img: Blob, onProgress?: Progress): Promise<string> {
  const { createWorker } = await import('tesseract.js')
  onProgress?.('Kraunamas atpažinimas (pirmą kartą ~10 MB)…')
  // visi OCR failai – iš pačios programos (/app/ocr), jokių išorinių CDN (griežta CSP)
  const base = `${import.meta.env.BASE_URL}ocr`
  const worker = await createWorker('lit', 1, {
    workerPath: `${base}/worker.min.js`, corePath: `${base}/core`, langPath: `${base}/lang`, workerBlobURL: false,
    logger: (m: { status: string; progress: number }) => {
      if (m.status === 'recognizing text') onProgress?.('Atpažįstamas tekstas', Math.round(m.progress * 100))
    },
  })
  try {
    const { data } = await worker.recognize(img)
    return data.text
  } finally {
    await worker.terminate()
  }
}

/** Tekstas iš sąskaitos failo (PDF arba nuotraukos). */
export async function invoiceText(file: Blob, onProgress?: Progress): Promise<string> {
  if (file.type === 'application/pdf') {
    const r = await pdfText(file, onProgress)
    return r.scanned && r.pageImage ? ocrImage(r.pageImage, onProgress) : r.text
  }
  return ocrImage(file, onProgress)
}

/** Nuotrauka sumažinama įkėlimui (≤ 2400 px, JPEG) – skaitomumas išlieka, failas ~0,5 MB. */
export async function compressImage(file: File): Promise<{ blob: Blob; name: string }> {
  if (!file.type.startsWith('image/') || file.size < 900_000) return { blob: file, name: file.name }
  const bmp = await createImageBitmap(file)
  const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.85))
  return { blob, name: file.name.replace(/\.\w+$/, '') + '.jpg' }
}

// ---------- teksto analizė ----------

const NUM_RE = /-?\d{1,3}(?:\.\d{3})+,\d+|-?\d{1,3}(?:[  ]\d{3})+(?:[.,]\d+)?|-?\d+(?:[.,]\d+)?/g
export function parseNum(s: string): number {
  let t = s.replace(/[  ]/g, '')
  if (t.includes('.') && t.includes(',')) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '')
  else t = t.replace(',', '.')
  return Number(t)
}
const numbersIn = (line: string) => [...line.matchAll(NUM_RE)].map((m) => ({ v: parseNum(m[0]), at: m.index ?? 0, raw: m[0] })).filter((n) => Number.isFinite(n.v))

function isoDate(y: string, m: string, d: string): string | null {
  const yy = +y, mm = +m, dd = +d
  if (yy < 2000 || yy > 2100 || mm < 1 || mm > 12 || dd < 1 || dd > 31) return null
  return `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`
}
const LT_MONTHS = ['saus', 'vasar', 'kov', 'bal', 'geg', 'birž', 'liep', 'rugpj', 'rugs', 'spal', 'lapkr', 'gruod']
function datesIn(line: string): string[] {
  const out: string[] = []
  for (const m of line.matchAll(/(20\d{2})\s?[.\-/]\s?(\d{1,2})\s?[.\-/]\s?(\d{1,2})/g)) { const d = isoDate(m[1], m[2], m[3]); if (d) out.push(d) }
  for (const m of line.matchAll(/\b(\d{1,2})[.\-/](\d{1,2})[.\-/](20\d{2})\b/g)) { const d = isoDate(m[3], m[2], m[1]); if (d) out.push(d) }
  for (const m of line.matchAll(/(20\d{2})\s*m?\.?\s*([a-ząčęėįšųūž]+)\s*(?:mėn\.?)?\s*(\d{1,2})\s*d?/gi)) {
    const mi = LT_MONTHS.findIndex((p) => m[2].toLowerCase().startsWith(p))
    if (mi >= 0) { const d = isoDate(m[1], String(mi + 1), m[3]); if (d) out.push(d) }
  }
  return out
}

export interface ParsedLine {
  kind: InvoiceLineKind
  raw_material_id: number | null
  packaging_material_id: number | null
  supplier_item_code: string | null
  description: string
  qty: number
  unit: string | null
  qty_stock: number | null
  unit_price: number | null
  line_net: number
}
export interface ParsedInvoice {
  supplier_code: string | null
  /** kiti galimi tiekėjo kodai (tikrinami pagal žinomų įmonių sąrašą) */
  code_candidates: string[]
  supplier_vat: string | null
  supplier_name_guess: string | null
  number: string | null
  invoice_date: string | null
  due_date: string | null
  net: number | null
  vat: number | null
  gross: number | null
  lines: ParsedLine[]
}

const UNITS = ['kg', 'vnt', 'vnt.', 'l', 'ltr', 'm', 'rul', 'rul.', 'pund', 'pund.', 'ryšulis', 'dėž', 'dėž.', 'pak', 'pak.', 't.vnt', 'tūkst.', 'pcs', 'kompl']
const HEADER_WORDS = /(pvm|viso|suma\s|sumą|apmokėti|apmoketi|iš viso|is viso|mokėti|žodžiais|zodziais|banko|sąskait|saskait|kodas|tel\.|adresas|iban)/i

const stem = (w: string) => w.toLowerCase().normalize('NFC').replace(/[^a-ząčęėįšųūž0-9]/g, '').slice(0, 5)

/** Žaliava pagal pavadinimą (pirmo žodžio šaknis), pakuotė – pagal žodžius ir matmenis. */
export function matchMaterial(desc: string, raws: RawMaterial[], packs: PackagingMaterial[]): { kind: InvoiceLineKind; raw?: number; pack?: number } {
  const words = desc.split(/\s+/).map(stem).filter((w) => w.length >= 4)
  for (const r of raws) {
    const s = stem(r.name.split(/\s+/)[0])
    if (s.length >= 4 && words.includes(s)) return { kind: 'material', raw: r.id }
  }
  const dims = desc.match(/\d{2,4}\s*[x×]\s*\d{2,4}/g)?.map((d) => d.replace(/\s/g, '').replace('×', 'x')) ?? []
  let best: PackagingMaterial | undefined, score = 0
  for (const p of packs) {
    const pd = p.name.match(/\d{2,4}\s*[x×]\s*\d{2,4}/g)?.map((d) => d.replace(/\s/g, '').replace('×', 'x')) ?? []
    const pw = p.name.split(/\s+/).map(stem).filter((w) => w.length >= 4)
    const sc = (dims.some((d) => pd.includes(d)) ? 3 : 0) + pw.filter((w) => words.includes(w)).length
    if (sc > score) { score = sc; best = p }
  }
  if (best && score >= 3) return { kind: 'packaging', pack: best.id }
  if (/paslaug|spaudos form|spausdinim|transport|pristatym/i.test(desc)) return { kind: 'service' }
  return { kind: 'other' }
}

/** Rekvizitai ir eilutės iš atpažinto teksto. */
export function parseInvoice(text: string, raws: RawMaterial[], packs: PackagingMaterial[]): ParsedInvoice {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const all = lines.join('\n')

  // tiekėjo kodas (ne „Romnesos“) ir PVM kodas; IBAN ir telefonai neįskaičiuojami
  const noBank = all.replace(/\bLT\d{2}(?:\s?\d{4}){4}\b/g, ' ').replace(/(?:tel|faks|fax)\.?[:\s]*[+\d\s()-]{6,}/gi, ' ')
  const codes = [...noBank.matchAll(/(?:įmonės|imones|įm\.|im\.|asmens|ūkininko|ukininko)?\s*kod(?:as|o)?\s*[:.]?\s*(\d{7,11})\b/gi)].map((m) => m[1]).filter((c) => c !== ROMNESA_CODE)
  const vats = [...noBank.matchAll(/\bLT\s?(\d{9}(?:\d{3})?)\b/g)].map((m) => `LT${m[1]}`).filter((v) => v !== ROMNESA_VAT && !v.startsWith('LT55612121'))
  // įmonės kodas, parašytas atskiroje eilutėje po antrašte „Įmonės kodas“ (lentelinis išdėstymas)
  const anyCodes = [...noBank.matchAll(/\b(\d{9})\b/g)].map((m) => m[1]).filter((c) => c !== ROMNESA_CODE && !vats.some((v) => v.includes(c)))

  // numeris: „Serija X Nr. Y“, „X Nr. Y“, „Nr. Y“ šalia „sąskaita“
  let number: string | null = null
  const invLines = lines.filter((l) => /s[aą]skait|faktūr|faktur|invoice|\bSF\b/i.test(l))
  for (const l of [...invLines, ...lines]) {
    const s = l.match(/ser(?:ija|\.)?\s*[:.]?\s*([A-ZĄČĘĖĮŠŲŪŽ0-9]{1,8})\s*(?:nr|no)\.?\s*[:.]?\s*([A-Z0-9][A-Z0-9\-/]{1,20})/i)
      ?? l.match(/\b([A-Z]{2,6}\d{0,3})\s+(?:[Nn][Rr]|[Nn]o)\.?\s*[:.]?\s*(\d[A-Z0-9\-/]{2,20})/)
    if (s) { number = `${s[1].toUpperCase()} ${s[2]}`; break }
    const n = l.match(/(?:\bnr|\bno)\.?\s*[:.]?\s*([A-Z]{0,6}[\s-]?\d[A-Z0-9\-/]{2,20})/i)
    if (n && invLines.includes(l) && !/pristatym|užsakym|uzsakym|kvitas|registr|partij|kapas/i.test(l)) { number = n[1].trim(); break }
  }
  if (!number) {
    const n = lines.filter((l) => !/pristatym|užsakym|uzsakym|registr|kapas|kvitas|partij|ean|barkod/i.test(l)).join('\n').match(/(?:\bnr|\bno)\.?\s*[:.]?\s*([A-Z]{0,6}[\s-]?\d[A-Z0-9\-/]{3,20})/i)
    if (n) number = n[1].trim()
  }

  // datos
  let invoiceDate: string | null = null, dueDate: string | null = null
  for (const l of lines) {
    const ds = datesIn(l)
    if (!ds.length) continue
    if (!dueDate && /apmo\S{0,5}ti\s*iki|mok[eė]jimo\s*termin|apmok[eė]jimo\s*termin|terminas/i.test(l)) dueDate = ds[ds.length - 1]
    else if (!invoiceDate && /(dok\.?\s*data|data|išrašym|israsym|date)/i.test(l)) invoiceDate = ds[0]
  }
  if (!invoiceDate) invoiceDate = datesIn(all).find((d) => d !== dueDate) ?? null

  // sumos
  const lastNum = (re: RegExp, exclude?: RegExp) => {
    for (const l of lines) {
      if (!re.test(l) || (exclude && exclude.test(l))) continue
      const ns = numbersIn(l).filter((n) => !/^\d{1,2}$/.test(n.raw) || n.v === 0)
      if (ns.length) return ns[ns.length - 1].v
    }
    return null
  }
  let gross = lastNum(/(suma\s*apmok|apmokėjimui|apmokejimui|mokėti\s*iš\s*viso|iš viso su pvm|is viso su pvm|viso su pvm|suma su pvm|vert[eė]\s*su\s*pvm|bendra suma|total)/i)
  let vat = lastNum(/pvm\s*(suma)?\s*[:.]?\s*\d{1,2}\s*%|pvm\s*suma|pvm\s*\d{1,4}\s*%?\s*\d|(?:^|\s)pvm\s*\(?\d{1,4}\s*%?\)?\s*:|^\s*pvm\s+[\d.,\s]+$/i, /kodas|mok[eė]tojo|be\s*pvm|su\s*pvm|pvm\*|kaina/i)
  let net = lastNum(/(suma be pvm|vert[eė] be pvm|be pvm|iš viso|is viso|viso:|prekių suma|prekiu suma)/i, /su pvm|apmok|kaina be|bruto/i)
  if (net != null && vat != null && gross == null) gross = Math.round((net + vat) * 100) / 100
  if (gross != null && vat != null && (net == null || Math.abs(net + vat - gross) > 0.05)) net = Math.round((gross - vat) * 100) / 100
  if (gross != null && net != null && vat == null) vat = Math.round((gross - net) * 100) / 100

  // eilutės: kiekis × kaina ≈ suma
  const out: ParsedLine[] = []
  for (const l of lines) {
    if (HEADER_WORDS.test(l) && !/\d+\s*(kg|vnt)/i.test(l)) continue
    const ns = numbersIn(l)
    if (ns.length < 3) continue
    let found: { q: typeof ns[0]; p: typeof ns[0]; s: typeof ns[0] } | null = null
    // suma – paskutinis tinkamas skaičius; kiekis ir kaina – bet kuria tvarka prieš ją (kiekis dažnai po kainos)
    const unitAfter = (n: typeof ns[0]) => l.slice(n.at + n.raw.length).match(/^\s*(kg|vnt\.?|ltr|l|rul\.?|pund\.?|m|pcs|ryšulis|t\.?\s?vnt)\b/i)?.[1]
    for (let k = ns.length - 1; k >= 2 && !found; k--) {
      const s = ns[k]
      if (s.v <= 0 || !/[.,]\d{2}$/.test(s.raw)) continue
      const cands: { q: typeof ns[0]; p: typeof ns[0]; score: number }[] = []
      for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
        if (i === j) continue
        const q = ns[i], p = ns[j]
        if (q.v > 0 && p.v > 0 && Math.abs(q.v * p.v - s.v) <= Math.max(0.02, s.v * 0.002)) {
          cands.push({ q, p, score: (unitAfter(q) ? 4 : 0) + (/[.,]\d{2,4}$/.test(p.raw) ? 2 : 0) + (q.v >= 1 ? 1 : 0) })
        }
      }
      cands.sort((a, b) => b.score - a.score)
      if (cands.length) found = { q: cands[0].q, p: cands[0].p, s }
    }
    if (!found) continue
    const cut = Math.min(found.q.at, found.p.at)
    const tokens = l.slice(0, cut).trim().split(' ')
    // nuo pabaigos nuimami skaičiai (kainoraščio kaina, nuolaida, kodai)
    while (tokens.length > 1 && /^[\d.,:;|“"'()%x×-]+$/.test(tokens[tokens.length - 1])) tokens.pop()
    let code: string | null = null
    if (tokens.length > 1 && /^\d{1,3}$/.test(tokens[0])) tokens.shift() // eilės Nr.
    if (tokens.length > 1 && /\d/.test(tokens[0]) && tokens[0].length >= 3 && !/^\d+[,.]\d+$/.test(tokens[0])) code = tokens.shift()!
    let unit: string | null = (unitAfter(found.q) ?? null)?.toLowerCase().replace(/\.$/, '') ?? null
    const lastTok = tokens[tokens.length - 1]?.toLowerCase()
    if (lastTok && UNITS.includes(lastTok)) { unit = unit ?? lastTok.replace(/\.$/, ''); tokens.pop() }
    if (!unit) { const u = l.slice(cut).match(/\b(kg|vnt|ltr|rul|pund)\b/i); if (u) unit = u[1].toLowerCase() }
    if (unit === 'ltr') unit = 'l'
    const desc = tokens.join(' ').replace(/^[\d.\s|—–-]+/, '').trim()
    if (desc.length < 3) continue
    const m = matchMaterial(desc, raws, packs)
    out.push({
      kind: m.kind, raw_material_id: m.raw ?? null, packaging_material_id: m.pack ?? null, supplier_item_code: code,
      description: desc.slice(0, 255), qty: found.q.v, unit, qty_stock: unit === 'kg' ? found.q.v : null,
      unit_price: found.p.v, line_net: Math.round(found.s.v * 100) / 100,
    })
  }

  // tiekėjo pavadinimas – eilutė su UAB / AB / ŽŪB / ūkininkas (ne Romnesa)
  const nameLine = lines.find((l) => /\b(UAB|AB|ŽŪB|ZUB|MB|IĮ|ūkinink|ukinink)\b/i.test(l) && !/romnesa/i.test(l))
  const supplier_name_guess = nameLine
    ? nameLine.replace(/^(tiekėjas|pardavėjas|tiekejas|pardavejas)[:\s]*/i, '').split(/\s(?:tel|faks|fax|el\.|e-mail|įmonės|imones|kodas|pvm|adresas|bankas)\b/i)[0]
      .replace(/\s+(UAB|AB)\s*\W?Romnesa.*$/i, '').trim().slice(0, 150)
    : null

  return {
    supplier_code: codes[0] ?? anyCodes[0] ?? null,
    code_candidates: [...new Set([...codes, ...anyCodes])].filter((c) => !number?.includes(c)).slice(0, 6), supplier_vat: vats[0] ?? null, supplier_name_guess,
    number, invoice_date: invoiceDate, due_date: dueDate, net, vat, gross, lines: out,
  }
}
