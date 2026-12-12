import axios from 'axios'

// Bendras axios klientas. Bazinis URL iš .env (VITE_API_URL).
export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? '/api',
  headers: { Accept: 'application/json' },
})

const primaryApiUrl: string = import.meta.env.VITE_API_URL ?? '/api'
const localApiUrl: string | undefined = import.meta.env.VITE_LOCAL_API_URL

const isUp = (base: string, timeout: number) =>
  axios.get(`${base}/health`, { timeout }).then(() => true, () => false)

let switchingToLocal: Promise<boolean> | null = null

const useLocalIfUp = (): Promise<boolean> => {
  if (!localApiUrl) return Promise.resolve(false)
  switchingToLocal ??= isUp(localApiUrl, 60000).then((up) => {
    if (up) api.defaults.baseURL = localApiUrl
    else switchingToLocal = null
    return up
  })
  return switchingToLocal
}

const apiReady: Promise<unknown> = localApiUrl
  ? isUp(primaryApiUrl, 5000).then((up) => (up ? true : useLocalIfUp()))
  : Promise.resolve()

// ---- Prisijungimas (Sanctum žetonas localStorage) ----
const TOKEN_KEY = 'romnesa_token'

export const getToken = (): string | null => {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

const setToken = (token: string | null) => {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    // privatus režimas - liks tik šiai sesijai
  }
}

// App klausosi - pasibaigus žetonui grąžina į prisijungimo langą
export const AUTH_EXPIRED_EVENT = 'romnesa:auth-expired'

api.interceptors.request.use(async (config) => {
  await apiReady
  config.baseURL = api.defaults.baseURL
  const token = getToken()
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

// Serveris reikalauja pakeisti numatytąjį slaptažodį - App parodo keitimo langą
export const PASSWORD_CHANGE_EVENT = 'romnesa:password-change-required'

api.interceptors.response.use(undefined, async (error) => {
  if (error?.response?.status === 401 && getToken()) {
    setToken(null)
    window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT))
  }
  if (error?.response?.status === 403 && error.response.data?.code === 'password_change_required') {
    window.dispatchEvent(new Event(PASSWORD_CHANGE_EVENT))
  }
  return Promise.reject(error)
})

api.interceptors.response.use(undefined, async (error) => {
  const cfg = error?.config as (typeof error.config & { _retriedLocal?: boolean }) | undefined
  // Rašymo užklausų nekartojam po 5xx - serveris galėjo jau įrašyti (būtų dublikatas kitoje DB)
  const serverFailed = !error?.response || (error.response.status >= 500 && cfg?.method === 'get')
  if (cfg && !cfg._retriedLocal && serverFailed && api.defaults.baseURL !== localApiUrl && (await useLocalIfUp())) {
    cfg._retriedLocal = true
    cfg.baseURL = localApiUrl
    return api.request(cfg)
  }
  return Promise.reject(error)
})

// Išskleidžia Laravel validacijos klaidą į tekstą
export const errText = (e: unknown): string => {
  if (axios.isAxiosError(e) && e.response?.data) {
    const d = e.response.data as { message?: string; errors?: Record<string, string[]> }
    if (d.errors) return Object.values(d.errors).flat().join(' ')
    return d.message ?? 'Klaida'
  }
  return 'Klaida jungiantis prie API'
}

export interface Paginated<T> {
  data: T[]
  total: number
  current_page: number
  last_page: number
}

export interface RawMaterial {
  id: number
  code: string | null
  /** Pragmos Nom. Nr. (eksportui) */
  pragma_code?: string | null
  /** Pragmos kiekis = sistemos kiekis × koeficientas (kai matai skiriasi) */
  pragma_factor?: number | null
  name: string
  unit: string
  requires_batch: boolean
  is_active: boolean
}

export interface Warehouse {
  id: number
  name: string
  /** atitinkamas sandėlis Pragmoje (pvz. „Ignalinos sandėlys“, „Pagaminta produkcija“) */
  pragma_warehouse?: string | null
  is_active: boolean
}

export interface Shop {
  id: number
  name: string
  /** tarpinis sandėlis (BLS) */
  is_intermediate?: boolean
  is_active: boolean
}

export interface ProductionProduct {
  id: number
  name: string
  is_active: boolean
}

export interface PackedProduct {
  id: number
  name: string
  production_product_id: number
  weight_from_kg: number | null
  weight_to_kg: number | null
  is_active: boolean
  pragma_code?: string | null
}

export interface LWeek {
  id: number
  code: string
  week_number: number
  year: number
}

export interface Recipe {
  id: number
  production_product_id: number
  version: number
  valid_from: string
  valid_to: string | null
  change_reason: string | null
  production_product?: ProductionProduct
  items?: RecipeItem[]
  productions_count?: number
}

export interface RecipeItem {
  id: number
  recipe_id: number
  raw_material_id: number
  qty_kg_per_kg: number
  raw_material?: RawMaterial
}

export interface MaterialBatch {
  id: number
  received_date: string
  raw_material_id: number
  warehouse_id: number | null
  batch_number: string
  qty_received_kg: number
  weighed_mass_kg?: number | string | null  // vnt. apskaitomos žaliavos (kiaušinių) pasverta masė
  unit_cost_eur: number | null  // savikaina, EUR/kg
  supplier: string | null
  invoice_number: string | null
  expiry_date: string
  notes: string | null
  is_locked?: boolean
  balance_kg?: number
  used_kg?: number
  outflow_kg?: number
  days_to_expiry?: number
  total_cost_eur?: number | null     // gauta kg × savikaina
  balance_value_eur?: number | null  // likutis kg × savikaina
  raw_material?: RawMaterial
  warehouse?: Warehouse | null
  usages?: MaterialUsage[]      // tik GET /material-batches/{id}
  outflows?: MaterialOutflow[]  // tik GET /material-batches/{id}
  created_at?: string
}

export interface Production {
  id: number
  production_date: string
  production_product_id: number
  qty_produced_kg: number
  l_week_id: number
  recipe_id: number | null
  notes: string | null
  is_locked?: boolean
  // Žaliavų savikaina (CostService): faktinė pagal partijų kainas + įvertinta, kur kaina dar neįvesta
  cost_actual_eur?: number
  cost_estimated_eur?: number
  cost_eur?: number | null        // null - kuriai nors žaliavai kaina neįvesta niekada
  cost_per_kg_eur?: number | null
  cost_complete?: boolean         // true - visos partijos įkainotos, nieko netrūko (be įverčių)
  priced_share?: number           // 0..1 - kg dalis su faktine partijos kaina
  cost_materials?: CostMaterial[] // tik detalėje
  production_product?: ProductionProduct
  l_week?: LWeek
  usages?: MaterialUsage[]
  // tik detalėje: gamybos dieną galiojusios mėnesio korekcijos
  adjustments?: { raw_material: string; base_qty_kg_per_kg: number | null; qty_kg_per_kg: number }[]
}

export interface CostMaterial {
  raw_material_id: number
  raw_material: string | null
  qty_kg: number
  cost_eur: number | null
  unit_cost_eur: number | null
  estimated: boolean       // dalis įvertinta orientacine kaina
  missing_price: boolean   // kainos nėra iš viso
  share_pct: number | null
}

/** Receptūrinė savikaina 1 kg produkto pagal orientacines (paskutines žinomas) kainas. */
export interface RecipeCost {
  date: string
  items: { raw_material_id: number; raw_material: string | null; qty_kg_per_kg: number; unit_cost_eur: number | null; cost_per_kg_eur: number | null }[]
  cost_per_kg_eur: number
  complete: boolean
}

export interface MaterialUsage {
  id: number
  production_id: number
  raw_material_id: number
  material_batch_id: number | null
  qty_kg: number
  raw_material?: RawMaterial
  material_batch?: MaterialBatch | null
  production?: Production
}

export interface MaterialOutflow {
  id: number
  outflow_date: string
  material_batch_id: number
  qty_kg: number
  outflow_type: 'transfer' | 'writeoff' | 'kitchen' | 'egg_breaking' | 'employee_sale'
  reason: WriteoffReason | null
  writeoff_act_id: number | null
  destination: string | null
  document_number: string | null
  notes: string | null
  is_locked?: boolean
  value_eur?: number | null   // kg × partijos savikaina
  material_batch?: MaterialBatch
  writeoff_act?: { id: number; act_number: string } | null
}

// Nurašymo priežastys (backend MaterialOutflow::REASONS)
export const WRITEOFF_REASONS = {
  expired: 'Pasibaigęs galiojimas',
  damaged: 'Sugadinta / nekokybiška',
  inventory: 'Inventorizacijos skirtumas',
  other: 'Kita',
} as const
export type WriteoffReason = keyof typeof WRITEOFF_REASONS

export interface WriteoffAct {
  id: number
  act_number: string
  act_date: string
  compiled_by: string | null
  approved_by: string | null
  notes: string | null
  is_locked: boolean
  total_kg: number
  total_value_eur: number
  value_complete: boolean
  lines?: number
  outflows?: MaterialOutflow[]   // tik GET /writeoff-acts/{id}
}

export const getWriteoffActs = () => api.get<WriteoffAct[]>('/writeoff-acts')
export const getWriteoffAct = (id: number) => api.get<WriteoffAct>(`/writeoff-acts/${id}`)
export const createWriteoffAct = (data: object) => api.post<WriteoffAct>('/writeoff-acts', data)

export interface ProductMovement {
  id: number
  movement_date: string
  movement_type: 'pack_in' | 'move' | 'ship_out' | 'repack' | 'employee_sale' | 'restaurant'
  l_week_id: number
  packed_product_id: number
  qty_units: number
  qty_kg: number
  warehouse_from_id: number | null
  warehouse_to_id: number | null
  shop_id: number | null
  document_number: string | null
  notes: string | null
  is_locked?: boolean
  l_week?: LWeek
  packed_product?: PackedProduct
  warehouse_from?: Warehouse | null
  warehouse_to?: Warehouse | null
  shop?: Shop | null
}

export interface HealthResponse {
  status: string
  app: string
}

export interface WarehouseStockRow {
  packed_product: string
  l_week: string
  warehouse: string
  qty_units: number
  qty_kg: number
}

export interface MaterialSummaryRow {
  id: number
  raw_material: string
  received_kg: number
  used_kg: number
  outflow_kg: number
  balance_kg: number
  expired_kg: number
  balance_value_eur: number
  value_complete: boolean
}

export interface DashboardData {
  produced_kg: number
  productions: number
  batches_active: number
  batches_expired: number
  shipped_kg: number
  expiring_soon: MaterialBatch[]
  shortages: MaterialUsage[]
  materials: MaterialSummaryRow[]
  stock_value_eur: number
  updated_at: string
}

export interface ProductInfo {
  product: ProductionProduct & { packed_products: PackedProduct[] }
  recipe: Recipe | null
  recipe_cost: RecipeCost | null
  produced_kg: number
  recent: Production[]
}

// Žaliava be privalomos partijos (pvz. vanduo) - be partijos tai ne trūkumas
export const isShortage = (u: { material_batch_id: number | null; raw_material?: RawMaterial }) =>
  u.material_batch_id === null && u.raw_material?.requires_batch !== false

export interface TraceLWeekResult {
  l_week: LWeek
  materials: MaterialUsage[]
  movements: ProductMovement[]
}

export interface TraceBatchResult {
  batch: MaterialBatch & { balance_kg: number }
  usages: MaterialUsage[]
  movements: ProductMovement[]
  /** kiaušinių masės partija <- sveikų kiaušinių partijos */
  egg_sources?: { breaking: string; date: string; batch_id: number; batch_number: string; supplier: string | null; qty_vnt: number }[]
  /** sveikų kiaušinių partija -> pagaminta kiaušinių masė */
  egg_mass?: { breaking: string; date: string; qty_vnt: number; mass_batch_id: number; mass_batch_number: string; mass_kg: number | null }[]
}

export interface User {
  id: number
  name: string
  username: string
  role: string
  must_change_password?: boolean
}

export const changePassword = (data: { current_password: string; password: string; password_confirmation: string }) =>
  api.post<User>('/change-password', data)

export const login = async (username: string, password: string): Promise<User> => {
  const res = await api.post<{ token: string; user: User }>('/login', { username, password })
  setToken(res.data.token)
  return res.data.user
}

export const getMe = () => api.get<User>('/user')

export const logout = async () => {
  try {
    await api.post('/logout')
  } finally {
    setToken(null)
  }
}

// ---- Klasifikatoriai ----
export const getHealth = () => api.get<HealthResponse>('/health')
export const getRawMaterials = () => api.get<Paginated<RawMaterial>>('/raw-materials')
export const getWarehouses = () => api.get<Paginated<Warehouse>>('/warehouses')
export const getShops = () => api.get<Paginated<Shop>>('/shops')
export const getPackedProducts = () => api.get<Paginated<PackedProduct>>('/packed-products')
export const getProductionProducts = () => api.get<Paginated<ProductionProduct>>('/production-products')
export const getLWeeks = () => api.get<Paginated<LWeek>>('/l-weeks')
export const getRecipes = () => api.get<Recipe[]>('/recipes')
export const createClassifier = (resource: string, data: object) => api.post(`/${resource}`, data)

// ---- Žaliavų apskaita ----
// Visos partijos (iki 1000) - sąrašai ir filtrai veikia naršyklėje
export const getBatches = () => api.get<Paginated<MaterialBatch>>('/material-batches', { params: { per_page: 1000 } })
export const getBatch = (id: number) => api.get<MaterialBatch>(`/material-batches/${id}`)
export const createBatch = (data: object) => api.post<MaterialBatch>('/material-batches', data)
export const updateBatch = (id: number, data: object) => api.put<MaterialBatch>(`/material-batches/${id}`, data)
export const getProductions = (perPage = 50) => api.get<Paginated<Production>>('/productions', { params: { per_page: perPage } })
export const getProduction = (id: number) => api.get<Production>(`/productions/${id}`)
export const createProduction = (data: object) => api.post<Production>('/productions', data)
export const getOutflows = (params?: { type?: 'transfer' | 'writeoff' | 'kitchen'; unassigned?: 1 }) =>
  api.get<Paginated<MaterialOutflow>>('/material-outflows', { params })
export const createOutflow = (data: object) => api.post<MaterialOutflow>('/material-outflows', data)

// ---- Produkto judėjimai ----
export const getMovements = (type?: string) =>
  api.get<Paginated<ProductMovement>>('/product-movements', { params: type ? { type } : {} })
export const createMovement = (data: object) => api.post<ProductMovement>('/product-movements', data)

// ---- Atsekamumas ----
export const traceBatch = (id: number) => api.get<TraceBatchResult>(`/traceability/batch/${id}`)
export const traceLWeek = (code: string) => api.get<TraceLWeekResult>(`/traceability/l-week/${code}`)

// ---- Ataskaitos ----
export const getDashboard = () => api.get<DashboardData>('/reports/dashboard')
export interface ReportFilter { from?: string; to?: string; raw_material_id?: number; only_balance?: 1 }
export const getBatchReport = (params: ReportFilter) => api.get<MaterialBatch[]>('/reports/batches', { params })
export const getUsageReport = (params: ReportFilter) =>
  api.get<(MaterialUsage & { unit_cost_eur: number | null; value_eur: number | null })[]>('/reports/usage', { params })
export interface CostSummary {
  productions: number
  qty_produced_kg: number
  cost_eur: number | null
  cost_estimated_eur: number
  cost_per_kg_eur: number | null
  cost_complete: boolean
}
export interface CostReport {
  productions: (Required<Pick<Production, 'id' | 'production_date' | 'qty_produced_kg' | 'cost_actual_eur' | 'cost_estimated_eur' | 'cost_complete' | 'priced_share'>> & {
    product: string | null; l_week: string | null; cost_eur: number | null; cost_per_kg_eur: number | null
  })[]
  by_product: (CostSummary & { product: string })[]
  by_l_week: (CostSummary & { l_week: string; product: string })[]
  by_material: (Omit<CostMaterial, 'raw_material_id'> & { raw_material: string })[]
  totals: CostSummary
  unpriced_batches: number
}
export const getCostReport = (params: { from?: string; to?: string; production_product_id?: number }) =>
  api.get<CostReport>('/reports/cost', { params })
export const getWarehouseStock = () => api.get<WarehouseStockRow[]>('/reports/warehouse-stock')
export const getShipments = () => api.get<{ shop: string; qty_units: number; qty_kg: number; shipments: number }[]>('/reports/shipments')
export const suggestPack = (weightKg: number) =>
  api.get<PackedProduct>('/suggest-pack', { params: { weight_kg: weightKg } })

// ---- Gamybos peržiūra (FIFO planas nerašant) ----
export interface PreviewTake {
  batch: MaterialBatch | null   // null = TRŪKSTA
  qty_kg: number
  available_kg: number
}

export interface ProductionPreview {
  recipe: Recipe
  recipe_cost: RecipeCost
  // options - visos tą dieną tinkamos partijos su likučiu (planą galima keisti rankiniu būdu)
  plan: { raw_material: RawMaterial; needed_kg: number; adjusted?: boolean; base_qty_kg_per_kg?: number | null; qty_kg_per_kg?: number; take: PreviewTake[]; options: MaterialBatch[] }[]
  shortage: boolean
}

export const previewProduction = (data: object) => api.post<ProductionPreview>('/productions/preview', data)
export const getProductInfo = (id: number, params: { production_date?: string; l_week_id?: number }) =>
  api.get<ProductInfo>(`/productions/product-info/${id}`, { params })

// ---- Užraktai (įspajamojimas) ir naikinimas ----
export const toggleLock = (resource: string, id: number) => api.post(`/${resource}/${id}/lock`)
export const deleteRecord = (resource: string, id: number) => api.delete(`/${resource}/${id}`)

// ---- Istorija ----
export interface AuditRow {
  id: number
  entity_type: string
  entity_id: number
  action: 'created' | 'updated' | 'deleted' | 'locked' | 'unlocked'
  label: string | null
  payload: Record<string, unknown> | null
  user?: { id: number; name: string } | null
  created_at: string
}

export const getHistory = (params?: { entity?: string; action?: string; page?: number }) =>
  api.get<Paginated<AuditRow>>('/history', { params })

// ---- Klasifikatorių redagavimas / tvarka ----
export const updateClassifier = (resource: string, id: number, data: object) => api.put(`/${resource}/${id}`, data)
export const reorderClassifier = (resource: string, ids: number[]) => api.post(`/${resource}/reorder`, { ids })

// ---- Receptūros ----
export interface RecipeInput {
  production_product_id: number
  version?: number | null
  valid_from: string
  valid_to?: string | null
  change_reason?: string | null
  items: { raw_material_id: number; qty_kg_per_kg: number }[]
}
export const createRecipe = (data: RecipeInput) => api.post<Recipe>('/recipes', data)
export const updateRecipe = (id: number, data: RecipeInput) => api.put<Recipe>(`/recipes/${id}`, data)

// ---- Pakavimas ----
export const OUTFLOW_TYPES = {
  writeoff: 'Nurašymas',
  transfer: 'Perdavimas kitam cehui',
  kitchen: 'Perdavimas virtuvei',
} as const
export type OutflowType = keyof typeof OUTFLOW_TYPES
/** Automatiniai žaliavų nurašymai (kuriami kitose skiltyse). */
export const AUTO_OUTFLOW_TYPES: Record<string, string> = { egg_breaking: 'Kiaušinių mušimas', employee_sale: 'Pardavimas darbuotojui' }

export interface PackagingMaterial {
  id: number
  code: string | null // buhalterinės apskaitos nomenklatūros nr.
  name: string
  unit: string
  kind: 'item' | 'box' | 'overlay'
  pack_qty: number | null
  pragma_factor?: number | null
  sort_order?: number
  is_active: boolean
}

export const MATERIAL_KINDS = { item: 'Prekinė pakuotė', box: 'Transportinė dėžė', overlay: 'Perdengimas' } as const

export interface TransportNorm {
  id: number
  packed_product_id: number
  shop_id: number | null
  box_material_id: number
  units_per_box: number | null
  overlay_material_id: number | null
  overlays_per_box: number
  notes: string | null
  sort_order?: number
  packed_product?: PackedProduct
  shop?: Shop | null
  box_material?: PackagingMaterial
  overlay_material?: PackagingMaterial | null
}

export interface PackagingBatch {
  id: number
  received_date: string
  packaging_material_id: number
  batch_number: string
  qty_received: number
  unit_cost_eur: number | null
  supplier: string | null
  invoice_number: string | null
  notes: string | null
  is_locked?: boolean
  used: number
  balance: number
  balance_value_eur: number | null
  packaging_material?: PackagingMaterial
}

export interface PackingSpec {
  id: number
  packed_product_id: number
  packaging_material_id: number
  qty_per_unit: number
  packaging_material?: PackagingMaterial
}

export type PackedProductSpec = PackedProduct & { production_product?: ProductionProduct; specs: PackingSpec[] }

export interface PackingUsage {
  id: number
  packaging_material_id: number
  packaging_batch_id: number | null
  qty: number
  unit_cost_eur: number | null
  cost_eur: number | null
  packaging_material?: PackagingMaterial
  packaging_batch?: PackagingBatch | null
}

export interface Packing {
  id: number
  packing_date: string
  l_week_id: number
  packed_product_id: number
  unit_weight_kg: number
  qty_units: number
  qty_kg: number
  warehouse_id: number
  shop_id: number | null
  boxes: number | null
  source_packed_product_id: number | null
  source_warehouse_id: number | null
  notes: string | null
  is_locked?: boolean
  cost_eur: number
  cost_complete: boolean
  cost_per_unit_eur: number | null
  l_week?: LWeek
  packed_product?: PackedProduct & { production_product?: ProductionProduct }
  warehouse?: Warehouse
  shop?: Shop | null
  source_packed_product?: PackedProduct | null
  source_warehouse?: Warehouse | null
  usages: PackingUsage[]
}

export interface PackagingStockRow {
  packaging_material_id: number
  code: string | null
  name: string
  unit: string
  is_active: boolean
  batches: number
  received: number
  used: number
  balance: number
  balance_value_eur: number | null
  value_complete: boolean
}

export const getPackagingMaterials = () => api.get<Paginated<PackagingMaterial>>('/packaging-materials')
export const getPackagingBatches = () => api.get<PackagingBatch[]>('/packaging-batches')
export const createPackagingBatch = (data: object) => api.post<PackagingBatch>('/packaging-batches', data)
export const updatePackagingBatch = (id: number, data: object) => api.put<PackagingBatch>(`/packaging-batches/${id}`, data)
export const getPackagingStock = () => api.get<PackagingStockRow[]>('/packaging-stock')
export const getPackingSpecs = () => api.get<PackedProductSpec[]>('/packing-specs')
export const savePackingSpecs = (packedProductId: number, items: { packaging_material_id: number; qty_per_unit: number }[]) =>
  api.put<PackedProductSpec>(`/packing-specs/${packedProductId}`, { items })
export const getPackings = (params?: { from?: string; to?: string; production_product_id?: number }) =>
  api.get<Packing[]>('/packings', { params })
export const createPacking = (data: object) => api.post<Packing>('/packings', data)

export type TransportNormInput = Omit<TransportNorm, 'id' | 'sort_order' | 'packed_product' | 'shop' | 'box_material' | 'overlay_material'>
export const getTransportNorms = () => api.get<TransportNorm[]>('/transport-norms')
export const createTransportNorm = (data: TransportNormInput) => api.post<TransportNorm>('/transport-norms', data)
export const updateTransportNorm = (id: number, data: TransportNormInput) => api.put<TransportNorm>(`/transport-norms/${id}`, data)
export const reorderTransportNorms = (ids: number[]) => api.post('/transport-norms/reorder', { ids })

// ---- Sunaudojimo perskaičiavimas / partijos pašalinimas su perskirstymu ----
export interface RecalcResult {
  mode: 'shortages' | 'full'
  dry_run: boolean
  productions: number
  no_recipe: number[]
  before: Record<string, number>
  after: Record<string, number>
}
export const recalculateProductions = (data: { mode: 'shortages' | 'full'; dry_run: boolean; from?: string; to?: string; production_product_id?: number; raw_material_id?: number }) =>
  api.post<RecalcResult>('/productions/recalculate', data)
export interface ReconcileAdjustment {
  product: string | null
  material: string
  current_qty_kg_per_kg: number
  new_qty_kg_per_kg: number
  need_kg: number
  available_kg: number
  reason?: string
}
export interface ReconcileResult {
  mode: 'reconcile'
  dry_run: boolean
  productions: number
  no_recipe: number[]
  before: Record<string, number>
  after: Record<string, number>
  adjustments: ReconcileAdjustment[]
  skipped: ReconcileAdjustment[]
}
/** Laikotarpio suderinimas be TRŪKSTA (laikotarpio partijos + automatinė normos korekcija). */
export const reconcilePeriod = (data: { from: string; to: string; production_product_id?: number; auto_norms: boolean; dry_run: boolean }) =>
  api.post<ReconcileResult>('/recipe-adjustments/reconcile', data)
export const deleteBatchReallocate = (id: number) =>
  api.delete<{ productions: number; moved_kg: number; shortages: Record<string, number> }>(`/material-batches/${id}`, { params: { reallocate: 1 } })

// ---- Mėnesio sunaudojimo korekcijos („individuali kortelė“) ----
export interface RecipeAdjustment {
  id: number
  production_product_id: number
  raw_material_id: number
  valid_from: string
  valid_to: string
  qty_kg_per_kg: number
  base_qty_kg_per_kg: number | null
  reason: string | null
  is_locked: boolean
  production_product?: ProductionProduct
  raw_material?: RawMaterial
}
export type RecipeAdjustmentInput = Pick<RecipeAdjustment, 'production_product_id' | 'raw_material_id' | 'valid_from' | 'valid_to' | 'qty_kg_per_kg' | 'reason'>
export interface AdjustmentContext {
  productions: number
  locked: number
  produced_kg: number
  base_qty_kg_per_kg: number | null
  recipe_version: number | null
  used_kg: number
  shortage_kg: number
}
export const getRecipeAdjustments = (params?: { from?: string; to?: string; production_product_id?: number }) =>
  api.get<RecipeAdjustment[]>('/recipe-adjustments', { params })
export const getAdjustmentContext = (params: { production_product_id: number; raw_material_id: number; from: string; to: string }) =>
  api.get<AdjustmentContext>('/recipe-adjustments/context', { params })
export const createRecipeAdjustment = (data: RecipeAdjustmentInput) => api.post<RecipeAdjustment>('/recipe-adjustments', data)
export const updateRecipeAdjustment = (id: number, data: RecipeAdjustmentInput) => api.put<RecipeAdjustment>(`/recipe-adjustments/${id}`, data)
export const lockRecipeAdjustment = (id: number) => api.post<RecipeAdjustment>(`/recipe-adjustments/${id}/lock`)
export const deleteRecipeAdjustment = (id: number) => api.delete(`/recipe-adjustments/${id}`)

// ---- Darbo užmokestis (DU) ----
export type Workshop = 'sakociai' | 'kulinarija'
export type WorkStage = 'eggs' | 'mixing' | 'baking' | 'packing' | 'barcoding' | 'other'
export interface Worker { id: number; name: string; position: string | null; workshop: Workshop; is_active: boolean }
export interface WorkOperation {
  id: number
  workshop: Workshop
  stage: WorkStage
  name: string
  pay_basis: 'hours' | 'qty'
  unit: 'val' | 'vnt' | 'kg' | 'm' | 't'
  norm_kg: number | null
  is_active: boolean
}
export interface WorkRate {
  id: number
  work_operation_id: number
  worker_id: number | null
  rate: number
  rate_2nd: number | null
  valid_from: string
  valid_to: string | null
  notes: string | null
  operation?: WorkOperation
  worker?: Worker | null
}
export interface WorkEntryDetails {
  buckets_full?: number
  partial_kg?: number
  eggs_count?: number
  mass_kg?: number
  egg_avg_g?: number
  mixes?: number
  kg_per_mix?: number
  start?: string
  end?: string
  break_min?: number
  units?: number
  document?: string
  destination?: string
  defect_kg?: number
  rate_2nd_applied?: number
  pcs?: number // iškepta vnt. (kepimo lapas)
}
export interface WorkEntry {
  id: number
  work_date: string
  worker_id: number
  work_operation_id: number
  production_product_id: number | null
  baking_position_id: number | null
  l_week_id: number | null
  shift: string | null
  qty: number | null
  hours: number | null
  details: WorkEntryDetails | null
  rate_applied: number | null
  amount: number | null
  is_locked: boolean
  notes: string | null
  warnings: string[]
  worker?: Worker
  operation?: WorkOperation
  production_product?: ProductionProduct | null
  baking_position?: BakingPosition | null
  l_week?: LWeek | null
}
/** Šakočių kepimo pozicija: rūšis + svoris; įkainis iš susieto darbo. */
export interface BakingPosition {
  id: number
  production_product_id: number
  work_operation_id: number
  name: string
  unit_kg: number | null
  sort_order: number
  is_active: boolean
  production_product?: ProductionProduct
  operation?: WorkOperation
}
export interface BakingSheetInput {
  work_date: string
  worker_id: number
  shift: string
  notes: string | null
  replace_ids: number[]
  lines: { id?: number; baking_position_id: number; pcs: number; qty: number | null; defect_kg: number | null }[]
}
export interface WorkSummaryRow {
  worker: { id: number; name: string; position: string | null; workshop: Workshop }
  hours: number
  amount: number
  entries: number
  unapproved: number
  warnings: number
  operations: { name: string; unit: string; basis: 'hours' | 'qty'; qty: number; hours: number; amount: number }[]
}
export const getWorkers = () => api.get<Worker[]>('/workers')
export const saveWorker = (data: Omit<Worker, 'id'>, id?: number) => (id ? api.put<Worker>(`/workers/${id}`, data) : api.post<Worker>('/workers', data))
export const deleteWorker = (id: number) => api.delete(`/workers/${id}`)
export const getWorkOperations = () => api.get<WorkOperation[]>('/work-operations')
export const saveWorkOperation = (data: Omit<WorkOperation, 'id'>, id?: number) =>
  (id ? api.put<WorkOperation>(`/work-operations/${id}`, data) : api.post<WorkOperation>('/work-operations', data))
export const deleteWorkOperation = (id: number) => api.delete(`/work-operations/${id}`)
export const getWorkRates = () => api.get<WorkRate[]>('/work-rates')
export const saveWorkRate = (data: Omit<WorkRate, 'id' | 'operation' | 'worker'>, id?: number) =>
  (id ? api.put<WorkRate>(`/work-rates/${id}`, data) : api.post<WorkRate>('/work-rates', data))
export const deleteWorkRate = (id: number) => api.delete(`/work-rates/${id}`)
export const getWorkEntries = (params: { from?: string; to?: string; worker_id?: number; workshop?: Workshop }) =>
  api.get<WorkEntry[]>('/work-entries', { params })
export const saveWorkEntry = (data: object, id?: number) => (id ? api.put<WorkEntry>(`/work-entries/${id}`, data) : api.post<WorkEntry>('/work-entries', data))
export const saveBakingSheet = (data: BakingSheetInput) => api.post<WorkEntry[]>('/work-entries/baking-sheet', data)
export const getBakingPositions = () => api.get<BakingPosition[]>('/baking-positions')
export const saveBakingPosition = (data: Pick<BakingPosition, 'production_product_id' | 'work_operation_id' | 'name' | 'unit_kg' | 'is_active'>, id?: number) =>
  (id ? api.put<BakingPosition>(`/baking-positions/${id}`, data) : api.post<BakingPosition>('/baking-positions', data))
export const deleteBakingPosition = (id: number) => api.delete(`/baking-positions/${id}`)
export const lockWorkEntry = (id: number) => api.post<WorkEntry>(`/work-entries/${id}/lock`)
export const deleteWorkEntry = (id: number) => api.delete(`/work-entries/${id}`)
export const approveWorkPeriod = (data: { from: string; to: string; workshop?: Workshop }) =>
  api.post<{ approved: number; skipped: number }>('/work-entries/approve-period', data)
export const getWorkSummary = (params: { from: string; to: string; workshop?: Workshop }) =>
  api.get<WorkSummaryRow[]>('/work-summary', { params })

// ---- Automobilių kelionės lapai ----
export interface Vehicle {
  id: number
  make: string
  plate: string
  fuel_type: string
  fuel_norm_l100: number
  /** žiemos norma (gruodis–vasaris) */
  fuel_norm_winter_l100: number | null
  initial_odometer: number
  initial_fuel_l: number
  default_driver: string | null
  is_active: boolean
  notes: string | null
  trip_sheets_count?: number
}
export type VehicleInput = Omit<Vehicle, 'id' | 'trip_sheets_count'>
export interface TripSheet {
  id: number
  vehicle_id: number
  vehicle?: Vehicle
  trip_date: string
  driver: string
  route: string
  purpose: string
  odometer_start: number
  odometer_end: number
  km: number
  fuel_norm_l100: number
  fuel_start_l: number
  fuel_bought_l: number
  fuel_doc: string | null
  fuel_used_l: number
  fuel_end_l: number
  notes: string | null
  is_locked: boolean
  warnings?: string[]
}
export interface TripSheetInput {
  vehicle_id: number
  trip_date: string
  driver: string
  route: string
  purpose: string
  odometer_start: number
  odometer_end: number
  fuel_norm_l100: number
  fuel_bought_l: number
  fuel_doc: string | null
  notes: string | null
}
export interface TripDefaults { has_previous: boolean; odometer_start: number; fuel_start_l: number; fuel_norm_l100: number; winter?: boolean; driver: string | null }
export interface FuelBalanceRow {
  vehicle: Pick<Vehicle, 'id' | 'make' | 'plate' | 'fuel_type' | 'fuel_norm_l100'>
  sheets: number
  drivers: string[]
  odometer_start: number
  odometer_end: number
  km: number
  fuel_start_l: number
  fuel_bought_l: number
  fuel_used_l: number
  fuel_end_l: number
  unlocked: number
}
export const getVehicles = () => api.get<Vehicle[]>('/vehicles')
export const saveVehicle = (data: VehicleInput, id?: number) => (id ? api.put<Vehicle>(`/vehicles/${id}`, data) : api.post<Vehicle>('/vehicles', data))
export const deleteVehicle = (id: number) => api.delete(`/vehicles/${id}`)
export const getTripSheets = (params: { from: string; to: string; vehicle_id?: number }) => api.get<TripSheet[]>('/trip-sheets', { params })
export const getTripDefaults = (params: { vehicle_id: number; date: string; id?: number }) => api.get<TripDefaults>('/trip-sheets/defaults', { params })
export const saveTripSheet = (data: TripSheetInput, id?: number) => (id ? api.put<TripSheet>(`/trip-sheets/${id}`, data) : api.post<TripSheet>('/trip-sheets', data))
export const lockTripSheet = (id: number) => api.post<TripSheet>(`/trip-sheets/${id}/lock`)
export const deleteTripSheet = (id: number) => api.delete(`/trip-sheets/${id}`)
export const getFuelBalance = (params: { from: string; to: string }) => api.get<FuelBalanceRow[]>('/trip-sheets/balance', { params })

// ---------- Eksportas į „Pragma 3.2“ ----------
export interface PragmaLine {
  kind: 'material' | 'packaging'
  batch_id: number
  batch_number: string
  date: string
  supplier: string
  invoice: string
  name: string | null
  code: string | null
  item_id: number
  qty: number
  unit: string
  price: number | null
  /** Pragmos mato koeficientas (null - matas sutampa) */
  factor?: number | null
  locked?: boolean
}
export interface PragmaDoc {
  supplier: string
  company_code: string | null
  /** manual - įvestas ranka; pragma - rastas Pragmos įmonių sąraše; ambiguous - keli skirtingi kodai */
  code_source?: 'manual' | 'pragma' | 'ambiguous' | null
  correspondence?: string | null
  invoice: string
  date: string
  lines: PragmaLine[]
  warnings: string[]
  net: number
}
export interface PragmaPurchases { documents: PragmaDoc[]; skipped: (PragmaLine & { reason: string })[] }
export interface SupplierCode { id: number | null; name: string; company_code: string | null; correspondence?: string | null; pragma_code?: string | null; pragma_match?: string | null }
export interface CompanyMatch { code: string | null; source: 'manual' | 'pragma' | 'ambiguous' | null; matched: string | null }
export interface CompaniesInfo { total: number; with_code: number; customers?: number; updated_at: string | null; added?: number; updated?: number }
export interface CompanyRow { id: number; short_name: string; name: string | null; company_code: string | null; vat_code: string | null; country: string | null; is_customer: boolean }
export interface CompanyImportRow { short_name: string; name: string | null; company_code: string | null; vat_code?: string | null; country?: string | null }
export interface PragmaProduct {
  id: number; code: string; name: string; group_name: string | null; unit: 'kg' | 'vnt' | null; period: string | null
  qty: number | null; avg_price_vat: number | null; sum_vat: number | null; sum_novat: number | null
}
export interface PragmaProductsData { products: PragmaProduct[]; packed: { id: number; name: string; pragma_code: string | null; is_active: boolean }[] }
export type PragmaProductInput = Omit<PragmaProduct, 'id' | 'period'>
export const getPragmaPurchases = (params: { from: string; to: string; packaging?: 0 | 1 }) => api.get<PragmaPurchases>('/pragma/purchases', { params })
export const getSuppliers = () => api.get<SupplierCode[]>('/pragma/suppliers')
export const saveSupplier = (data: { name: string; company_code?: string | null; correspondence?: string | null }) => api.put<SupplierCode>('/pragma/suppliers', data)
export const getCompaniesInfo = () => api.get<CompaniesInfo>('/pragma/companies')
export const importCompanies = (rows: CompanyImportRow[], opts: { replace?: boolean; merge?: boolean; customers?: boolean }) =>
  api.post<CompaniesInfo>('/pragma/companies/import', { rows, ...opts })
export const searchCompanies = (q: string, customers: boolean) => api.get<CompanyRow[]>('/pragma/companies/search', { params: { q, customers: customers ? 1 : 0 } })
export const getPragmaProducts = () => api.get<PragmaProductsData>('/pragma/products')
export const importPragmaProducts = (rows: PragmaProductInput[], period: string | null) => api.post<PragmaProductsData>('/pragma/products/import', { rows, period })
export const matchCompanies = (names: string[]) => api.post<Record<string, CompanyMatch>>('/pragma/companies/match', { names })
export const setBatchPrice = (data: { kind: 'material' | 'packaging'; batch_id: number; unit_cost_eur: number | null }) => api.put('/pragma/price', data)

// ---------- Tarpinis sandėlis (BLS) ----------
export interface IntermediateBalanceRow {
  shop_id: number
  shop: string | null
  packed_product_id: number
  product: string | null
  shipped_units: number
  shipped_kg: number
  distributed_units: number
  distributed_kg: number
  balance_units: number
  balance_kg: number
  last_in: string | null
  last_out: string | null
}
export interface IntermediateDistribution {
  id: number
  distribution_date: string
  shop_id: number
  destination: string
  packed_product_id: number
  qty_units: number | null
  qty_kg: number | null
  document_number: string | null
  notes: string | null
  is_locked: boolean
  shop?: Shop
  packed_product?: PackedProduct
}
export interface IntermediateDistributionInput {
  distribution_date: string
  shop_id: number
  destination: string
  packed_product_id: number
  qty_kg: number
  qty_units: number | null
  document_number: string | null
  notes: string | null
}
export const getIntermediateBalance = () => api.get<IntermediateBalanceRow[]>('/intermediate/balance')
export const getIntermediateDistributions = (params: { from?: string; to?: string }) => api.get<IntermediateDistribution[]>('/intermediate/distributions', { params })
export const saveIntermediateDistribution = (data: IntermediateDistributionInput) => api.post<IntermediateDistribution>('/intermediate/distributions', data)
export const lockIntermediateDistribution = (id: number) => api.post<IntermediateDistribution>(`/intermediate/distributions/${id}/lock`)
export const deleteIntermediateDistribution = (id: number) => api.delete(`/intermediate/distributions/${id}`)

// ---------- Maisto saugos (RVASVT) žurnalai ----------
export type JournalKind = 'temperature' | 'checklist' | 'log'
export interface JournalField { key: string; label: string; type: 'text' | 'number' | 'select'; options?: string[]; default?: string }
export interface JournalItem { id: number; journal_id: number; section: string | null; name: string; frequency: string | null; qty: number | null; sort_order: number }
export interface Journal {
  id: number
  code: string
  name: string
  cech: 'sakociai' | 'kulinarija'
  procedure: string
  kind: JournalKind
  frequency: string | null
  location: string | null
  temp_min: number | null
  temp_max: number | null
  humidity_max: number | null
  records_humidity?: boolean
  fields: JournalField[] | null
  results: string[] | null
  notes: string | null
  is_active: boolean
  items: JournalItem[]
  period_entries: number
  period_deviations: number
  last_entry_date: string | null
  /** pirmo elektroninio įrašo data (nuo jos skaičiuojamos neužpildytos dienos) */
  first_entry_date?: string | null
  today_entries?: number
}
export interface JournalEntry {
  id: number
  journal_id: number
  entry_date: string
  entry_time: string | null
  journal_item_id: number | null
  temperature: number | null
  humidity: number | null
  result: string | null
  qty: number | null
  data: Record<string, string | null> | null
  responsible: string | null
  notes: string | null
  is_deviation: boolean
  is_locked: boolean
  journal?: Pick<Journal, 'id' | 'code' | 'name' | 'cech' | 'kind' | 'temp_min' | 'temp_max' | 'humidity_max'>
  item?: Pick<JournalItem, 'id' | 'section' | 'name' | 'qty'> | null
}
export interface JournalEntryInput {
  journal_id: number
  entry_date: string
  entry_time?: string | null
  temperature?: number | null
  humidity?: number | null
  result?: string | null
  data?: Record<string, string> | null
  responsible: string
  notes?: string | null
  items?: { journal_item_id: number; result?: string | null; qty?: number | null; notes?: string | null }[]
}
export interface StorageCondition { id: number; product_group: string; temperature: string | null; humidity: string | null; other: string | null }
export const getJournals = (params: { from: string; to: string }) => api.get<Journal[]>('/journals', { params })
export const updateJournal = (id: number, data: Partial<Pick<Journal, 'name' | 'frequency' | 'location' | 'temp_min' | 'temp_max' | 'humidity_max' | 'records_humidity' | 'notes' | 'is_active'>>) => api.put<Journal>(`/journals/${id}`, data)
export const addJournalItem = (journalId: number, data: { section: string | null; name: string; frequency: string | null; qty: number | null }) => api.post<JournalItem>(`/journals/${journalId}/items`, data)
export const updateJournalItem = (id: number, data: Partial<Pick<JournalItem, 'section' | 'name' | 'frequency' | 'qty'>>) => api.put<JournalItem>(`/journal-items/${id}`, data)
export const deleteJournalItem = (id: number) => api.delete(`/journal-items/${id}`)
export const getJournalEntries = (params: { journal_id?: number; cech?: string; from?: string; to?: string; item_id?: number; responsible?: string; deviations?: 0 | 1; q?: string }) =>
  api.get<JournalEntry[]>('/journal-entries', { params })
export const saveJournalEntry = (data: JournalEntryInput) => api.post<JournalEntry[]>('/journal-entries', data)
export const lockJournalEntry = (id: number) => api.post<JournalEntry>(`/journal-entries/${id}/lock`)
export const deleteJournalEntry = (id: number) => api.delete(`/journal-entries/${id}`)
export const getStorageConditions = () => api.get<StorageCondition[]>('/storage-conditions')

// ---- Pirkimo sąskaitos (skenavimas, atpažinimas, patvirtinimas -> partijos) ----
export type InvoiceLineKind = 'material' | 'packaging' | 'service' | 'other'
export interface PurchaseInvoiceLine {
  id?: number
  kind: InvoiceLineKind
  raw_material_id: number | null
  packaging_material_id: number | null
  supplier_item_code: string | null
  description: string
  qty: number
  unit: string | null
  /** kiekis sistemos matu (žaliavoms - kg) */
  qty_stock: number | null
  unit_price: number | null
  discount_pct: number | null
  line_net: number
  vat_rate: number
  batch_number: string | null
  expiry_date: string | null
  warehouse_id: number | null
  material_batch_id?: number | null
  packaging_batch_id?: number | null
  raw_material?: { id: number; name: string } | null
  packaging_material?: { id: number; name: string; unit: string } | null
}
export interface PurchaseInvoice {
  id: number
  supplier_name: string
  supplier_code: string | null
  supplier_vat: string | null
  number: string
  invoice_date: string
  due_date: string | null
  currency: string
  net: number
  vat: number
  gross: number
  status: 'draft' | 'confirmed'
  source: 'manual' | 'scan' | 'import'
  file_name: string | null
  file_mime: string | null
  has_file: boolean
  ocr_text?: string | null
  notes: string | null
  is_locked: boolean
  lines_count?: number
  lines?: PurchaseInvoiceLine[]
}
export type PurchaseInvoiceInput = Omit<PurchaseInvoice, 'id' | 'status' | 'source' | 'file_name' | 'file_mime' | 'has_file' | 'is_locked' | 'lines_count' | 'lines' | 'currency'> & {
  currency?: string; source?: 'manual' | 'scan'; lines: PurchaseInvoiceLine[]
}
export interface InvoiceSupplierSummary { supplier_name: string; invoices: number; net: number; vat: number; gross: number; drafts: number }

export const getPurchaseInvoices = (params: { from?: string; to?: string; status?: string; q?: string }) =>
  api.get<PurchaseInvoice[]>('/purchase-invoices', { params })
export const getPurchaseInvoice = (id: number) => api.get<PurchaseInvoice>(`/purchase-invoices/${id}`)
export const getInvoiceSummary = (from: string, to: string) => api.get<InvoiceSupplierSummary[]>('/purchase-invoices/summary', { params: { from, to } })
export const lookupInvoiceSupplier = (params: { code?: string; name?: string }) =>
  api.get<{ code: string | null; name: string | null; vat: string | null }>('/purchase-invoices/supplier', { params })
/** Sąskaita su failu (multipart): duomenys JSON lauke „data“. */
export function savePurchaseInvoice(data: Partial<PurchaseInvoiceInput>, file?: Blob | null, fileName?: string, id?: number) {
  const fd = new FormData()
  fd.append('data', JSON.stringify(data))
  if (file) fd.append('file', file, fileName ?? 'saskaita.jpg')
  return api.post<PurchaseInvoice>(id ? `/purchase-invoices/${id}` : '/purchase-invoices', fd)
}
export const getPurchaseInvoiceFile = (id: number) => api.get<Blob>(`/purchase-invoices/${id}/file`, { responseType: 'blob' })
export const confirmPurchaseInvoice = (id: number) => api.post<PurchaseInvoice>(`/purchase-invoices/${id}/confirm`)
export const unconfirmPurchaseInvoice = (id: number) => api.post<PurchaseInvoice>(`/purchase-invoices/${id}/unconfirm`)
export const lockPurchaseInvoice = (id: number) => api.post<PurchaseInvoice>(`/purchase-invoices/${id}/lock`)
export const deletePurchaseInvoice = (id: number) => api.delete(`/purchase-invoices/${id}`)

// ---- Kiaušinių apskaita (mušimas: sveiki kiaušiniai vnt. -> masė kg) ----
export interface EggBatchRow { id: number; batch_number: string; received_date: string; expiry_date: string; supplier: string | null; qty: number; balance: number; unit_cost_eur: number | null; usable: boolean; weighed_mass_kg?: number | null; egg_kg?: number }
export interface EggStock {
  whole: { material: { id: number; name: string; unit: string }; batches: EggBatchRow[] }
  mass: { material: { id: number; name: string; unit: string }; batches: EggBatchRow[] }
  bucket_kg: number
  egg_kg_default?: number
  payroll_operation: { id: number; name: string; unit: string } | null
}
export interface EggBreaking {
  id: number; number: string; break_date: string; worker_id: number | null; worker?: { id: number; name: string } | null
  eggs_count: number; buckets_full: number; bucket_kg: number; extra_kg: number; mass_kg: number; expected_mass_kg?: number | null; shells_kg: number | null
  avg_egg_g: number | null; cost_eur: number | null; mass_batch_id: number | null; work_entry_id: number | null; notes: string | null; is_locked: boolean
  sources: { id: number; material_batch_id: number; qty: number; batch?: { id: number; batch_number: string; supplier: string | null; expiry_date: string } }[]
  mass_batch?: { id: number; batch_number: string; expiry_date: string } | null
}
export interface EggBreakingInput {
  break_date: string; worker_id: number | null; eggs_count: number; buckets_full: number; bucket_kg: number; extra_kg: number
  shells_kg: number | null; expiry_date?: string | null; notes: string | null; payroll: boolean; sources?: { material_batch_id: number; qty: number }[]
}
export const getEggStock = (date?: string) => api.get<EggStock>('/eggs/stock', { params: { date } })
export const getEggBreakings = (params: { from?: string; to?: string }) => api.get<EggBreaking[]>('/eggs/breakings', { params })
export const saveEggBreaking = (data: EggBreakingInput) => api.post<EggBreaking>('/eggs/breakings', data)
export const lockEggBreaking = (id: number) => api.post<EggBreaking>(`/eggs/breakings/${id}/lock`)
export const deleteEggBreaking = (id: number) => api.delete(`/eggs/breakings/${id}`)

// ---- Darbuotojų pirkimai ----
export type ReceiptLineKind = 'material' | 'product' | 'other'
export interface EmployeeReceiptLine {
  id?: number; kind: ReceiptLineKind; raw_material_id: number | null; packed_product_id: number | null; warehouse_id: number | null
  description: string; qty: number; unit: string; price_eur: number; amount_eur?: number
  stock?: { outflow_id?: number; movement_id?: number; batch?: string; qty?: number; units?: number; kg?: number }[] | null
}
export interface EmployeeReceipt {
  id: number; number: string; receipt_date: string; worker_id: number; worker?: { id: number; name: string }
  issued_by: string; payment_method: 'salary' | 'cash'; paid_at: string | null; total_eur: number
  status: 'active' | 'annulled'; annulled_at: string | null; annul_reason: string | null; notes: string | null; is_locked: boolean
  lines: EmployeeReceiptLine[]
}
export interface SaleCatalogItem {
  kind: 'material' | 'product'; id: number; name: string; unit: string; price: number | null; price_id: number | null
  stock?: number; cost?: number | null; unit_kg?: number | null; stock_units?: number; stock_kg?: number
}
export interface EmployeeSummaryRow { worker_id: number; worker: string; salary: number; cash: number; cash_unpaid: number; total: number; receipts: number; unlocked_salary: number }
export const getEmployeeReceipts = (params: { from?: string; to?: string; worker_id?: number; method?: string; status?: string }) =>
  api.get<EmployeeReceipt[]>('/employee-receipts', { params })
export const getSaleCatalog = () => api.get<{ materials: SaleCatalogItem[]; products: SaleCatalogItem[]; next_number: string }>('/employee-receipts/catalog')
export const saveEmployeeReceipt = (data: { receipt_date: string; worker_id: number; issued_by: string; payment_method: 'salary' | 'cash'; notes: string | null; lines: EmployeeReceiptLine[] }) =>
  api.post<EmployeeReceipt>('/employee-receipts', data)
export const annulEmployeeReceipt = (id: number, reason: string) => api.post<EmployeeReceipt>(`/employee-receipts/${id}/annul`, { reason })
export const markReceiptPaid = (id: number) => api.post<EmployeeReceipt>(`/employee-receipts/${id}/paid`)
export const lockEmployeeReceipt = (id: number) => api.post<EmployeeReceipt>(`/employee-receipts/${id}/lock`)
export const lockReceiptPeriod = (from: string, to: string) => api.post<{ locked: number }>('/employee-receipts/lock-period', { from, to })
export const getEmployeeSummary = (from: string, to: string) => api.get<EmployeeSummaryRow[]>('/employee-receipts/summary', { params: { from, to } })
export const saveEmployeePrice = (data: { kind: 'material' | 'product'; raw_material_id?: number; packed_product_id?: number; unit: string; price_eur: number | null }) =>
  api.post('/employee-prices', data)

// ---- Restorano pardavimai ----
export interface RestaurantLine {
  id: number; presta_code: string | null; presta_name: string; qty: number; unit: string; workshop: 'sakociai' | 'kulinarija' | null
  packed_product_id: number | null; packed_product?: { id: number; name: string } | null
  stock?: { movement_id: number; l_week_id: number; warehouse_id: number; units: number; kg: number }[] | null
  stock_units?: number | null; stock_kg?: number | null
}
export interface RestaurantPeriod {
  id: number; period: string; doc_date: string; doc_number: string; source_name: string | null; imported_at: string | null
  status: 'draft' | 'posted'; posted_at: string | null; warehouse_id: number | null; notes: string | null; lines_count?: number; lines?: RestaurantLine[]
}
export const getRestaurantPeriods = () => api.get<RestaurantPeriod[]>('/restaurant')
export const getRestaurantPeriod = (period: string) => api.get<RestaurantPeriod>(`/restaurant/${period}`)
export const getRestaurantProducts = () => api.get<{ id: number; name: string }[]>('/restaurant/products')
export const importRestaurant = (data: { period: string; doc_date?: string; source_name?: string; rows: { code: string | null; name: string; qty: number; unit: string }[] }) =>
  api.post<RestaurantPeriod>('/restaurant/import', data)
export const mapRestaurantLine = (id: number, data: { workshop: string; packed_product_id: number | null; qty?: number }) => api.post<RestaurantPeriod>(`/restaurant/lines/${id}`, data)
export const postRestaurant = (period: string, warehouse_id: number | null) => api.post<RestaurantPeriod>(`/restaurant/${period}/post`, { warehouse_id })
export const unpostRestaurant = (period: string) => api.post<RestaurantPeriod>(`/restaurant/${period}/unpost`)
export const deleteRestaurant = (period: string) => api.delete(`/restaurant/${period}`)

// ---- BLS: likučių patikra ir pristatymo planas ----
export interface BlsPlanRow {
  shop_id: number; shop: string | null; packed_product_id: number; product: string | null; calc_kg: number
  check_date: string | null; check_kg: number | null; check_units: number | null; diff_kg: number | null
  target_kg: number | null; suggest_kg: number | null; suggest_units: number | null; unit_kg: number | null
}
export const getBlsPlan = () => api.get<BlsPlanRow[]>('/intermediate/plan')
export const saveBlsCheck = (data: { check_date: string; shop_id: number; rows: { packed_product_id: number; qty_kg: number | null; qty_units?: number | null }[] }) =>
  api.post<{ saved: number }>('/intermediate/checks', data)
export const saveBlsTarget = (data: { shop_id: number; packed_product_id: number; target_kg: number | null }) => api.post('/intermediate/targets', data)
