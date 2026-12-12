<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\TripSheet;
use App\Models\Vehicle;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Automobilių kelionės lapai ir mėnesio kuro balansas.
 * Kuras skaičiuojamas pagal normą: sunaudota = km × norma / 100;
 * likutis baigus darbą = likutis išvykstant + įpilta − sunaudota.
 * Likutis išvykstant = ankstesnio to paties automobilio lapo likutis (pirmam lapui - automobilio pradinis likutis),
 * todėl pataisius ankstesnį lapą vėlesni neįspajamoti lapai perskaičiuojami grandinėle.
 */
class TripSheetController extends Controller
{
    // ---------- automobiliai ----------

    public function vehicles()
    {
        return Vehicle::withCount('tripSheets')->orderByDesc('is_active')->orderBy('plate')->get();
    }

    private function vehicleData(Request $request, ?int $id = null): array
    {
        return $request->validate([
            'make'             => 'required|string|max:100',
            'plate'            => ['required', 'string', 'max:20', Rule::unique('vehicles', 'plate')->ignore($id)],
            'fuel_type'        => 'required|string|max:20',
            'fuel_norm_l100'   => 'required|numeric|min:0|max:100',
            'fuel_norm_winter_l100' => 'nullable|numeric|min:0|max:100',
            'initial_odometer' => 'required|integer|min:0|max:9999999',
            'initial_fuel_l'   => 'required|numeric|min:0|max:9999',
            'default_driver'   => 'nullable|string|max:100',
            'is_active'        => 'boolean',
            'notes'            => 'nullable|string|max:255',
        ], ['plate.unique' => 'Automobilis su tokiu valstybiniu numeriu jau yra.']);
    }

    public function storeVehicle(Request $request)
    {
        $d = $this->vehicleData($request);
        $d['plate'] = mb_strtoupper(trim($d['plate']));

        return response()->json(Vehicle::create($d), 201);
    }

    public function updateVehicle(Request $request, int $id)
    {
        $v = Vehicle::findOrFail($id);
        $d = $this->vehicleData($request, $id);
        $d['plate'] = mb_strtoupper(trim($d['plate']));
        DB::transaction(function () use ($v, $d) {
            $v->update($d);
            // pasikeitęs pradinis likutis keičia pirmojo lapo likutį išvykstant
            $this->rechain($v->id);
        });

        return $v->fresh();
    }

    public function destroyVehicle(int $id)
    {
        $v = Vehicle::findOrFail($id);
        if ($v->tripSheets()->exists()) {
            return response()->json(['message' => 'Automobilis turi kelionės lapų – jo trinti negalima, galite pažymėti kaip neaktyvų.'], 422);
        }
        $v->delete();

        return response()->noContent();
    }

    // ---------- kelionės lapai ----------

    /** Lapų eiliškumas automobiliui: pagal datą, tada pagal įvedimo eilę. */
    private function ordered(int $vehicleId)
    {
        return TripSheet::where('vehicle_id', $vehicleId)->orderBy('trip_date')->orderBy('id');
    }

    /** Paskutinis lapas iki nurodytos dienos (įskaitytinai) - ne pats redaguojamas. */
    private function previous(int $vehicleId, string $date, ?int $ignoreId = null, ?TripSheet $self = null): ?TripSheet
    {
        return TripSheet::where('vehicle_id', $vehicleId)
            ->when($ignoreId, fn ($q) => $q->where('id', '!=', $ignoreId))
            ->where(function ($q) use ($date, $self) {
                $q->where('trip_date', '<', $date);
                // tą pačią dieną - tik anksčiau įvesti lapai
                $q->orWhere(fn ($x) => $x->where('trip_date', $date)->when($self?->id, fn ($y) => $y->where('id', '<', $self->id)));
            })
            ->orderByDesc('trip_date')->orderByDesc('id')
            ->first();
    }

    /** Žiemos laikotarpis kuro normoms: gruodžio 1 d. – vasario pabaiga. */
    public static function isWinter(string $date): bool
    {
        return in_array((int) substr($date, 5, 2), [12, 1, 2], true);
    }

    /** Automobilio kuro norma pagal sezoną (žiemos – jei nurodyta). */
    public static function seasonNorm(Vehicle $v, string $date): float
    {
        return self::isWinter($date) && $v->fuel_norm_winter_l100 !== null ? (float) $v->fuel_norm_winter_l100 : (float) $v->fuel_norm_l100;
    }

    /** Siūlomi naujo lapo laukai: spidometras ir kuro likutis iš ankstesnio lapo. */
    public function defaults(Request $request)
    {
        $f = $request->validate([
            'vehicle_id' => 'required|exists:vehicles,id',
            'date'       => 'required|date',
            'id'         => 'nullable|integer',
        ]);
        $v = Vehicle::findOrFail($f['vehicle_id']);
        $self = ! empty($f['id']) ? TripSheet::find($f['id']) : null;
        $prev = $this->previous($v->id, $f['date'], $self?->id, $self);

        return [
            'has_previous'   => (bool) $prev,
            'odometer_start' => $prev ? $prev->odometer_end : $v->initial_odometer,
            'fuel_start_l'   => $prev ? $prev->fuel_end_l : $v->initial_fuel_l,
            'fuel_norm_l100' => self::seasonNorm($v, $f['date']),
            'winter'         => self::isWinter($f['date']) && $v->fuel_norm_winter_l100 !== null,
            'driver'         => $prev?->driver ?? $v->default_driver,
        ];
    }

    public function index(Request $request)
    {
        $f = $request->validate([
            'from'       => 'required|date',
            'to'         => 'required|date|after_or_equal:from',
            'vehicle_id' => 'nullable|integer',
        ]);
        $sheets = TripSheet::with('vehicle')
            ->whereBetween('trip_date', [$f['from'], $f['to']])
            ->when($f['vehicle_id'] ?? null, fn ($q, $id) => $q->where('vehicle_id', $id))
            ->orderBy('trip_date')->orderBy('id')->get();

        // įspėjimai: spidometro tarpas / persidengimas su ankstesniu lapu
        $prevEnd = [];
        foreach ($sheets->groupBy('vehicle_id') as $vid => $group) {
            $first = $group->first();
            $prev = $this->previous((int) $vid, $first->trip_date->toDateString(), null, $first);
            $prevEnd[$vid] = $prev?->odometer_end ?? $first->vehicle->initial_odometer;
            foreach ($group as $s) {
                $w = [];
                if ($s->odometer_start !== $prevEnd[$vid]) {
                    $w[] = $s->odometer_start > $prevEnd[$vid]
                        ? 'Spidometras: '.($s->odometer_start - $prevEnd[$vid]).' km neapskaityta nuo ankstesnio lapo'
                        : 'Spidometras mažesnis nei ankstesnio lapo pabaigoje ('.$prevEnd[$vid].')';
                }
                if ($s->fuel_end_l < 0) {
                    $w[] = 'Kuro likutis neigiamas – patikrinkite įpiltą kiekį';
                }
                $s->warnings = $w;
                $prevEnd[$vid] = $s->odometer_end;
            }
        }

        return $sheets->values();
    }

    private function sheetData(Request $request): array
    {
        $d = $request->validate([
            'vehicle_id'     => 'required|exists:vehicles,id',
            'trip_date'      => 'required|date',
            'driver'         => 'required|string|max:100',
            'route'          => 'required|string|max:255',
            'purpose'        => 'required|string|max:255',
            'odometer_start' => 'required|integer|min:0|max:9999999',
            'odometer_end'   => 'required|integer|min:0|max:9999999|gte:odometer_start',
            'fuel_norm_l100' => 'required|numeric|min:0|max:100',
            'fuel_start_l'   => 'nullable|numeric|min:0|max:9999',
            'fuel_bought_l'  => 'nullable|numeric|min:0|max:9999',
            'fuel_doc'       => 'nullable|string|max:50',
            'notes'          => 'nullable|string|max:255',
        ], [
            'odometer_end.gte' => 'Spidometro parodymai pabaigoje negali būti mažesni nei pradžioje.',
        ]);
        if ($d['odometer_end'] - $d['odometer_start'] > 3000) {
            abort(response()->json(['message' => 'Per dieną nuvažiuota daugiau nei 3000 km – patikrinkite spidometro parodymus.'], 422));
        }
        $d['fuel_bought_l'] = (float) ($d['fuel_bought_l'] ?? 0);

        return $d;
    }

    /** Apskaičiuojami laukai: km, sunaudota pagal normą, likutis. */
    private function compute(TripSheet $s): void
    {
        $s->km = $s->odometer_end - $s->odometer_start;
        $s->fuel_used_l = round($s->km * $s->fuel_norm_l100 / 100, 2);
        $s->fuel_end_l = round($s->fuel_start_l + $s->fuel_bought_l - $s->fuel_used_l, 2);
    }

    /**
     * Kuro grandinėlė: kiekvieno lapo likutis išvykstant = ankstesnio lapo likutis.
     * Įspajamoti lapai nekeičiami (jų likutis tampa atskaitos tašku vėlesniems).
     */
    private function rechain(int $vehicleId): void
    {
        $v = Vehicle::findOrFail($vehicleId);
        $fuel = $v->initial_fuel_l;
        foreach ($this->ordered($vehicleId)->get() as $s) {
            if (! $s->is_locked && abs($s->fuel_start_l - $fuel) > 0.004) {
                $s->fuel_start_l = $fuel;
                $this->compute($s);
                $s->save();
            }
            $fuel = $s->fuel_end_l;
        }
    }

    public function store(Request $request)
    {
        $d = $this->sheetData($request);
        $s = DB::transaction(function () use ($d, $request) {
            $s = new TripSheet([...$d, 'fuel_start_l' => 0, 'created_by_id' => $request->user()?->id]);
            $s->fuel_start_l = 0;
            $this->compute($s);
            $s->save();
            $this->rechain($s->vehicle_id);

            return $s->fresh('vehicle');
        });

        return response()->json($s, 201);
    }

    public function update(Request $request, int $id)
    {
        $s = TripSheet::findOrFail($id);
        if ($s->is_locked) {
            return response()->json(['message' => 'Kelionės lapas įspajamotas – pirma atrakinkite.'], 423);
        }
        $d = $this->sheetData($request);
        $oldVehicle = $s->vehicle_id;
        DB::transaction(function () use ($s, $d, $oldVehicle) {
            $s->fill($d);
            $this->compute($s);
            $s->save();
            $this->rechain($s->vehicle_id);
            if ($oldVehicle !== $s->vehicle_id) {
                $this->rechain($oldVehicle);
            }
        });

        return $s->fresh('vehicle');
    }

    public function destroy(int $id)
    {
        $s = TripSheet::findOrFail($id);
        if ($s->is_locked) {
            return response()->json(['message' => 'Kelionės lapas įspajamotas – trinti negalima.'], 423);
        }
        DB::transaction(function () use ($s) {
            $s->delete();
            $this->rechain($s->vehicle_id);
        });

        return response()->noContent();
    }

    public function lock(int $id)
    {
        return TripSheet::with('vehicle')->findOrFail($id)->toggleLock();
    }

    /**
     * Mėnesio (laikotarpio) kuro balansas kiekvienam automobiliui:
     * likutis pradžioje, įpilta, sunaudota pagal normą, likutis pabaigoje, nuvažiuota km.
     */
    public function balance(Request $request)
    {
        $f = $request->validate([
            'from' => 'required|date',
            'to'   => 'required|date|after_or_equal:from',
        ]);
        $rows = [];
        foreach (Vehicle::orderByDesc('is_active')->orderBy('plate')->get() as $v) {
            $sheets = $this->ordered($v->id)->whereBetween('trip_date', [$f['from'], $f['to']])->get();
            $prev = TripSheet::where('vehicle_id', $v->id)->where('trip_date', '<', $f['from'])
                ->orderByDesc('trip_date')->orderByDesc('id')->first();
            if ($sheets->isEmpty() && ! $v->is_active) {
                continue;
            }
            $start = $sheets->first()?->fuel_start_l ?? ($prev?->fuel_end_l ?? $v->initial_fuel_l);
            $bought = round($sheets->sum('fuel_bought_l'), 2);
            $used = round($sheets->sum('fuel_used_l'), 2);
            $rows[] = [
                'vehicle'        => $v->only(['id', 'make', 'plate', 'fuel_type', 'fuel_norm_l100']),
                'sheets'         => $sheets->count(),
                'drivers'        => $sheets->pluck('driver')->unique()->values(),
                'odometer_start' => $sheets->first()?->odometer_start ?? ($prev?->odometer_end ?? $v->initial_odometer),
                'odometer_end'   => $sheets->last()?->odometer_end ?? ($prev?->odometer_end ?? $v->initial_odometer),
                'km'             => (int) $sheets->sum('km'),
                'fuel_start_l'   => round($start, 2),
                'fuel_bought_l'  => $bought,
                'fuel_used_l'    => $used,
                'fuel_end_l'     => round($start + $bought - $used, 2),
                'unlocked'       => $sheets->where('is_locked', false)->count(),
            ];
        }

        return $rows;
    }
}
