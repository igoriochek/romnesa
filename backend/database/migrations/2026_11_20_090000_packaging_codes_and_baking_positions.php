<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * 2026-11-20 („Pakeitimukai“):
 *  - pakavimo medžiagoms – buhalterinės apskaitos nomenklatūros numeris (Nom. Nr.);
 *  - šakočių kepimo pozicijos (rūšis + svoris), kurias kepėjas renkasi darbo lape;
 *    pozicijos įkainis imamas iš susieto darbo (pvz. „Kepimas – 0,5 kg“).
 * Esami duomenys nekeičiami: pridedami tik nauji stulpeliai, trūkstami darbai ir pozicijos.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('packaging_materials', function (Blueprint $t) {
            $t->string('code', 20)->nullable()->after('id')->index();
        });
        // vienintelis tikslus pavadinimo sutapimas su buhalterio sąrašu
        DB::table('packaging_materials')->where('name', 'Rafija')->whereNull('code')->update(['code' => '13377']);

        Schema::create('baking_positions', function (Blueprint $t) {
            $t->id();
            $t->foreignId('production_product_id')->constrained()->restrictOnDelete();
            $t->foreignId('work_operation_id')->constrained()->restrictOnDelete(); // įkainio šaltinis
            $t->string('name', 100);
            $t->decimal('unit_kg', 8, 3)->nullable(); // vieno gaminio svoris (kg = vnt × svoris)
            $t->unsignedInteger('sort_order')->default(0);
            $t->boolean('is_active')->default(true);
            $t->timestamps();
            $t->unique(['production_product_id', 'name']);
        });

        Schema::table('work_entries', function (Blueprint $t) {
            $t->foreignId('baking_position_id')->nullable()->after('production_product_id')->constrained()->nullOnDelete();
        });

        $this->seedPositions();
    }

    /** Pozicijos pagal įmonės atsiųstus darbo lapo pavyzdžius. */
    private function seedPositions(): void
    {
        $products = DB::table('production_products')->pluck('id', 'name');
        $sakotis = $products['Šakotis'] ?? null;
        $sviest = $products['Šakotis su sviestu'] ?? $products['Sviestinis šakotis'] ?? null;
        $trapus = $products['Trapus šakotis'] ?? null;
        if (! $sakotis && ! $sviest && ! $trapus) {
            return; // tuščia DB
        }

        $now = now();
        // svoris => darbo pavadinimas (įkainis už kg pagal poziciją)
        $opNames = [
            '0.050' => 'Kepimas – 0,050 kg', '0.140' => 'Kepimas – 0,140 kg', '0.300' => 'Kepimas – 0,3 kg',
            '0.500' => 'Kepimas – 0,5 kg', '1.000' => 'Kepimas – 1 kg', '2.000' => 'Kepimas – 2 kg',
            '3.000' => 'Kepimas – 3 kg', '5.000' => 'Kepimas – 5 kg', '10.000' => 'Kepimas – 10 kg',
            '45.000' => 'Kepimas – Milžinas 45 kg',
        ];
        $sort = (int) DB::table('work_operations')->max('sort_order');
        $opId = function (string $w) use ($opNames, $now, &$sort) {
            $name = $opNames[$w];
            $id = DB::table('work_operations')->where('workshop', 'sakociai')->where('name', $name)->value('id');

            return $id ?: DB::table('work_operations')->insertGetId([
                'workshop' => 'sakociai', 'stage' => 'baking', 'name' => $name, 'pay_basis' => 'qty', 'unit' => 'kg',
                'norm_kg' => null, 'is_active' => true, 'sort_order' => ++$sort, 'created_at' => $now, 'updated_at' => $now,
            ]);
        };

        $label = fn (string $w) => substr($opNames[$w], strlen('Kepimas – '));
        $lists = [
            [$sakotis, 'Šakotis', ['1.000', '0.500', '0.300', '0.140', '2.000', '5.000', '10.000', '0.050', '45.000']],
            [$sviest, 'Šakotis su sviestu', ['0.500', '1.000', '0.300', '2.000', '3.000', '5.000', '10.000']],
            [$trapus, 'Trapus', ['1.000', '0.500', '0.300', '2.000']],
        ];
        $i = 0;
        foreach ($lists as [$prodId, $prefix, $weights]) {
            if (! $prodId) {
                continue;
            }
            foreach ($weights as $w) {
                $name = $prefix.' '.$label($w);
                if (DB::table('baking_positions')->where('production_product_id', $prodId)->where('name', $name)->exists()) {
                    continue;
                }
                DB::table('baking_positions')->insert([
                    'production_product_id' => $prodId, 'work_operation_id' => $opId($w), 'name' => $name,
                    'unit_kg' => (float) $w, 'sort_order' => ++$i, 'is_active' => true, 'created_at' => $now, 'updated_at' => $now,
                ]);
            }
        }
    }

    public function down(): void
    {
        Schema::table('work_entries', function (Blueprint $t) {
            $t->dropConstrainedForeignId('baking_position_id');
        });
        Schema::dropIfExists('baking_positions');
        Schema::table('packaging_materials', function (Blueprint $t) {
            $t->dropIndex(['code']);
            $t->dropColumn('code');
        });
    }
};
