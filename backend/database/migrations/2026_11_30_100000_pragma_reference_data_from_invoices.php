<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Pragmos žinynų duomenys (2026-11-30):
 *  - šakočių žaliavų Nom. Nr. pagal „Romnesos“ atsiųstą Pragmos prekių sąrašą (tik aiškūs atitikmenys);
 *  - pienas: Pragmoje litrais, gavimuose 1 l = 1 kg (kaina už litrą) – koeficientas 1;
 *  - tiekėjų įmonių kodai iš skenuotų pirkimo sąskaitų (spalio mėn.).
 * Įrašoma tik ten, kur reikšmės dar nėra – ranka įvesti duomenys neperrašomi.
 */
return new class extends Migration
{
    public function up(): void
    {
        $now = now();
        $codes = [
            'Ciberžolė' => '14338', 'Cukrus' => '53', 'Grietinės mišinys' => '3537', 'Kiaušiniai' => '42',
            'Kvapnioji medžiaga' => '715', 'Margarinas Šakočiui "Alvas"' => '55', 'Margarinas trapiam "IEVA"' => '55',
            'Miltai' => '41', 'Pienas' => '9391', 'Sviestas' => '1515',
        ];
        foreach ($codes as $name => $code) {
            DB::table('raw_materials')->where('name', $name)->whereNull('pragma_code')->update(['pragma_code' => $code, 'updated_at' => $now]);
        }
        DB::table('raw_materials')->where('name', 'Pienas')->where('pragma_code', '9391')->whereNull('pragma_factor')->update(['pragma_factor' => 1, 'updated_at' => $now]);

        // tiekėjai, kaip jie įrašyti gavimuose -> įmonės kodas iš sąskaitos
        $suppliers = [
            'AB Žemaitijos pienas' => '180240752', 'Alvas ir KO' => '148098560', 'Alvas' => '148098560',
            'UAB DairyHub' => '305831304', 'UAB IZABELITA' => '148166495', 'Leipurinas' => '210766540',
            'UAB Sanitex' => '110443493', 'SPAISVILE' => '300571728', 'AB GRAFOBAL VILNIUS' => '221514010',
            'UAB BALTIC PACK' => '300072846',
        ];
        foreach ($suppliers as $name => $code) {
            $s = DB::table('suppliers')->where('name', $name)->first();
            if (! $s) {
                DB::table('suppliers')->insert(['name' => $name, 'company_code' => $code, 'created_at' => $now, 'updated_at' => $now]);
            } elseif ($s->company_code === null) {
                DB::table('suppliers')->where('id', $s->id)->update(['company_code' => $code, 'updated_at' => $now]);
            }
        }
    }

    public function down(): void
    {
        // žinynų duomenys paliekami (gali būti pakeisti ranka)
    }
};
