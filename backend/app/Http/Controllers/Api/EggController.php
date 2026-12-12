<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\EggBreaking;
use App\Models\EggBreakingSource;
use App\Models\MaterialBatch;
use App\Models\MaterialOutflow;
use App\Models\MaterialUsage;
use App\Models\RawMaterial;
use App\Models\WorkEntry;
use App\Models\WorkOperation;
use App\Services\CostService;
use App\Services\MaterialStockService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Kiaušinių apskaita (aprašas „Romnesa_kiausiniu_apskaita_IT“):
 * sveiki kiaušiniai perkami ir apskaitomi vienetais; mušimo operacija nurašo sunaudotus vienetus (FIFO, atsekamai),
 * pajamuoja gautą kiaušinių masę kg (kibiriukai × kibiriuko masė + papildoma masė) kaip pusgaminio partiją,
 * jos savikaina = sunaudotų kiaušinių įsigijimo savikaina, ir sukuria darbo užmokesčio įrašą mušėjui.
 * Romnesa (2026-12-07): masė skaičiuojama vnt. × 0,056 kg, bet kiekviena siunta pasveriama ir svoris patikslinamas –
 * todėl partijoje saugoma pasverta masė (weighed_mass_kg), o mušimui apskaičiuojama tikėtina masė ir nuokrypis nuo faktinės.
 */
class EggController extends Controller
{
    public const WHOLE = 'Kiaušiniai (sveiki)';
    public const MASS = 'Kiaušiniai';
    /** Vieno kiaušinio masė, kai siunta nepasverta (Romnesos apskaitos koeficientas). */
    public const EGG_KG = 0.056;

    /** Vieno kiaušinio masė pagal partijos svėrimą arba 0,056 kg. */
    public static function eggKg(MaterialBatch $b): float
    {
        return $b->weighed_mass_kg !== null && (float) $b->qty_received_kg > 0
            ? (float) $b->weighed_mass_kg / (float) $b->qty_received_kg : self::EGG_KG;
    }

    public function __construct(private MaterialStockService $stock, private CostService $cost)
    {
    }

    private function materials(): array
    {
        $whole = RawMaterial::where('name', self::WHOLE)->first();
        $mass = RawMaterial::where('name', self::MASS)->first();
        if (! $whole || ! $mass) {
            abort(response()->json(['message' => 'Nerasta žaliava „'.self::WHOLE.'“ arba „'.self::MASS.'“ (Klasifikatoriai).'], 422));
        }

        return [$whole, $mass];
    }

    /** Sveikų kiaušinių ir kiaušinių masės partijų likučiai + mušimo nustatymai. */
    public function stock(Request $request)
    {
        [$whole, $mass] = $this->materials();
        $date = $request->query('date') ?: today('Europe/Vilnius')->toDateString();
        $rows = fn (RawMaterial $m) => $this->stock->withSums(MaterialBatch::where('raw_material_id', $m->id))
            ->orderBy('received_date')->orderBy('id')->get()
            ->map(fn ($b) => [
                'id' => $b->id, 'batch_number' => $b->batch_number, 'received_date' => $b->received_date->toDateString(),
                'expiry_date' => $b->expiry_date->toDateString(), 'supplier' => $b->supplier, 'qty' => (float) $b->qty_received_kg,
                'balance' => $this->stock->batchBalance($b), 'unit_cost_eur' => $b->unit_cost_eur === null ? null : (float) $b->unit_cost_eur,
                'usable' => $b->received_date->toDateString() <= $date && $b->expiry_date->toDateString() >= $date,
                'weighed_mass_kg' => $b->weighed_mass_kg === null ? null : (float) $b->weighed_mass_kg,
                'egg_kg' => round(self::eggKg($b), 5),
            ])->filter(fn ($b) => $b['balance'] > 0.0005)->values();
        $op = WorkOperation::where('stage', 'eggs')->where('is_active', true)->orderBy('id')->first();

        return [
            'whole' => ['material' => $whole->only(['id', 'name', 'unit']), 'batches' => $rows($whole)],
            'mass' => ['material' => $mass->only(['id', 'name', 'unit']), 'batches' => $rows($mass)],
            'bucket_kg' => (float) ($op?->norm_kg ?: 11),
            'egg_kg_default' => self::EGG_KG,
            'payroll_operation' => $op ? ['id' => $op->id, 'name' => $op->name, 'unit' => $op->unit] : null,
        ];
    }

    public function index(Request $request)
    {
        $d = $request->validate(['from' => 'nullable|date', 'to' => 'nullable|date']);

        return EggBreaking::with(['worker:id,name', 'sources.batch:id,batch_number,supplier,expiry_date', 'massBatch:id,batch_number,expiry_date'])
            ->when($d['from'] ?? null, fn ($q, $v) => $q->where('break_date', '>=', $v))
            ->when($d['to'] ?? null, fn ($q, $v) => $q->where('break_date', '<=', $v))
            ->orderByDesc('break_date')->orderByDesc('id')->limit(1000)->get();
    }

    public function store(Request $request)
    {
        $d = $request->validate([
            'break_date' => 'required|date|before_or_equal:'.today('Europe/Vilnius')->toDateString(),
            'worker_id' => 'nullable|exists:workers,id',
            'eggs_count' => 'required|integer|min:1|max:1000000',
            'sources' => 'nullable|array|max:20',
            'sources.*.material_batch_id' => 'required|integer|exists:material_batches,id',
            'sources.*.qty' => 'required|integer|min:1',
            'buckets_full' => 'required|integer|min:0|max:1000',
            'bucket_kg' => 'nullable|numeric|gt:0|max:100',
            'extra_kg' => 'nullable|numeric|min:0|max:1000',
            'shells_kg' => 'nullable|numeric|min:0|max:10000',
            'expiry_date' => 'nullable|date',
            'notes' => 'nullable|string|max:255',
            'payroll' => 'boolean',
        ], ['break_date.before_or_equal' => 'Mušimo data negali būti ateityje.']);
        [$whole, $mass] = $this->materials();
        $bucket = (float) ($d['bucket_kg'] ?? 11);
        $massKg = round($d['buckets_full'] * $bucket + (float) ($d['extra_kg'] ?? 0), 3);
        if ($massKg <= 0) {
            throw ValidationException::withMessages(['buckets_full' => 'Įveskite paruoštų kibiriukų skaičių arba papildomą masę.']);
        }
        $eggs = (int) $d['eggs_count'];

        $b = DB::transaction(function () use ($d, $whole, $mass, $massKg, $bucket, $eggs, $request) {
            // 1) kurias kiaušinių partijas naudoti: nurodytas arba FIFO (seniausios, dar galiojančios)
            if (! empty($d['sources'])) {
                if (array_sum(array_column($d['sources'], 'qty')) !== $eggs) {
                    throw ValidationException::withMessages(['sources' => 'Partijų kiekių suma turi sutapti su sunaudotų kiaušinių skaičiumi.']);
                }
                $alloc = [];
                foreach ($d['sources'] as $s) {
                    $batch = MaterialBatch::lockForUpdate()->findOrFail($s['material_batch_id']);
                    if ($batch->raw_material_id !== $whole->id) {
                        throw ValidationException::withMessages(['sources' => "Partija {$batch->batch_number} nėra sveikų kiaušinių partija."]);
                    }
                    if ($this->stock->batchBalance($batch) + 0.0005 < $s['qty']) {
                        throw ValidationException::withMessages(['eggs_count' => 'Nepakankamas kiaušinių likutis sandėlyje.']);
                    }
                    $alloc[] = ['batch' => $batch, 'qty' => (int) $s['qty']];
                }
            } else {
                $alloc = [];
                foreach ($this->stock->allocateFifo($whole->id, $eggs, $d['break_date']) as $a) {
                    if ($a['batch_id'] === null) {
                        throw ValidationException::withMessages(['eggs_count' => 'Nepakankamas kiaušinių likutis sandėlyje.']);
                    }
                    $alloc[] = ['batch' => MaterialBatch::find($a['batch_id']), 'qty' => (int) round($a['qty_kg'])];
                }
            }

            // tikėtina masė pagal siuntų svėrimą (nepasvertoms – 0,056 kg/vnt.)
            $expected = round(array_sum(array_map(fn ($a) => $a['qty'] * self::eggKg($a['batch']), $alloc)), 3);

            // 2) savikaina = sunaudotų kiaušinių įsigijimo savikaina
            $cost = 0.0;
            $priced = true;
            foreach ($alloc as $a) {
                $p = $a['batch']->unit_cost_eur ?? $this->cost->referencePrice($whole->id, $d['break_date']);
                $priced = $priced && $p !== null;
                $cost += $a['qty'] * (float) $p;
            }

            $year = substr($d['break_date'], 0, 4);
            $seq = EggBreaking::where('number', 'like', "KM-{$year}-%")->count() + 1;
            do {
                $number = sprintf('KM-%s-%04d', $year, $seq++);
            } while (EggBreaking::where('number', $number)->exists() || MaterialBatch::where('batch_number', $number)->exists());

            // 3) kiaušinių masės partija (pusgaminis) – galioja iki anksčiausiai pasibaigiančios kiaušinių partijos
            $expiry = $d['expiry_date'] ?? collect($alloc)->min(fn ($a) => $a['batch']->expiry_date->toDateString());
            if ($expiry <= $d['break_date']) {
                throw ValidationException::withMessages(['expiry_date' => 'Kiaušinių masės galiojimo data turi būti vėlesnė už mušimo datą.']);
            }
            $userId = $request->user()?->id;
            $massBatch = MaterialBatch::create([
                'received_date' => $d['break_date'], 'raw_material_id' => $mass->id, 'warehouse_id' => $alloc[0]['batch']->warehouse_id,
                'batch_number' => $number, 'qty_received_kg' => $massKg, 'unit_cost_eur' => $priced && $massKg > 0 ? round($cost / $massKg, 4) : null,
                'supplier' => 'Kiaušinių mušimas', 'invoice_number' => $number, 'expiry_date' => $expiry,
                'notes' => 'Iš kiaušinių partijų: '.collect($alloc)->map(fn ($a) => "{$a['batch']->batch_number} ({$a['qty']} vnt.)")->implode(', '),
                'created_by_id' => $userId,
            ]);

            // 4) darbo užmokesčio įrašas mušėjui (vienas registravimas -> DU)
            $workEntryId = null;
            $op = WorkOperation::where('stage', 'eggs')->where('is_active', true)->orderBy('id')->first();
            if (($d['payroll'] ?? true) && ! empty($d['worker_id']) && $op) {
                $extra = (float) ($d['extra_kg'] ?? 0);
                $we = WorkEntry::create([
                    'work_date' => $d['break_date'], 'worker_id' => $d['worker_id'], 'work_operation_id' => $op->id,
                    'qty' => $op->unit === 'kg' ? $massKg : $eggs, 'hours' => null,
                    'details' => ['eggs_count' => $eggs, 'buckets_full' => (int) $d['buckets_full'], 'partial_kg' => $extra, 'mass_kg' => $massKg,
                        'egg_avg_g' => round($massKg / $eggs * 1000, 2), 'document' => $number],
                    'notes' => "Kiaušinių mušimas {$number}", 'created_by_id' => $userId,
                ]);
                $workEntryId = $we->id;
            }

            $b = EggBreaking::create([
                'number' => $number, 'break_date' => $d['break_date'], 'worker_id' => $d['worker_id'] ?? null, 'eggs_count' => $eggs,
                'buckets_full' => $d['buckets_full'], 'bucket_kg' => $bucket, 'extra_kg' => $d['extra_kg'] ?? 0, 'mass_kg' => $massKg, 'expected_mass_kg' => $expected,
                'shells_kg' => $d['shells_kg'] ?? null, 'avg_egg_g' => round($massKg / $eggs * 1000, 2),
                'cost_eur' => $priced ? round($cost, 2) : null, 'mass_batch_id' => $massBatch->id, 'work_entry_id' => $workEntryId,
                'notes' => $d['notes'] ?? null, 'created_by_id' => $userId,
            ]);

            // 5) sveikų kiaušinių nurašymas iš sandėlio (judėjimas „Kiaušinių mušimas“)
            foreach ($alloc as $a) {
                $o = MaterialOutflow::create([
                    'outflow_date' => $d['break_date'], 'material_batch_id' => $a['batch']->id, 'qty_kg' => $a['qty'],
                    'outflow_type' => 'egg_breaking', 'destination' => "Kiaušinių masė {$number}", 'document_number' => $number,
                    'created_by_id' => $userId,
                ]);
                EggBreakingSource::create(['egg_breaking_id' => $b->id, 'material_batch_id' => $a['batch']->id, 'qty' => $a['qty'], 'material_outflow_id' => $o->id]);
            }

            return $b;
        });

        return response()->json($b->load(['worker:id,name', 'sources.batch:id,batch_number,supplier,expiry_date', 'massBatch:id,batch_number,expiry_date']), 201);
    }

    /** Klaidingo mušimo anuliavimas: atkuriamas kiaušinių likutis, ištrinama masės partija ir DU įrašas. */
    public function destroy(int $id)
    {
        $b = EggBreaking::with('sources')->findOrFail($id);
        if ($b->is_locked) {
            return response()->json(['message' => 'Įrašas įspajamotas – pirma atrakinkite.'], 423);
        }
        if ($b->mass_batch_id && (MaterialUsage::where('material_batch_id', $b->mass_batch_id)->exists()
            || MaterialOutflow::where('material_batch_id', $b->mass_batch_id)->exists())) {
            return response()->json(['message' => 'Kiaušinių masė jau sunaudota gamyboje – anuliuoti negalima.'], 422);
        }
        if ($b->work_entry_id && WorkEntry::whereKey($b->work_entry_id)->where('is_locked', true)->exists()) {
            return response()->json(['message' => 'Darbo užmokesčio įrašas jau patvirtintas – pirma atšaukite patvirtinimą skiltyje „Darbo užmokestis“.'], 423);
        }
        DB::transaction(function () use ($b) {
            $outflows = $b->sources->pluck('material_outflow_id')->filter()->all();
            $massId = $b->mass_batch_id;
            $weId = $b->work_entry_id;
            $b->delete();
            MaterialOutflow::whereIn('id', $outflows)->get()->each->delete();
            if ($massId) {
                MaterialBatch::whereKey($massId)->get()->each->delete();
            }
            if ($weId) {
                WorkEntry::whereKey($weId)->get()->each->delete();
            }
        });

        return response()->noContent();
    }

    public function lock(int $id)
    {
        return EggBreaking::findOrFail($id)->toggleLock();
    }
}
