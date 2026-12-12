<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Papildymai pagal naujas popierinių žurnalų nuotraukas (APRS, 2026-12-01) ir Romnesos atsakymus (2026-12-05):
 *  - kulinarija DI-09/PR-04 žaliavų (mėsos) šaldytuvas Nr. 4 ir DI-11/PR-04 šaldytuvas Nr. 5: 0…+6 °C, 2 k./d.;
 *  - kulinarija DI-02/PR-04 bulvių sandėlis: 0…+6 °C, oro drėgmė iki 75 %;
 *  - šakočiai DI-04/PR-04 žaliavų sandėlis: 0…+18 °C, 2 k./d. (8 ir 17 val.);
 *  - transporto valymo žurnalai DI-05/PR-06: 1 k./sav., automobilių sąrašas, Kiilto Pro Antibact (biocido liudijimas PNO4731);
 *  - „UAB ROMNESA (TRANSPORTAS)“ automobilių sąrašas: trūkstami automobiliai įrašomi neaktyvūs (be kuro normų).
 * Esami (ranka pakeisti) duomenys neperrašomi – pildomi tik tušti laukai.
 */
return new class extends Migration
{
    private const BIOCIDE = 'Kiilto Pro Antibact (biocido autorizacijos liudijimas Nr. PNO4731, galioja iki 2030-02-23; '
        .'veiklioji medžiaga – didecildimetilamonio chloridas; tik profesionaliam naudojimui, paviršiams ir įrangai, neturi tiesiogiai liestis su maistu)';

    public function up(): void
    {
        if (! Schema::hasColumn('journals', 'records_humidity')) {
            Schema::table('journals', function (Blueprint $t) {
                $t->boolean('records_humidity')->default(false)->after('humidity_max');
            });
        }
        $now = now();
        DB::table('journals')->whereNotNull('humidity_max')->update(['records_humidity' => true]);

        $j = fn (string $cech, string $code) => DB::table('journals')->where('cech', $cech)->where('code', $code)->first();
        $oldTempNote = 'Kritinės ribos nuotraukose nematomos arba neaiškios – patikslinkite ir įveskite nustatymuose.';
        $twoDailyOld = '2 k./dieną (8 ir 16–17 val.)';

        // mėsos šaldytuvas Nr. 4
        if ($m = $j('kulinarija', 'DI-09/PR-04')) {
            $upd = ['updated_at' => $now, 'name' => 'Temperatūrų registravimo žurnalas – žaliavų šaldytuvas (mėsos) Nr. 4'];
            if ($m->temp_min === null && $m->temp_max === null) {
                $upd += ['temp_min' => 0, 'temp_max' => 6];
            }
            if ($m->notes === null || $m->notes === $oldTempNote) {
                $upd['notes'] = 'Kritinės ribos 0…+6 °C, stebima 2 k./d. (žurnalo lapas ir Romnesos atsakymas 2026-12-05).';
            }
            if ($m->location === 'Žaliavų šaldytuvas Nr. 4') {
                $upd['location'] = 'Žaliavų šaldytuvas (mėsos) Nr. 4, kulinarinis cechas';
            }
            DB::table('journals')->where('id', $m->id)->update($upd);
        }

        // šaldytuvas Nr. 5
        if ($f = $j('kulinarija', 'DI-11/PR-04')) {
            $upd = ['updated_at' => $now];
            if ($f->temp_min === null && $f->temp_max === null) {
                $upd += ['temp_min' => 0, 'temp_max' => 6];
            }
            if ($f->notes === null || $f->notes === $oldTempNote) {
                $upd['notes'] = 'Kritinės ribos 0…+6 °C, stebima 2 k./d. (žurnalo lapas ir Romnesos atsakymas 2026-12-05).';
            }
            DB::table('journals')->where('id', $f->id)->update($upd);
        }

        // bulvių sandėlis – temperatūra ir drėgmė
        if ($b = $j('kulinarija', 'DI-02/PR-04')) {
            $upd = ['updated_at' => $now, 'records_humidity' => true];
            if ($b->temp_min === null && $b->temp_max === null) {
                $upd += ['temp_min' => 0, 'temp_max' => 6];
            }
            if ($b->humidity_max === null) {
                $upd['humidity_max'] = 75;
            }
            if ($b->notes === null || $b->notes === $oldTempNote) {
                $upd['notes'] = 'Kritinės ribos 0…+6 °C, oro drėgmė iki 75 % (Romnesos atsakymas 2026-12-05).';
            }
            DB::table('journals')->where('id', $b->id)->update($upd);
        }

        // šakočių žaliavų sandėlis
        if ($s = $j('sakociai', 'DI-04/PR-04')) {
            $upd = ['updated_at' => $now];
            if ($s->notes === 'Kritinės ribos 0…+18 °C (iš žurnalo lapo).') {
                $upd['notes'] = 'Kritinės ribos 0…+18 °C, matuojama 2 k./d. – 8 ir 17 val. (žurnalo lapas ir Romnesos atsakymas 2026-12-05).';
            }
            if ($s->frequency === $twoDailyOld) {
                $upd['frequency'] = '2 k./dieną (8 ir 17 val.)';
            }
            DB::table('journals')->where('id', $s->id)->update($upd);
        }

        // transporto priemonių valymo žurnalai
        $plates = ['LRD 404', 'KRL 744', 'GNN 008', 'JBO 445', 'DGU 444', 'LBP 044', 'MSI 044', 'NBP 044', 'LOZ 444', 'NUD 044'];
        $fields = [
            ['key' => 'vehicle', 'label' => 'Transporto priemonė (valst. Nr., markė)', 'type' => 'text', 'options' => $plates],
            ['key' => 'wash', 'label' => 'Plovimo priemonė', 'type' => 'text'],
            ['key' => 'disinfect', 'label' => 'Dezinfekavimo priemonė', 'type' => 'text', 'default' => 'Kiilto Pro Antibact'],
            ['key' => 'lab', 'label' => 'Įrašų patikrinimo data ir rezultatai', 'type' => 'text'],
        ];
        foreach (['sakociai', 'kulinarija'] as $cech) {
            $t = $j($cech, 'DI-05/PR-06');
            if (! $t) {
                continue;
            }
            $upd = ['updated_at' => $now, 'fields' => json_encode($fields, JSON_UNESCAPED_UNICODE)];
            if ($t->frequency === 'kasdien') {
                $upd['frequency'] = '1 k./sav.';
            }
            if ($t->notes === 'Dezinfekcija: 50 g / 5 l H₂O, Kiilto Antibact.') {
                $upd['notes'] = 'Dezinfekcija: 50 g / 5 l H₂O – '.self::BIOCIDE.'. Įrašus tikrina sandėlininkas.';
            }
            DB::table('journals')->where('id', $t->id)->update($upd);
        }

        // automobiliai iš sąrašo „UAB ROMNESA (TRANSPORTAS)“
        $cars = [
            ['LRD 404', 'VW TRANSPORTER', 'V. Kazlenkovas', 'Šaldytuvas −20…0 °C.'],
            ['KRL 744', 'MAN', null, null],
            ['GNN 008', 'VW CRAFTER', 'Lebedevas', null],
            ['JBO 445', 'VW TRANSPORTER', 'Rakštelis', null],
            ['DGU 444', 'VW TRANSPORTER', 'V. Butavičius', null],
            ['LBP 044', 'MAN', 'A. Genys', 'Šaldytuvas iki 0 °C.'],
            ['MSI 044', 'IVECO TENSA', 'A. Genys', 'Šaldytuvas iki −9 °C.'],
            ['NBP 044', 'IVECO', 'Deividas', 'Šaldytuvas iki −20 °C.'],
            ['LOZ 444', 'MERCEDES BENZ ATEGO', 'A. Genys', null],
        ];
        $all = DB::table('vehicles')->get();
        foreach ($cars as [$plate, $make, $driver, $note]) {
            $ex = $all->first(fn ($v) => str_replace(' ', '', mb_strtoupper($v->plate)) === str_replace(' ', '', $plate));
            if ($ex) {
                $upd = [];
                if ($ex->default_driver === null && $driver) {
                    $upd['default_driver'] = $driver;
                }
                if ($note && ($ex->notes === null || ! str_contains($ex->notes, 'Šaldytuvas'))) {
                    $upd['notes'] = mb_substr(trim(($ex->notes ? $ex->notes.' ' : '').$note), 0, 255);
                }
                if ($upd) {
                    DB::table('vehicles')->where('id', $ex->id)->update($upd + ['updated_at' => $now]);
                }
                continue;
            }
            DB::table('vehicles')->insert([
                'make' => $make, 'plate' => $plate, 'fuel_type' => 'dyzelinas',
                'fuel_norm_l100' => 0, 'initial_odometer' => 0, 'initial_fuel_l' => 0,
                'default_driver' => $driver, 'is_active' => false,
                'notes' => trim('Iš transporto sąrašo. Įveskite kuro normas, spidometrą ir aktyvuokite. '.($note ?? '')),
                'created_at' => $now, 'updated_at' => $now,
            ]);
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('journals', 'records_humidity')) {
            Schema::table('journals', fn (Blueprint $t) => $t->dropColumn('records_humidity'));
        }
    }
};
