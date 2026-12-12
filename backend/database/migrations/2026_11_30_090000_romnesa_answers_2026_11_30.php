<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * „Romnesos“ atsakymai (2026-11-30):
 *  - žurnalų temperatūros ribos: šakočių sandėliai PR-05 +12…+18 °C, drėgmė ≤ 75 %;
 *    kulinarijos gatavos produkcijos šaldytuvai 0…+6 °C, šaldiklis (šokfrosteris) ≤ −18 °C;
 *  - Pragmos mato perskaičiavimo koeficientas (pvz. kiaušiniai: gamyboje kg, Pragmoje vnt.);
 *  - automobiliai su vasaros ir žiemos kuro normomis.
 * Ribos įrašomos tik ten, kur jos dar tuščios (ranka pakeistos reikšmės neperrašomos).
 */
return new class extends Migration
{
    public function up(): void
    {
        foreach (['raw_materials', 'packaging_materials'] as $t) {
            if (! Schema::hasColumn($t, 'pragma_factor')) {
                Schema::table($t, function (Blueprint $table) {
                    // Pragmos kiekis = sistemos kiekis × koeficientas (pvz. 1 kg kiaušinių = 16,67 vnt.)
                    $table->decimal('pragma_factor', 12, 6)->nullable()->after('id');
                });
            }
        }
        if (! Schema::hasColumn('vehicles', 'fuel_norm_winter_l100')) {
            Schema::table('vehicles', function (Blueprint $table) {
                $table->decimal('fuel_norm_winter_l100', 6, 2)->nullable()->after('fuel_norm_l100');
            });
        }

        $now = now();
        $limit = function (string $cech, string $code, ?float $min, ?float $max, ?float $hum, string $note) use ($now) {
            $j = DB::table('journals')->where('cech', $cech)->where('code', $code)->first();
            if (! $j || $j->temp_min !== null || $j->temp_max !== null) {
                return;
            }
            DB::table('journals')->where('id', $j->id)->update([
                'temp_min' => $min, 'temp_max' => $max, 'humidity_max' => $hum ?? $j->humidity_max,
                'notes' => $note, 'updated_at' => $now,
            ]);
        };
        foreach (['DI-01/PR-05 (Nr. 1)', 'DI-01/PR-05 (Nr. 2)'] as $c) {
            $limit('sakociai', $c, 12, 18, 75, 'Ribos: nuo +12 °C iki +18 °C, oro drėgmė iki 75 % (Romnesos atsakymas 2026-11-30).');
        }
        $fridge = 'Gatavos produkcijos šaldytuvas: 0…+6 °C (Romnesos atsakymas 2026-11-30).';
        $limit('kulinarija', 'DI-03/PR-04', 0, 6, null, $fridge);
        $limit('kulinarija', 'DI-01/PR-05', 0, 6, null, $fridge);
        $limit('kulinarija', 'DI-03/PR-05', 0, 6, null, $fridge);
        $limit('kulinarija', 'DI-06/PR-04', null, -18, null, 'Gatavos produkcijos šaldiklis: −18 °C arba žemesnė (Romnesos atsakymas 2026-11-30).');

        // IKI: banko išraše „IKI LIETUVA, UAB“, Pragmoje – „UAB 'Palink'“ (tas pats įmonės kodas 110193723)
        if (! DB::table('suppliers')->where('name', 'IKI LIETUVA, UAB')->exists()) {
            DB::table('suppliers')->insert(['name' => 'IKI LIETUVA, UAB', 'company_code' => '110193723', 'created_at' => $now, 'updated_at' => $now]);
        }

        // automobiliai (jei jų dar nėra) – pradinį spidometrą ir kuro likutį reikia įvesti sistemoje
        $cars = [
            ['NBP 044', 'IVECO', 20.20, 22.22],
            ['MSI 044', 'IVECO TENSA', 15.43, 16.97],
            ['LOZ 444', 'MERCEDES BENZ ATEGO', 21.54, 23.70],
        ];
        foreach ($cars as [$plate, $make, $summer, $winter]) {
            $existing = DB::table('vehicles')->get()->first(fn ($v) => str_replace(' ', '', mb_strtoupper($v->plate)) === str_replace(' ', '', $plate));
            if ($existing) {
                $upd = ['updated_at' => $now];
                if ($existing->fuel_norm_winter_l100 === null) {
                    $upd['fuel_norm_winter_l100'] = $winter;
                }
                DB::table('vehicles')->where('id', $existing->id)->update($upd);
                continue;
            }
            DB::table('vehicles')->insert([
                'make' => $make, 'plate' => $plate, 'fuel_type' => 'dyzelinas',
                'fuel_norm_l100' => $summer, 'fuel_norm_winter_l100' => $winter,
                'initial_odometer' => 0, 'initial_fuel_l' => 0, 'is_active' => true,
                'notes' => 'Su šaldytuvu. Įveskite pradinį spidometrą ir kuro likutį.',
                'created_at' => $now, 'updated_at' => $now,
            ]);
        }
    }

    public function down(): void
    {
        foreach (['raw_materials', 'packaging_materials'] as $t) {
            if (Schema::hasColumn($t, 'pragma_factor')) {
                Schema::table($t, fn (Blueprint $table) => $table->dropColumn('pragma_factor'));
            }
        }
        if (Schema::hasColumn('vehicles', 'fuel_norm_winter_l100')) {
            Schema::table('vehicles', fn (Blueprint $table) => $table->dropColumn('fuel_norm_winter_l100'));
        }
    }
};
