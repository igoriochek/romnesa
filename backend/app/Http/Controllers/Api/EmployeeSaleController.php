<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\EmployeePrice;
use App\Models\EmployeeReceipt;
use App\Models\EmployeeReceiptLine;
use App\Models\MaterialBatch;
use App\Models\MaterialOutflow;
use App\Models\PackedProduct;
use App\Models\ProductMovement;
use App\Models\RawMaterial;
use App\Models\Worker;
use App\Services\CostService;
use App\Services\MaterialStockService;
use App\Services\ProductStockService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Darbuotojų pirkimai (aprašas „Romnesa_darbuotoju_pirkimai_IT“): prekių išdavimo iš sandėlio kvitas,
 * atsiskaitymas iš darbo užmokesčio arba sandėlio kasoje, automatinis nurašymas iš sandėlių
 * (žaliavos – FIFO iš partijų, produkcija – seniausia L savaitė), anuliavimas atkuriant likučius,
 * mėnesio suvestinė darbo užmokesčio apskaitai. Judėjimo tipas – „Pardavimas darbuotojui“.
 */
class EmployeeSaleController extends Controller
{
    public function __construct(private MaterialStockService $materials, private ProductStockService $products, private CostService $cost)
    {
    }

    public function index(Request $request)
    {
        $d = $request->validate(['from' => 'nullable|date', 'to' => 'nullable|date', 'worker_id' => 'nullable|integer', 'method' => 'nullable|in:salary,cash', 'status' => 'nullable|in:active,annulled']);

        return EmployeeReceipt::with(['worker:id,name', 'lines'])
            ->when($d['from'] ?? null, fn ($q, $v) => $q->where('receipt_date', '>=', $v))
            ->when($d['to'] ?? null, fn ($q, $v) => $q->where('receipt_date', '<=', $v))
            ->when($d['worker_id'] ?? null, fn ($q, $v) => $q->where('worker_id', $v))
            ->when($d['method'] ?? null, fn ($q, $v) => $q->where('payment_method', $v))
            ->when($d['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->orderByDesc('receipt_date')->orderByDesc('id')->limit(2000)->get();
    }

    /** Prekių pasirinkimas kvitui: žaliavos ir produkcija su likučiais ir darbuotojų kainomis. */
    public function catalog()
    {
        $prices = EmployeePrice::all();
        $priceOf = fn (string $kind, int $id) => $prices->first(fn ($p) => $p->kind === $kind && ($kind === 'material' ? $p->raw_material_id : $p->packed_product_id) === $id);
        $mat = RawMaterial::where('is_active', true)->where('requires_batch', true)->orderBy('sort_order')->orderBy('name')->get()->map(function ($m) use ($priceOf) {
            $bal = 0.0;
            foreach ($this->materials->eligibleBatches($m->id, today('Europe/Vilnius')->toDateString()) as $b) {
                $bal += $this->materials->batchBalance($b);
            }
            $p = $priceOf('material', $m->id);

            return ['kind' => 'material', 'id' => $m->id, 'name' => $m->name, 'unit' => $m->unit ?: 'kg', 'stock' => round($bal, 3),
                'price' => $p?->price_eur, 'price_id' => $p?->id, 'cost' => $this->cost->referencePrice($m->id, today('Europe/Vilnius')->toDateString())];
        });
        $totals = $this->products->totalsByProduct();
        $prod = PackedProduct::where('is_active', true)->orderBy('sort_order')->orderBy('name')->get()->map(function ($p) use ($priceOf, $totals) {
            $pr = $priceOf('product', $p->id);

            return ['kind' => 'product', 'id' => $p->id, 'name' => $p->name, 'unit' => $pr?->unit ?? 'vnt', 'unit_kg' => $p->unitKg(),
                'stock_units' => $totals[$p->id]['units'] ?? 0, 'stock_kg' => $totals[$p->id]['kg'] ?? 0, 'price' => $pr?->price_eur, 'price_id' => $pr?->id];
        });

        return ['materials' => $mat, 'products' => $prod, 'next_number' => $this->nextNumber()];
    }

    private function nextNumber(): string
    {
        $max = (int) EmployeeReceipt::max(DB::raw('CAST(number AS UNSIGNED)'));

        return str_pad((string) ($max + 1), 4, '0', STR_PAD_LEFT);
    }

    public function store(Request $request)
    {
        $d = $request->validate([
            'receipt_date' => 'required|date|before_or_equal:'.today('Europe/Vilnius')->toDateString(),
            'worker_id' => 'required|exists:workers,id',
            'issued_by' => 'required|string|max:100',
            'payment_method' => 'required|in:salary,cash',
            'notes' => 'nullable|string|max:255',
            'lines' => 'required|array|min:1|max:50',
            'lines.*.kind' => 'required|in:material,product,other',
            'lines.*.raw_material_id' => 'nullable|required_if:lines.*.kind,material|exists:raw_materials,id',
            'lines.*.packed_product_id' => 'nullable|required_if:lines.*.kind,product|exists:packed_products,id',
            'lines.*.warehouse_id' => 'nullable|exists:warehouses,id',
            'lines.*.description' => 'nullable|string|max:200',
            'lines.*.qty' => 'required|numeric|gt:0|max:100000',
            'lines.*.unit' => 'required|in:vnt,kg,l,m',
            'lines.*.price_eur' => 'required|numeric|min:0|max:100000',
        ], ['receipt_date.before_or_equal' => 'Kvito data negali būti ateityje.', 'lines.required' => 'Pridėkite bent vieną prekę.']);

        $r = DB::transaction(function () use ($d, $request) {
            $userId = $request->user()?->id;
            $worker = Worker::findOrFail($d['worker_id']);
            $r = EmployeeReceipt::create([
                'number' => $this->nextNumber(), 'receipt_date' => $d['receipt_date'], 'worker_id' => $worker->id,
                'issued_by' => trim($d['issued_by']), 'payment_method' => $d['payment_method'],
                'paid_at' => $d['payment_method'] === 'cash' ? $d['receipt_date'] : null,
                'notes' => $d['notes'] ?? null, 'created_by_id' => $userId,
            ]);
            $total = 0.0;
            foreach ($d['lines'] as $k => $l) {
                $n = $k + 1;
                $qty = round((float) $l['qty'], 3);
                $amount = round($qty * (float) $l['price_eur'], 2);
                $total += $amount;
                $stock = [];
                $desc = trim((string) ($l['description'] ?? ''));
                if ($l['kind'] === 'material') {
                    $m = RawMaterial::findOrFail($l['raw_material_id']);
                    $desc = $desc ?: $m->name;
                    foreach ($this->materials->allocateFifo($m->id, $qty, $d['receipt_date']) as $a) {
                        if ($a['batch_id'] === null) {
                            throw ValidationException::withMessages(['lines' => "{$n} eil.: nepakanka „{$m->name}“ likučio sandėlyje (trūksta ".rtrim(rtrim(number_format($a['qty_kg'], 3, '.', ''), '0'), '.')." {$m->unit})."]);
                        }
                        $o = MaterialOutflow::create([
                            'outflow_date' => $d['receipt_date'], 'material_batch_id' => $a['batch_id'], 'qty_kg' => $a['qty_kg'],
                            'outflow_type' => 'employee_sale', 'destination' => "Darbuotojas {$worker->name}",
                            'document_number' => "Kvitas {$r->number}", 'created_by_id' => $userId,
                        ]);
                        $stock[] = ['outflow_id' => $o->id, 'batch_id' => $a['batch_id'], 'batch' => MaterialBatch::find($a['batch_id'])?->batch_number, 'qty' => $a['qty_kg']];
                    }
                } elseif ($l['kind'] === 'product') {
                    $p = PackedProduct::findOrFail($l['packed_product_id']);
                    $desc = $desc ?: $p->name;
                    $unitKg = $p->unitKg();
                    $units = $l['unit'] === 'vnt' ? (int) round($qty) : 0;
                    $plan = $this->products->allocate($p->id, $units, $l['unit'] === 'kg' ? $qty : 0, $l['warehouse_id'] ?? null, $unitKg);
                    if ($plan['short_units'] > 0 || $plan['short_kg'] > 0.0005) {
                        $short = $units > 0 ? "{$plan['short_units']} vnt." : "{$plan['short_kg']} kg";
                        throw ValidationException::withMessages(['lines' => "{$n} eil.: nepakanka „{$p->name}“ likučio sandėlyje (trūksta {$short})."]);
                    }
                    foreach ($plan['rows'] as $a) {
                        $mv = ProductMovement::create([
                            'movement_date' => $d['receipt_date'], 'movement_type' => 'employee_sale', 'l_week_id' => $a['l_week_id'],
                            'packed_product_id' => $p->id, 'qty_units' => $a['units'], 'qty_kg' => $a['kg'], 'warehouse_from_id' => $a['warehouse_id'],
                            'document_number' => "Kvitas {$r->number}", 'notes' => "Pardavimas darbuotojui: {$worker->name}", 'created_by_id' => $userId,
                        ]);
                        $stock[] = ['movement_id' => $mv->id, 'l_week_id' => $a['l_week_id'], 'warehouse_id' => $a['warehouse_id'], 'units' => $a['units'], 'kg' => $a['kg']];
                    }
                } elseif ($desc === '') {
                    throw ValidationException::withMessages(['lines' => "{$n} eil.: įveskite prekės pavadinimą."]);
                }
                EmployeeReceiptLine::create([
                    'employee_receipt_id' => $r->id, 'kind' => $l['kind'], 'raw_material_id' => $l['kind'] === 'material' ? $l['raw_material_id'] : null,
                    'packed_product_id' => $l['kind'] === 'product' ? $l['packed_product_id'] : null, 'warehouse_id' => $l['warehouse_id'] ?? null,
                    'description' => mb_substr($desc, 0, 200), 'qty' => $qty, 'unit' => $l['unit'], 'price_eur' => $l['price_eur'],
                    'amount_eur' => $amount, 'stock' => $stock ?: null,
                ]);
            }
            $r->update(['total_eur' => round($total, 2)]);

            return $r;
        });

        return response()->json($r->load(['worker:id,name', 'lines']), 201);
    }

    /** Klaidingo kvito anuliavimas: atkuriami sandėlio likučiai, kvitas lieka istorijai. */
    public function annul(Request $request, int $id)
    {
        $d = $request->validate(['reason' => 'required|string|max:255'], ['reason.required' => 'Nurodykite anuliavimo priežastį.']);
        $r = EmployeeReceipt::with('lines')->findOrFail($id);
        if ($r->status === 'annulled') {
            return response()->json(['message' => 'Kvitas jau anuliuotas.'], 422);
        }
        if ($r->is_locked) {
            return response()->json(['message' => 'Kvitas įtrauktas į darbo užmokesčio suvestinę (įspajamotas) – pirma atrakinkite.'], 423);
        }
        DB::transaction(function () use ($r, $d) {
            foreach ($r->lines as $l) {
                foreach ($l->stock ?? [] as $s) {
                    if (! empty($s['outflow_id'])) {
                        MaterialOutflow::whereKey($s['outflow_id'])->get()->each->delete();
                    }
                    if (! empty($s['movement_id'])) {
                        ProductMovement::whereKey($s['movement_id'])->get()->each->delete();
                    }
                }
            }
            $r->update(['status' => 'annulled', 'annulled_at' => now(), 'annul_reason' => $d['reason']]);
        });

        return $r->fresh(['worker:id,name', 'lines']);
    }

    /** Sumokėta kasoje (pažymėjimas / atšaukimas). Atsiskaitymas iš DU kasoje nežymimas – kontrolė nuo dvigubo atsiskaitymo. */
    public function markPaid(Request $request, int $id)
    {
        $r = EmployeeReceipt::findOrFail($id);
        if ($r->payment_method !== 'cash' || $r->status !== 'active') {
            return response()->json(['message' => 'Kasoje sumokėti galima tik aktyvų kvitą su atsiskaitymu kasoje.'], 422);
        }
        $r->update(['paid_at' => $r->paid_at ? null : ($request->input('date') ?: today('Europe/Vilnius')->toDateString())]);

        return $r->fresh(['worker:id,name', 'lines']);
    }

    public function lock(int $id)
    {
        return EmployeeReceipt::findOrFail($id)->toggleLock()->load(['worker:id,name', 'lines']);
    }

    /** Laikotarpio kvitai, atsiskaitomi iš DU, įspajamuojami (perduota darbo užmokesčio apskaitai). */
    public function lockPeriod(Request $request)
    {
        $d = $request->validate(['from' => 'required|date', 'to' => 'required|date|after_or_equal:from']);
        $rows = EmployeeReceipt::whereBetween('receipt_date', [$d['from'], $d['to']])->where('status', 'active')->where('is_locked', false)->get();
        foreach ($rows as $r) {
            $r->toggleLock();
        }

        return ['locked' => $rows->count()];
    }

    /** Mėnesio suvestinė: iš atlyginimo / kasoje / iš viso pagal darbuotoją. */
    public function summary(Request $request)
    {
        $d = $request->validate(['from' => 'required|date', 'to' => 'required|date']);

        return EmployeeReceipt::with('worker:id,name')->where('status', 'active')->whereBetween('receipt_date', [$d['from'], $d['to']])->get()
            ->groupBy('worker_id')->map(fn ($g) => [
                'worker_id' => $g->first()->worker_id, 'worker' => $g->first()->worker?->name,
                'salary' => round($g->where('payment_method', 'salary')->sum('total_eur'), 2),
                'cash' => round($g->where('payment_method', 'cash')->sum('total_eur'), 2),
                'cash_unpaid' => round($g->where('payment_method', 'cash')->whereNull('paid_at')->sum('total_eur'), 2),
                'total' => round($g->sum('total_eur'), 2), 'receipts' => $g->count(),
                'unlocked_salary' => $g->where('payment_method', 'salary')->where('is_locked', false)->count(),
            ])->sortBy('worker')->values();
    }

    // ---------- darbuotojų kainos ----------

    public function prices()
    {
        return EmployeePrice::orderBy('kind')->get();
    }

    public function savePrice(Request $request)
    {
        $d = $request->validate([
            'kind' => 'required|in:material,product',
            'raw_material_id' => 'nullable|required_if:kind,material|exists:raw_materials,id',
            'packed_product_id' => 'nullable|required_if:kind,product|exists:packed_products,id',
            'unit' => 'required|in:vnt,kg,l,m',
            'price_eur' => 'nullable|numeric|min:0|max:100000',
        ]);
        $q = EmployeePrice::where('kind', $d['kind'])->where($d['kind'] === 'material' ? 'raw_material_id' : 'packed_product_id', $d['kind'] === 'material' ? $d['raw_material_id'] : $d['packed_product_id']);
        if (! isset($d['price_eur']) || $d['price_eur'] === null) {
            $q->get()->each->delete();

            return response()->noContent();
        }
        $p = $q->first() ?? new EmployeePrice();
        $p->fill(['kind' => $d['kind'], 'raw_material_id' => $d['kind'] === 'material' ? $d['raw_material_id'] : null,
            'packed_product_id' => $d['kind'] === 'product' ? $d['packed_product_id'] : null, 'unit' => $d['unit'], 'price_eur' => $d['price_eur']])->save();

        return $p;
    }
}
