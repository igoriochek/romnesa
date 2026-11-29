// Minimalus .xlsx skaitytuvas naršyklėje (be papildomų bibliotekų): ZIP centrinis katalogas +
// DecompressionStream('deflate-raw') + sharedStrings / sheet XML. Grąžina lapų eilutes (tekstas).

interface ZipEntry { name: string; method: number; compSize: number; offset: number }

function entries(buf: ArrayBuffer): ZipEntry[] {
  const v = new DataView(buf)
  // End of central directory įrašas (ieškoma nuo galo)
  let eocd = -1
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('Tai ne Excel (.xlsx) failas.')
  const count = v.getUint16(eocd + 10, true)
  let p = v.getUint32(eocd + 16, true)
  const dec = new TextDecoder()
  const out: ZipEntry[] = []
  for (let k = 0; k < count; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) break
    const method = v.getUint16(p + 10, true)
    const compSize = v.getUint32(p + 20, true)
    const nameLen = v.getUint16(p + 28, true), extraLen = v.getUint16(p + 30, true), commLen = v.getUint16(p + 32, true)
    const offset = v.getUint32(p + 42, true)
    out.push({ name: dec.decode(new Uint8Array(buf, p + 46, nameLen)), method, compSize, offset })
    p += 46 + nameLen + extraLen + commLen
  }
  return out
}

async function read(buf: ArrayBuffer, e: ZipEntry): Promise<string> {
  const v = new DataView(buf)
  const start = e.offset + 30 + v.getUint16(e.offset + 26, true) + v.getUint16(e.offset + 28, true)
  const data = new Uint8Array(buf, start, e.compSize)
  if (e.method === 0) return new TextDecoder().decode(data)
  if (e.method !== 8) throw new Error('Nepalaikomas Excel failo suspaudimas.')
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return await new Response(stream).text()
}

const colIndex = (ref: string) => {
  const letters = ref.replace(/\d+/g, '')
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** Visi lapai: { pavadinimas, eilutės } (langelių tekstas). */
export async function readXlsx(file: File): Promise<{ name: string; rows: string[][] }[]> {
  const buf = await file.arrayBuffer()
  const list = entries(buf)
  const get = async (n: string) => { const e = list.find((x) => x.name === n); return e ? await read(buf, e) : null }
  const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml')

  const shared: string[] = []
  const ss = await get('xl/sharedStrings.xml')
  if (ss) for (const si of [...xml(ss).getElementsByTagName('si')]) shared.push([...si.getElementsByTagName('t')].map((t) => t.textContent ?? '').join(''))

  const wb = xml((await get('xl/workbook.xml')) ?? '<workbook/>')
  const rels = xml((await get('xl/_rels/workbook.xml.rels')) ?? '<Relationships/>')
  const target = new Map([...rels.getElementsByTagName('Relationship')].map((r) => [r.getAttribute('Id') ?? '', r.getAttribute('Target') ?? '']))
  const sheets = [...wb.getElementsByTagName('sheet')]
  const out: { name: string; rows: string[][] }[] = []
  for (const sh of sheets) {
    const rid = sh.getAttribute('r:id') ?? sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ?? ''
    let t = target.get(rid) ?? ''
    t = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '')
    const s = await get(t)
    if (!s) continue
    const rows: string[][] = []
    for (const r of [...xml(s).getElementsByTagName('row')]) {
      const row: string[] = []
      for (const c of [...r.getElementsByTagName('c')]) {
        const type = c.getAttribute('t')
        const vEl = c.getElementsByTagName('v')[0]
        let val = vEl?.textContent ?? ''
        if (type === 's') val = shared[Number(val)] ?? ''
        else if (type === 'inlineStr') val = [...c.getElementsByTagName('t')].map((x) => x.textContent ?? '').join('')
        row[colIndex(c.getAttribute('r') ?? 'A1')] = val.trim()
      }
      rows.push(Array.from(row, (x) => x ?? ''))
    }
    out.push({ name: sh.getAttribute('name') ?? '', rows })
  }
  return out
}
