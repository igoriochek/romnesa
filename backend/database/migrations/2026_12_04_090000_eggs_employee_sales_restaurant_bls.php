<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Pagal „Romnesos“ aprašus (2026-12-04, aplankas APRS):
 *  1) Kiaušinių apskaita – sveiki kiaušiniai vnt. (atskira žaliava), mušimas -> kiaušinių masės partija (kg),
 *     atsekamumas (iš kurių kiaušinių partijų), savikaina, duomenys darbo užmokesčiui. Pastovaus koeficiento nėra.
 *  2) Darbuotojų pirkimai – prekių išdavimo kvitai (atsiskaitymas iš DU arba kasoje), nurašymas iš sandėlių.
 *  3) Restorano pardavimai – mėnesio „Presta“ ataskaitos importas -> išdavimas iš gamybos.
 *  4) BLS – likučių patikra pagal BLS programą ir pristatymų planavimas.
 */
return new class extends Migration
{
    public function up(): void
    {
        $now = now();

        // ---------- 1. Kiaušiniai ----------
        Schema::create('egg_breakings', function (Blueprint $t) {
            $t->id();
            $t->string('number', 30)->unique();                   // KM-2026-0001
            $t->date('break_date');
            $t->foreignId('worker_id')->nullable()->constrained()->nullOnDelete();
            $t->unsignedInteger('eggs_count');                    // sunaudota kiaušinių, vnt.
            $t->unsignedSmallInteger('buckets_full')->default(0);
            $t->decimal('bucket_kg', 8, 3)->default(11);          // vieno pilno kibiriuko masė
            $t->decimal('extra_kg', 10, 3)->default(0);           // papildoma (nepilno kibiriuko) masė
            $t->decimal('mass_kg', 12, 3);                        // gauta kiaušinių masė
            $t->decimal('shells_kg', 10, 3)->nullable();          // lukštų / atliekų svoris
            $t->decimal('avg_egg_g', 8, 2)->nullable();           // vidutinė kiaušinio masė be lukšto
            $t->decimal('cost_eur', 12, 2)->nullable();           // sunaudotų kiaušinių savikaina
            $t->foreignId('mass_batch_id')->nullable()->constrained('material_batches')->nullOnDelete();
            $t->foreignId('work_entry_id')->nullable()->constrained('work_entries')->nullOnDelete();
            $t->string('notes', 255)->nullable();
            $t->boolean('is_locked')->default(false);
            $t->foreignId('created_by_id')->nullable()->constrained('users')->nullOnDelete();
            $t->timestamps();
            $t->index('break_date');
        });
        Schema::create('egg_breaking_sources', function (Blueprint $t) {
            $t->id();
            $t->foreignId('egg_breaking_id')->constrained()->cascadeOnDelete();
            $t->foreignId('material_batch_id')->constrained()->restrictOnDelete();   // sveikų kiaušinių partija
            $t->unsignedInteger('qty');                                               // vnt.
            $t->foreignId('material_outflow_id')->nullable()->constrained()->nullOnDelete();
            $t->timestamps();
        });

        // sveiki kiaušiniai – atskira žaliava vienetais (Pragmoje Nom. Nr. 42 – vnt.);
        // esama „Kiaušiniai“ (kg) lieka receptūrose kaip kiaušinių masė
        if (! DB::table('raw_materials')->where('name', 'Kiaušiniai (sveiki)')->exists()) {
            $code = DB::table('raw_materials')->where('code', 'KS')->exists() ? null : 'KS';
            $egg = DB::table('raw_materials')->where('name', 'Kiaušiniai')->first();
            DB::table('raw_materials')->insert([
                'name' => 'Kiaušiniai (sveiki)', 'code' => $code, 'unit' => 'vnt', 'requires_batch' => true, 'is_active' => true,
                'pragma_code' => '42', 'sort_order' => $egg?->sort_order ?? 0, 'created_at' => $now, 'updated_at' => $now,
            ]);
            if ($egg && $egg->pragma_code === '42') {
                // masė – vidinis pusgaminis, Pragmoje vienetais apskaitomi tik sveiki kiaušiniai
                DB::table('raw_materials')->where('id', $egg->id)->update(['pragma_code' => null, 'pragma_factor' => null, 'updated_at' => $now]);
            }
        }
        // Sparnai juodraštis (8640 vnt.) – į sveikų kiaušinių žaliavą
        $whole = DB::table('raw_materials')->where('name', 'Kiaušiniai (sveiki)')->value('id');
        if ($whole && Schema::hasTable('purchase_invoice_lines')) {
            $drafts = DB::table('purchase_invoices')->where('status', 'draft')->pluck('id');
            DB::table('purchase_invoice_lines')->whereIn('purchase_invoice_id', $drafts)->where('kind', 'material')
                ->where('unit', 'vnt')->where('description', 'like', 'Kiaušiniai%')
                ->update(['raw_material_id' => $whole, 'qty_stock' => DB::raw('qty'), 'updated_at' => $now]);
        }

        // ---------- 2. Darbuotojų pirkimai ----------
        Schema::create('employee_receipts', function (Blueprint $t) {
            $t->id();
            $t->string('number', 20)->unique();                 // kvito Nr. 0001
            $t->date('receipt_date');
            $t->foreignId('worker_id')->constrained()->restrictOnDelete();
            $t->string('issued_by', 100);                       // prekes išdavė
            $t->string('payment_method', 10);                   // salary | cash
            $t->date('paid_at')->nullable();                    // kasoje sumokėta
            $t->decimal('total_eur', 12, 2)->default(0);
            $t->string('status', 12)->default('active');        // active | annulled
            $t->timestamp('annulled_at')->nullable();
            $t->string('annul_reason', 255)->nullable();
            $t->string('notes', 255)->nullable();
            $t->boolean('is_locked')->default(false);           // įtraukta į DU suvestinę
            $t->foreignId('created_by_id')->nullable()->constrained('users')->nullOnDelete();
            $t->timestamps();
            $t->index(['receipt_date', 'worker_id']);
        });
        Schema::create('employee_receipt_lines', function (Blueprint $t) {
            $t->id();
            $t->foreignId('employee_receipt_id')->constrained()->cascadeOnDelete();
            $t->string('kind', 10);                              // material | product | other
            $t->foreignId('raw_material_id')->nullable()->constrained()->restrictOnDelete();
            $t->foreignId('packed_product_id')->nullable()->constrained()->restrictOnDelete();
            $t->foreignId('warehouse_id')->nullable()->constrained()->nullOnDelete();
            $t->string('description', 200);
            $t->decimal('qty', 12, 3);
            $t->string('unit', 10);
            $t->decimal('price_eur', 12, 4);
            $t->decimal('amount_eur', 12, 2);
            $t->json('stock')->nullable();                       // nurašyta: [{batch|movement id, l_week, qty}]
            $t->timestamps();
        });
        Schema::create('employee_prices', function (Blueprint $t) {
            $t->id();
            $t->string('kind', 10);                              // material | product
            $t->foreignId('raw_material_id')->nullable()->constrained()->cascadeOnDelete();
            $t->foreignId('packed_product_id')->nullable()->constrained()->cascadeOnDelete();
            $t->string('unit', 10);                              // vnt | kg
            $t->decimal('price_eur', 12, 4);
            $t->timestamps();
        });

        // ---------- 3. Restorano pardavimai ----------
        Schema::create('restaurant_periods', function (Blueprint $t) {
            $t->id();
            $t->char('period', 7)->unique();                     // 2026-11
            $t->date('doc_date');                                // išdavimo iš gamybos data (mėnesio paskutinė diena)
            $t->string('doc_number', 30);                        // RP-2026-11
            $t->string('source_name', 200)->nullable();          // importuotas failas
            $t->timestamp('imported_at')->nullable();
            $t->string('status', 10)->default('draft');          // draft | posted
            $t->timestamp('posted_at')->nullable();
            $t->foreignId('warehouse_id')->nullable()->constrained()->nullOnDelete();
            $t->string('notes', 255)->nullable();
            $t->foreignId('created_by_id')->nullable()->constrained('users')->nullOnDelete();
            $t->timestamps();
        });
        Schema::create('restaurant_sale_lines', function (Blueprint $t) {
            $t->id();
            $t->foreignId('restaurant_period_id')->constrained()->cascadeOnDelete();
            $t->string('presta_code', 50)->nullable();
            $t->string('presta_name', 200);
            $t->decimal('qty', 12, 3);                           // grąžinimai – neigiami
            $t->string('unit', 10)->default('vnt');
            $t->string('workshop', 12)->nullable();              // sakociai | kulinarija
            $t->foreignId('packed_product_id')->nullable()->constrained()->nullOnDelete();
            $t->json('stock')->nullable();                       // sukurti nurašymo judėjimai
            $t->timestamps();
        });
        Schema::create('presta_mappings', function (Blueprint $t) {
            $t->id();
            $t->string('presta_key', 200)->unique();             // kodas arba (be kodo) pavadinimas mažosiomis
            $t->string('presta_name', 200);
            $t->string('workshop', 12);                          // sakociai | kulinarija
            $t->foreignId('packed_product_id')->nullable()->constrained()->nullOnDelete();
            $t->timestamps();
        });

        // ---------- 4. BLS ----------
        Schema::create('bls_stock_checks', function (Blueprint $t) {
            $t->id();
            $t->date('check_date');
            $t->foreignId('shop_id')->constrained()->cascadeOnDelete();
            $t->foreignId('packed_product_id')->constrained()->cascadeOnDelete();
            $t->decimal('qty_kg', 12, 3)->nullable();
            $t->unsignedInteger('qty_units')->nullable();
            $t->foreignId('created_by_id')->nullable()->constrained('users')->nullOnDelete();
            $t->timestamps();
            $t->unique(['check_date', 'shop_id', 'packed_product_id']);
        });
        Schema::create('bls_targets', function (Blueprint $t) {
            $t->id();
            $t->foreignId('shop_id')->constrained()->cascadeOnDelete();
            $t->foreignId('packed_product_id')->constrained()->cascadeOnDelete();
            $t->decimal('target_kg', 12, 3);                     // norimas likutis BLS po pristatymo
            $t->timestamps();
            $t->unique(['shop_id', 'packed_product_id']);
        });
    }

    public function down(): void
    {
        foreach (['bls_targets', 'bls_stock_checks', 'presta_mappings', 'restaurant_sale_lines', 'restaurant_periods',
            'employee_prices', 'employee_receipt_lines', 'employee_receipts', 'egg_breaking_sources', 'egg_breakings'] as $t) {
            Schema::dropIfExists($t);
        }
    }
};
