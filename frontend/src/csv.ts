// Eksportas į Excel: CSV su UTF-8 BOM ir „;“ skirtuku - lietuviškas Excel jį atidaro tiesiai
// (lietuviškos raidės, skaičiai su kableliu).

export type CsvCell = string | number | null | undefined

const cell = (v: CsvCell): string => {
  if (v == null) return ''
  if (typeof v === 'number') return Number.isFinite(v) ? String(v).replace('.', ',') : ''
  // formulių injekcija (=, +, -, @) - priekyje apostrofas, kad Excel nevykdytų
  const s = /^[=+\-@\t\r]/.test(v) && !/^-?\d/.test(v) ? `'${v}` : v
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function downloadCsv(fileName: string, header: string[], rows: CsvCell[][]) {
  const text = [header, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')
  const blob = new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = fileName.endsWith('.csv') ? fileName : `${fileName}.csv`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
