<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\LWeek;
use App\Models\MaterialBatch;
use App\Models\MaterialUsage;
use App\Models\ProductMovement;
use App\Services\MaterialStockService;

/**
 * ATSEKAMUMO PAIEŠKA (Excel "7") - dvipusis atsekamumas:
 *  - partija -> kur panaudota (gamyba -> L savaitė -> parduotuvės)
 *  - L savaitė -> kokios žaliavų partijos panaudotos
 */
class TraceabilityController extends Controller
{
    public function __construct(private MaterialStockService $stock) {}

    /** Partija -> panaudojimai gamyboje -> L savaitės -> išvežimai. */
    public function batch(int $batchId)
    {
        $batch = MaterialBatch::with(['rawMaterial', 'warehouse'])->findOrFail($batchId);

        $usages = MaterialUsage::with(['production.productionProduct', 'production.lWeek'])
            ->where('material_batch_id', $batchId)->get();

        $lWeekIds = $usages->pluck('production.l_week_id')->filter()->unique()->values();
        // tik tie judėjimai, kurių produktas pagamintas iš šios partijos (ta pati L savaitė IR gamybinė rūšis)
        $made = $usages->map(fn ($u) => $u->production?->l_week_id.':'.$u->production?->production_product_id)->unique();

        $shipments = ProductMovement::with(['shop', 'warehouseFrom', 'warehouseTo', 'packedProduct'])
            ->whereIn('l_week_id', $lWeekIds)
            ->orderBy('movement_date')->get()
            ->filter(fn ($m) => $made->contains($m->l_week_id.':'.$m->packedProduct?->production_product_id))
            ->values();

        // kiaušiniai: masės partija <- sveikų kiaušinių partijos (mušimas) ir atvirkščiai
        $eggFrom = \App\Models\EggBreaking::with('sources.batch:id,batch_number,supplier,received_date,expiry_date')
            ->where('mass_batch_id', $batchId)->get()
            ->flatMap(fn ($b) => $b->sources->map(fn ($s) => ['breaking' => $b->number, 'date' => $b->break_date?->toDateString(),
                'batch_id' => $s->material_batch_id, 'batch_number' => $s->batch?->batch_number, 'supplier' => $s->batch?->supplier, 'qty_vnt' => $s->qty]))->values();
        $eggTo = \App\Models\EggBreakingSource::with('breaking.massBatch:id,batch_number')->where('material_batch_id', $batchId)->get()
            ->map(fn ($s) => ['breaking' => $s->breaking?->number, 'date' => $s->breaking?->break_date?->toDateString(), 'qty_vnt' => $s->qty,
                'mass_batch_id' => $s->breaking?->mass_batch_id, 'mass_batch_number' => $s->breaking?->massBatch?->batch_number,
                'mass_kg' => $s->breaking ? round($s->breaking->mass_kg * $s->qty / max(1, $s->breaking->eggs_count), 3) : null])->values();

        return [
            'batch'      => array_merge($batch->toArray(), ['balance_kg' => $this->stock->batchBalance($batch)]),
            'usages'     => $usages,
            'movements'  => $shipments,
            'egg_sources' => $eggFrom,
            'egg_mass'   => $eggTo,
        ];
    }

    /** L savaitė -> gamybos -> žaliavų partijos -> išvežimai. */
    public function lWeek(string $code)
    {
        $lweek = LWeek::whereRaw('upper(code) = ?', [strtoupper($code)])->firstOrFail();

        $usages = MaterialUsage::with([
                'materialBatch.rawMaterial', 'materialBatch',
                'production.productionProduct', 'rawMaterial',
            ])
            ->whereHas('production', fn ($q) => $q->where('l_week_id', $lweek->id))
            ->get();

        $movements = ProductMovement::with(['packedProduct', 'warehouseFrom', 'warehouseTo', 'shop'])
            ->where('l_week_id', $lweek->id)
            ->orderBy('movement_date')->get();

        return [
            'l_week'    => $lweek,
            'materials' => $usages,
            'movements' => $movements,
        ];
    }
}
