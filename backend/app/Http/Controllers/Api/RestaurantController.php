<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\PackedProduct;
use App\Models\PrestaMapping;
use App\Models\ProductMovement;
use App\Models\RestaurantPeriod;
use App\Models\RestaurantSaleLine;
use App\Services\ProductStockService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Restorano pardavimai (aprašas „Romnesa_restorano_pardavimai_IT“): mėnesio „Presta“ ataskaita importuojama,
 * gaminiai atskiriami pagal cechą, susiejami su gaminių kortelėmis, suformuojamas išdavimo iš gamybos dokumentas
 * pardavimų mėnesio paskutine diena. Šakočių gaminiai nurašomi iš produkcijos likučių (seniausia L savaitė),
 * kulinarijos – užfiksuojami dokumente (kulinarijos produkcijos likučių programoje dar nėra).
 * Tas pats mėnuo antrą kartą nenurašomas.
 */
class RestaurantController extends Controller
{
    public function __construct(private ProductStockService $stock)
    {
    }

    public function index()
    {
        return RestaurantPeriod::withCount('lines')->orderByDesc('period')->get();
    }

    public function show(string $period)
    {
        $p = RestaurantPeriod::with('lines.packedProduct:id,name')->where('period', $period)->firstOrFail();
        $totals = $this->stock->totalsByProduct($p->warehouse_id);

        return [...$p->toArray(), 'lines' => $p->lines->map(fn ($l) => [...$l->toArray(),
            'stock_units' => $l->packed_product_id ? ($totals[$l->packed_product_id]['units'] ?? 0) : null,
            'stock_kg' => $l->packed_product_id ? ($totals[$l->packed_product_id]['kg'] ?? 0) : null,
        ])];
    }

    private function guessWorkshop(string $name): string
    {
        return preg_match('/šakot|sakot|šakoč|sakoc/iu', $name) ? 'sakociai' : 'kulinarija';
    }

    /** Importas: eilutės iš „Presta“ failo (kodas, pavadinimas, kiekis, matas). Tos pačios prekės sujungiamos. */
    public function import(Request $request)
    {
        $d = $request->validate([
            'period' => ['required', 'regex:/^\d{4}-\d{2}$/'],
            'doc_date' => 'nullable|date',
            'source_name' => 'nullable|string|max:200',
            'rows' => 'required|array|min:1|max:5000',
            'rows.*.code' => 'nullable|string|max:50',
            'rows.*.name' => 'required|string|max:200',
            'rows.*.qty' => 'required|numeric|between:-100000,100000',
            'rows.*.unit' => 'nullable|string|max:10',
        ], ['period.regex' => 'Laikotarpis turi būti formato MMMM-MM.']);
        $existing = RestaurantPeriod::where('period', $d['period'])->first();
        if ($existing?->status === 'posted') {
            return response()->json(['message' => "{$d['period']} pardavimai jau nurašyti – pakartotinai importuoti negalima. Jei reikia, pirma atšaukite nurašymą."], 422);
        }
        $last = date('Y-m-t', strtotime($d['period'].'-01'));
        $maps = PrestaMapping::all()->keyBy('presta_key');

        $p = DB::transaction(function () use ($d, $existing, $last, $maps, $request) {
            $p = $existing ?? new RestaurantPeriod(['period' => $d['period'], 'created_by_id' => $request->user()?->id]);
            $p->fill(['doc_date' => $d['doc_date'] ?? $last, 'doc_number' => 'RP-'.$d['period'], 'source_name' => $d['source_name'] ?? null, 'imported_at' => now(), 'status' => 'draft'])->save();
            $p->lines()->delete();
            $merged = [];
            foreach ($d['rows'] as $r) {
                $name = trim(preg_replace('/\s+/', ' ', $r['name']));
                $unit = mb_strtolower(rtrim(trim((string) ($r['unit'] ?? 'vnt')), '.')) ?: 'vnt';
                $unit = in_array($unit, ['kg', 'kilogramai'], true) ? 'kg' : 'vnt';
                $key = PrestaMapping::keyOf($r['code'] ?? null, $name).'|'.$unit;
                $merged[$key] ??= ['code' => trim((string) ($r['code'] ?? '')) ?: null, 'name' => $name, 'qty' => 0.0, 'unit' => $unit];
                $merged[$key]['qty'] += (float) $r['qty'];
            }
            foreach ($merged as $m) {
                if (abs($m['qty']) < 0.0005) {
                    continue;
                }
                $map = $maps[PrestaMapping::keyOf($m['code'], $m['name'])] ?? null;
                $p->lines()->create([
                    'presta_code' => $m['code'], 'presta_name' => mb_substr($m['name'], 0, 200), 'qty' => round($m['qty'], 3), 'unit' => $m['unit'],
                    'workshop' => $map?->workshop ?? $this->guessWorkshop($m['name']), 'packed_product_id' => $map?->packed_product_id,
                ]);
            }

            return $p;
        });

        return $this->show($p->period);
    }

    /** Eilutės susiejimas: cechas ir gaminio kortelė (išsaugoma kitiems mėnesiams). */
    public function mapLine(Request $request, int $lineId)
    {
        $d = $request->validate(['workshop' => 'required|in:sakociai,kulinarija', 'packed_product_id' => 'nullable|exists:packed_products,id', 'qty' => 'nullable|numeric|between:-100000,100000']);
        $l = RestaurantSaleLine::with('period')->findOrFail($lineId);
        if ($l->period->status === 'posted') {
            return response()->json(['message' => 'Dokumentas jau nurašytas – pirma atšaukite nurašymą.'], 422);
        }
        $l->update(['workshop' => $d['workshop'], 'packed_product_id' => $d['workshop'] === 'sakociai' ? ($d['packed_product_id'] ?? null) : null]
            + (array_key_exists('qty', $d) && $d['qty'] !== null ? ['qty' => $d['qty']] : []));
        PrestaMapping::updateOrCreate(['presta_key' => PrestaMapping::keyOf($l->presta_code, $l->presta_name)],
            ['presta_name' => $l->presta_name, 'workshop' => $l->workshop, 'packed_product_id' => $l->packed_product_id]);

        return $this->show($l->period->period);
    }

    /** Išdavimo iš gamybos dokumento nurašymas: šakočių gaminiai – iš produkcijos likučių, mėnesio paskutine diena. */
    public function post(Request $request, string $period)
    {
        $d = $request->validate(['warehouse_id' => 'nullable|exists:warehouses,id']);
        $p = RestaurantPeriod::with('lines.packedProduct')->where('period', $period)->firstOrFail();
        if ($p->status === 'posted') {
            return response()->json(['message' => 'Šio mėnesio pardavimai jau nurašyti.'], 422);
        }
        $unmapped = $p->lines->filter(fn ($l) => $l->workshop === 'sakociai' && ! $l->packed_product_id);
        if ($unmapped->isNotEmpty()) {
            return response()->json(['message' => 'Nesusietos šakočių prekės: '.$unmapped->pluck('presta_name')->take(8)->implode(', ').'. Priskirkite gaminio kortelę.'], 422);
        }
        $whId = $d['warehouse_id'] ?? null;
        $errors = [];
        try {
            $this->postLines($p, $whId, $request->user()?->id, $errors);
        } catch (\RuntimeException) {
            return response()->json(['message' => 'Nepakanka produkcijos likučio: '.implode('; ', $errors).'. Patikrinkite likučius arba sandėlį.'], 422);
        }

        return $this->show($period);
    }

    private function postLines(RestaurantPeriod $p, ?int $whId, ?int $userId, array &$errors): void
    {
        DB::transaction(function () use ($p, $whId, $userId, &$errors) {
            foreach ($p->lines->where('workshop', 'sakociai') as $l) {
                if ($l->qty <= 0) {
                    continue; // grąžinimai mažina sumą, bet į likučius negrąžinami automatiškai
                }
                $pp = $l->packedProduct;
                $units = $l->unit === 'vnt' ? (int) round($l->qty) : 0;
                $plan = $this->stock->allocate($pp->id, $units, $l->unit === 'kg' ? $l->qty : 0, $whId, $pp->unitKg());
                if ($plan['short_units'] > 0 || $plan['short_kg'] > 0.0005) {
                    $errors[] = "„{$pp->name}“ trūksta ".($units > 0 ? "{$plan['short_units']} vnt." : "{$plan['short_kg']} kg");
                    continue;
                }
                $mv = [];
                foreach ($plan['rows'] as $a) {
                    $m = ProductMovement::create([
                        'movement_date' => $p->doc_date, 'movement_type' => 'restaurant', 'l_week_id' => $a['l_week_id'], 'packed_product_id' => $pp->id,
                        'qty_units' => $a['units'], 'qty_kg' => $a['kg'], 'warehouse_from_id' => $a['warehouse_id'],
                        'document_number' => $p->doc_number, 'notes' => "Restorano pardavimai {$p->period}", 'created_by_id' => $userId,
                    ]);
                    $mv[] = ['movement_id' => $m->id, 'l_week_id' => $a['l_week_id'], 'warehouse_id' => $a['warehouse_id'], 'units' => $a['units'], 'kg' => $a['kg']];
                }
                $l->update(['stock' => $mv]);
            }
            if ($errors) {
                throw new \RuntimeException('short');
            }
            $p->update(['status' => 'posted', 'posted_at' => now(), 'warehouse_id' => $whId]);
        });
    }

    public function unpost(string $period)
    {
        $p = RestaurantPeriod::with('lines')->where('period', $period)->firstOrFail();
        if ($p->status !== 'posted') {
            return response()->json(['message' => 'Dokumentas nenurašytas.'], 422);
        }
        DB::transaction(function () use ($p) {
            foreach ($p->lines as $l) {
                foreach ($l->stock ?? [] as $s) {
                    ProductMovement::whereKey($s['movement_id'] ?? 0)->get()->each->delete();
                }
                $l->update(['stock' => null]);
            }
            $p->update(['status' => 'draft', 'posted_at' => null]);
        });

        return $this->show($period);
    }

    public function destroy(string $period)
    {
        $p = RestaurantPeriod::where('period', $period)->firstOrFail();
        if ($p->status === 'posted') {
            return response()->json(['message' => 'Nurašyto dokumento trinti negalima – pirma atšaukite nurašymą.'], 422);
        }
        $p->delete();

        return response()->noContent();
    }

    /** Gaminių kortelės susiejimui. */
    public function products()
    {
        return PackedProduct::where('is_active', true)->orderBy('sort_order')->orderBy('name')->get(['id', 'name']);
    }
}
