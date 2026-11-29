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
    private function shops(Request $request): array
    {
        $q = Shop::where('is_intermediate', true);
        if ($request->filled('shop_id')) {
            $q->whereKey((int) $request->shop_id);
        }

        return $q->pluck('id')->all();
    }
}
