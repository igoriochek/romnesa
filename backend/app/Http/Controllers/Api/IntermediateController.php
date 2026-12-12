<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\IntermediateDistribution;
use App\Models\ProductMovement;
use App\Models\Shop;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Tarpinis sandėlis (BLS). „Romnesos“ sandėlio likutis sumažinamas vieną kartą - išvežimu (ship_out)
 * į tarpinį sandėlį su krovinio važtaraščiu. Paskirstymas iš BLS parduotuvėms registruojamas čia ir
 * mažina tik BLS likutį (gautos sąskaitos kiekio antrą kartą nenurašo).
 */
class IntermediateController extends Controller
{
    /** Tarpinio sandėlio likutis pagal fasuotą produktą, kg (BLS - kintamo svorio prekės): išvežta − paskirstyta. */
    public function balance(Request $request)
    {
        $shopIds = $this->shops($request);
        $shipped = ProductMovement::where('movement_type', 'ship_out')->whereIn('shop_id', $shopIds)
            ->groupBy('shop_id', 'packed_product_id')
            ->select('shop_id', 'packed_product_id', DB::raw('SUM(qty_units) as units'), DB::raw('SUM(qty_kg) as kg'), DB::raw('MAX(movement_date) as last_in'))
            ->get();
        $dist = IntermediateDistribution::whereIn('shop_id', $shopIds)
            ->groupBy('shop_id', 'packed_product_id')
            ->select('shop_id', 'packed_product_id', DB::raw('SUM(qty_units) as units'), DB::raw('SUM(qty_kg) as kg'), DB::raw('MAX(distribution_date) as last_out'))
            ->get()->keyBy(fn ($r) => $r->shop_id.'-'.$r->packed_product_id);
        $names = \App\Models\PackedProduct::pluck('name', 'id');
        $shops = Shop::whereIn('id', $shopIds)->pluck('name', 'id');

        return $shipped->map(function ($s) use ($dist, $names, $shops) {
            $o = $dist[$s->shop_id.'-'.$s->packed_product_id] ?? null;
            $out = (int) ($o->units ?? 0);
            $outKg = round((float) ($o->kg ?? 0), 3);

            return [
                'shop_id' => $s->shop_id,
                'shop' => $shops[$s->shop_id] ?? null,
                'packed_product_id' => $s->packed_product_id,
                'product' => $names[$s->packed_product_id] ?? null,
                'shipped_units' => (int) $s->units,
                'shipped_kg' => round((float) $s->kg, 3),
                'distributed_units' => $out,
                'distributed_kg' => $outKg,
                'balance_units' => (int) $s->units - $out,
                'balance_kg' => round((float) $s->kg - $outKg, 3),
                'last_in' => $s->last_in,
                'last_out' => $o->last_out ?? null,
            ];
        })->sortBy(['shop', 'product'])->values();
    }

    public function index(Request $request)
    {
        $d = $request->validate(['from' => 'nullable|date', 'to' => 'nullable|date']);

        return IntermediateDistribution::with(['shop', 'packedProduct'])
            ->whereIn('shop_id', $this->shops($request))
            ->when($d['from'] ?? null, fn ($q, $v) => $q->where('distribution_date', '>=', $v))
            ->when($d['to'] ?? null, fn ($q, $v) => $q->where('distribution_date', '<=', $v))
            ->orderByDesc('distribution_date')->orderByDesc('id')
            ->limit(500)->get();
    }

    public function store(Request $request)
    {
        $d = $request->validate([
            'distribution_date' => 'required|date',
            'shop_id' => 'required|exists:shops,id',
            'destination' => 'required|string|max:150',
            'packed_product_id' => 'required|exists:packed_products,id',
            'qty_kg' => 'required|numeric|gt:0|max:1000000',
            'qty_units' => 'nullable|integer|min:1|max:1000000',
            'document_number' => 'nullable|string|max:50',
            'notes' => 'nullable|string|max:255',
        ]);
        if (! Shop::whereKey($d['shop_id'])->where('is_intermediate', true)->exists()) {
            return response()->json(['message' => 'Pasirinktas pirkėjas nėra pažymėtas kaip tarpinis sandėlis.'], 422);
        }

        return DB::transaction(function () use ($d, $request) {
            // likutis tikrinamas užrakinus BLS eilutes, kad du lygiagretūs įrašai neviršytų likučio
            $in = (float) ProductMovement::where('movement_type', 'ship_out')->where('shop_id', $d['shop_id'])
                ->where('packed_product_id', $d['packed_product_id'])->lockForUpdate()->sum('qty_kg');
            $out = (float) IntermediateDistribution::where('shop_id', $d['shop_id'])
                ->where('packed_product_id', $d['packed_product_id'])->lockForUpdate()->sum('qty_kg');
            $left = round($in - $out, 3);
            if (round((float) $d['qty_kg'], 3) > $left) {
                return response()->json(['message' => 'Tarpiniame sandėlyje šio produkto liko tik '.number_format(max(0, $left), 3, ',', ' ').' kg.'], 422);
            }
            $row = IntermediateDistribution::create([...$d, 'created_by_id' => $request->user()?->id]);

            return response()->json($row->load(['shop', 'packedProduct']), 201);
        });
    }

    public function lock(int $id)
    {
        return IntermediateDistribution::with(['shop', 'packedProduct'])->findOrFail($id)->toggleLock();
    }

    public function destroy(int $id)
    {
        $r = IntermediateDistribution::findOrFail($id);
        if ($r->is_locked) {
            return response()->json(['message' => 'Įrašas įspajamotas – trinti negalima.'], 423);
        }
        $r->delete();

        return response()->noContent();
    }

    /** Tarpiniai sandėliai (pasirinktas arba visi pažymėti). */
    /**
     * Pristatymo planas (BLS aprašas: pardavimų vadovė stebi BLS programos likučius ir pagal juos nustato,
     * kiek ir kokios produkcijos reikia kitam išvežimui; pristatoma 2 k./sav.).
     * Likutis BLS = paskutinė patikra iš BLS programos (jei yra), kitaip – apskaičiuotas (išvežta − paskirstyta).
     * Siūloma išvežti = norimas likutis − likutis BLS (ne mažiau 0); vnt. – pagal vieneto svorį.
     */
    public function plan(Request $request)
    {
        $shopIds = $this->shops($request);
        $calc = collect($this->balance($request))->keyBy(fn ($r) => $r['shop_id'].'-'.$r['packed_product_id']);
        $targets = \App\Models\BlsTarget::whereIn('shop_id', $shopIds)->get()->keyBy(fn ($t) => $t->shop_id.'-'.$t->packed_product_id);
        $checks = \App\Models\BlsStockCheck::whereIn('shop_id', $shopIds)->orderByDesc('check_date')->orderByDesc('id')->get()
            ->unique(fn ($c) => $c->shop_id.'-'.$c->packed_product_id)->keyBy(fn ($c) => $c->shop_id.'-'.$c->packed_product_id);
        $keys = $calc->keys()->merge($targets->keys())->merge($checks->keys())->unique();
        $pp = \App\Models\PackedProduct::all()->keyBy('id');
        $shops = Shop::whereIn('id', $shopIds)->pluck('name', 'id');

        return $keys->map(function ($k) use ($calc, $targets, $checks, $pp, $shops) {
            [$shop, $prod] = array_map('intval', explode('-', $k));
            $c = $calc[$k] ?? null;
            $chk = $checks[$k] ?? null;
            $t = $targets[$k] ?? null;
            $calcKg = $c['balance_kg'] ?? 0.0;
            $now = $chk && $chk->qty_kg !== null ? (float) $chk->qty_kg : $calcKg;
            $need = $t ? max(0, round($t->target_kg - $now, 3)) : null;
            $unitKg = $pp[$prod]?->unitKg();

            return [
                'shop_id' => $shop, 'shop' => $shops[$shop] ?? null, 'packed_product_id' => $prod, 'product' => $pp[$prod]?->name,
                'calc_kg' => round($calcKg, 3), 'check_date' => $chk?->check_date?->toDateString(), 'check_kg' => $chk?->qty_kg,
                'check_units' => $chk?->qty_units, 'diff_kg' => $chk && $chk->qty_kg !== null ? round($calcKg - (float) $chk->qty_kg, 3) : null,
                'target_kg' => $t?->target_kg, 'suggest_kg' => $need, 'suggest_units' => $need !== null && $unitKg ? (int) ceil($need / $unitKg) : null,
                'unit_kg' => $unitKg,
            ];
        })->sortBy(['shop', 'product'])->values();
    }

    /** BLS programoje matomi likučiai (patikros data, produktai, kg). */
    public function storeCheck(Request $request)
    {
        $d = $request->validate([
            'check_date' => 'required|date|before_or_equal:'.today('Europe/Vilnius')->toDateString(),
            'shop_id' => 'required|exists:shops,id',
            'rows' => 'required|array|min:1|max:500',
            'rows.*.packed_product_id' => 'required|exists:packed_products,id',
            'rows.*.qty_kg' => 'nullable|numeric|min:0|max:1000000',
            'rows.*.qty_units' => 'nullable|integer|min:0|max:1000000',
        ]);
        abort_unless(Shop::whereKey($d['shop_id'])->where('is_intermediate', true)->exists(), 422, 'Pasirinkite tarpinį sandėlį.');
        $n = 0;
        foreach ($d['rows'] as $r) {
            if (($r['qty_kg'] ?? null) === null && ($r['qty_units'] ?? null) === null) {
                continue;
            }
            \App\Models\BlsStockCheck::updateOrCreate(
                ['check_date' => $d['check_date'], 'shop_id' => $d['shop_id'], 'packed_product_id' => $r['packed_product_id']],
                ['qty_kg' => $r['qty_kg'] ?? null, 'qty_units' => $r['qty_units'] ?? null, 'created_by_id' => $request->user()?->id]);
            $n++;
        }

        return ['saved' => $n];
    }

    /** Norimas likutis BLS po pristatymo (tuščias – pašalinamas). */
    public function saveTarget(Request $request)
    {
        $d = $request->validate(['shop_id' => 'required|exists:shops,id', 'packed_product_id' => 'required|exists:packed_products,id', 'target_kg' => 'nullable|numeric|min:0|max:1000000']);
        if (($d['target_kg'] ?? null) === null) {
            \App\Models\BlsTarget::where('shop_id', $d['shop_id'])->where('packed_product_id', $d['packed_product_id'])->delete();

            return response()->noContent();
        }

        return \App\Models\BlsTarget::updateOrCreate(['shop_id' => $d['shop_id'], 'packed_product_id' => $d['packed_product_id']], ['target_kg' => $d['target_kg']]);
    }

    private function shops(Request $request): array
    {
        $q = Shop::where('is_intermediate', true);
        if ($request->filled('shop_id')) {
            $q->whereKey((int) $request->shop_id);
        }

        return $q->pluck('id')->all();
    }
}
