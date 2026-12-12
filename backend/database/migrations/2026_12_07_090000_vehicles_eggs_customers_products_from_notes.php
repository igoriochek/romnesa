<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Romnesos atsakymai 2026-12-07 (aplankas „notes“):
 *  - transporto priemonių sąrašas: kuro normos vasarą / žiemą, spidometras ir kuras 2026-12-01;
 *  - kiaušiniai: perkami vnt., masė = vnt. × 0,056 kg, bet kiekviena siunta pasveriama -> partijoje saugoma pasverta masė;
 *  - pirkėjų sąrašas (PVM kodas, šalis) ir parduodamų prekių sąrašas (Nom. Nr.) – duomenys įkeliami per programą iš Excel,
 *    čia tik stulpeliai / lentelė (saugykla vieša – klientų duomenų į kodą nededame).
 */
return new class extends Migration
{
    public function up(): void
    {
        // ---------- kiaušiniai ----------
        Schema::table('material_batches', function (Blueprint $t) {
            $t->decimal('weighed_mass_kg', 10, 3)->nullable()->after('qty_received_kg');   // vnt. apskaitomos žaliavos pasverta masė
        });
        Schema::table('egg_breakings', function (Blueprint $t) {
            $t->decimal('expected_mass_kg', 10, 3)->nullable()->after('mass_kg');          // pagal siuntų svorį (arba vnt. × 0,056)
        });

        // ---------- pirkėjai ----------
        Schema::table('pragma_companies', function (Blueprint $t) {
            $t->string('vat_code', 60)->nullable()->after('company_code');
            $t->string('country', 4)->nullable()->after('vat_code');
            $t->boolean('is_customer')->default(false)->after('country');
            $t->index('company_code');
        });

        // ---------- parduodamos prekės ----------
        Schema::create('pragma_products', function (Blueprint $t) {
            $t->id();
            $t->string('code', 40)->unique();              // Nom. Nr. (dažnai brūkšninis kodas)
            $t->string('name', 150);
            $t->string('group_name', 100)->nullable();
            $t->string('unit', 10)->nullable();            // kg / vnt (spėjama pagal grupę ir kiekį)
            $t->string('period', 60)->nullable();          // laikotarpis, už kurį pateikti kiekiai
            $t->decimal('qty', 14, 3)->nullable();
            $t->decimal('avg_price_vat', 12, 4)->nullable();
            $t->decimal('sum_vat', 14, 2)->nullable();
            $t->decimal('sum_novat', 14, 2)->nullable();
            $t->timestamps();
        });
        Schema::table('packed_products', function (Blueprint $t) {
            $t->string('pragma_code', 40)->nullable()->after('name');
        });

        // ---------- automobiliai ----------
        $now = now();
        // [valst. nr., markė, kuras, norma vasarą, norma žiemą, spidometras 12-01, kuras 12-01]
        $cars = [
            ['KRL 744', 'MAN', 'dyzelinas', 18.88, 20.77, 399153, 30],
            ['LOZ 444', 'MERCEDES BENZ ATEGO', 'dyzelinas', 21.54, 23.70, 466087, 100],
            ['NUD 044', 'VW', 'dyzelinas', 6.45, 7.15, 210405, 60],
            ['LBP 044', 'MAN TGL', 'dyzelinas', 20.89, 22.98, 395342, 70],
            ['DGU 444', 'VW T6 BUSINESS', 'dyzelinas', 9.90, 10.89, 440700, 63],
            ['JBO 445', 'VW TRANSPORTER', 'dyzelinas', 6.58, 7.24, 385155, 50],
            ['NBP 044', 'IVECO', 'dyzelinas', 20.20, 22.22, 235124, 80],
            ['GNN 008', 'VW CRAFTER', 'dyzelinas', 7.25, 7.97, 11981, 50],
            ['LRD 404', 'VW TRANSPORTER', 'dyzelinas', 6.45, 7.13, 322566, 30],
            ['MSI 044', 'IVECO TENSA', 'dyzelinas', 15.43, 16.97, 390614, 80],
            ['DOU 815', 'HONDA CIVIC', 'benzinas', 6.40, 7.05, 177778, 30],
            ['CGS 369', 'HONDA CIVIC', 'benzinas', 7.58, 8.33, 83362, 20],
        ];
        $src = 'Kuro normos, spidometras ir kuras 2026-12-01 – iš Romnesos transporto sąrašo (2026-12-07).';
        $clean = fn (?string $n) => trim(preg_replace('/\s+/', ' ', str_replace([
            'Iš transporto sąrašo. Įveskite kuro normas, spidometrą ir aktyvuokite.', 'Įveskite pradinį spidometrą ir kuro likutį.',
        ], '', (string) $n)));
        $all = DB::table('vehicles')->get();
        $sheets = Schema::hasTable('trip_sheets') ? DB::table('trip_sheets')->pluck('vehicle_id')->unique()->all() : [];

        foreach ($cars as [$plate, $make, $fuel, $summer, $winter, $odo, $litres]) {
            $ex = $all->first(fn ($v) => str_replace(' ', '', mb_strtoupper($v->plate)) === str_replace(' ', '', $plate));
            if (! $ex) {
                DB::table('vehicles')->insert([
                    'make' => $make, 'plate' => $plate, 'fuel_type' => $fuel,
                    'fuel_norm_l100' => $summer, 'fuel_norm_winter_l100' => $winter,
                    'initial_odometer' => $odo, 'initial_fuel_l' => $litres, 'is_active' => true,
                    'notes' => $src, 'created_at' => $now, 'updated_at' => $now,
                ]);
                continue;
            }
            $upd = ['fuel_type' => $fuel, 'fuel_norm_l100' => $summer, 'fuel_norm_winter_l100' => $winter, 'is_active' => true];
            // pagal sąrašą patikslinta markė (tik mūsų sukurtiems įrašams, kurių markė trumpesnė)
            if (str_starts_with($make, mb_strtoupper(trim($ex->make))) && mb_strlen($make) > mb_strlen(trim($ex->make))) {
                $upd['make'] = $make;
            }
            $note = $clean($ex->notes);
            $hasSheets = in_array($ex->id, $sheets);
            if (! $hasSheets && (int) $ex->initial_odometer === 0 && (float) $ex->initial_fuel_l == 0) {
                $upd['initial_odometer'] = $odo;
                $upd['initial_fuel_l'] = $litres;
                $note = trim($note.' '.$src);
            } else {
                // jau yra kelionės lapų ar įvestas pradinis likutis – nekeičiame, tik užrašome
                $note = trim($note." Romnesos sąraše 2026-12-01: spidometras {$odo} km, kuras {$litres} l.");
            }
            $upd['notes'] = mb_substr($note, 0, 255);
            DB::table('vehicles')->where('id', $ex->id)->update($upd + ['updated_at' => $now]);
        }
    }

    public function down(): void
    {
        Schema::table('packed_products', fn (Blueprint $t) => $t->dropColumn('pragma_code'));
        Schema::dropIfExists('pragma_products');
        Schema::table('pragma_companies', function (Blueprint $t) {
            $t->dropIndex(['company_code']);
            $t->dropColumn(['vat_code', 'country', 'is_customer']);
        });
        Schema::table('egg_breakings', fn (Blueprint $t) => $t->dropColumn('expected_mass_kg'));
        Schema::table('material_batches', fn (Blueprint $t) => $t->dropColumn('weighed_mass_kg'));
    }
};
