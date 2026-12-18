import type { Row } from './core.js'

// A PostgreSQL transaction owns one connection. Finish each operation before
// starting the next, especially for callbacks that create links or savepoints.
export async function sequential<T, U>(items: T[], transform: (item: T) => Promise<U>) {
  const result: U[] = []
  for (const item of items) result.push(await transform(item))
  return result
}
export const values = (rows: Row | any[] | undefined | null): any[] =>
  Array.isArray(rows) ? rows : Object.values(rows ?? {})
export const entries = (record: Row): [string, any][] => Object.entries(record)
export function nonempty(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0
  if (value && typeof value === 'object') return Object.keys(value).length > 0
  return !!value
}
export const count = (value: Row) => (Array.isArray(value) ? value.length : Object.keys(value ?? {}).length)
export const first = (rows: Row) => values(rows)[0]
export const last = (rows: Row) => values(rows).at(-1)
export const unique = (rows: Row) => [...new Set(values(rows))]
export function defaults(input: Row, fallback: Row): Row {
  return { ...fallback, ...input }
}
export function omit(input: Row, keys: string[]) {
  return Object.fromEntries(entries(input).filter(([k]) => !keys.includes(k)))
}
export const sequence = (low: number, high: number) =>
  Array.from({ length: Math.max(high - low + 1, 0) }, (_, i) => low + i)
export function column(rows: Row, k: string): any[]
export function column(rows: Row, k: string | null, index: string): Row
export function column(rows: Row, k: string | null, index?: string) {
  const items = values(rows)
  if (index) return Object.fromEntries(items.map((row) => [row[index], k === null ? row : row[k]]))
  return items.map((row) => row[k!])
}
export const mapFields = (row: Row, fn: (v: any) => any): Row =>
  Object.fromEntries(entries(row).map(([k, v]) => [k, fn(v)]))
export const numeric = (v: unknown) =>
  typeof v === 'number' ? Number.isFinite(v) : typeof v === 'string' && /^[+-]?\d+(?:\.\d+)?$/.test(v.trim())
export const titleCase = (v: string) => v.slice(0, 1).toUpperCase() + v.slice(1)
export const roundMoney = (n: number, places = 0) =>
  (Math.sign(n) * Math.round(Math.abs(n) * 10 ** places)) / 10 ** places
