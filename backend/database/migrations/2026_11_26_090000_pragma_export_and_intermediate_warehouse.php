<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * 1) Eksportas į „Pragma 3.2“: žaliavos Pragmos Nom. Nr., tiekėjų įmonių kodai.
 * 2) Tarpinis sandėlis (BLS): pirkėjas pažymimas kaip tarpinis sandėlis; paskirstymas iš jo parduotuvėms
 *    registruojamas atskirai ir „Romnesos“ sandėlio likučio antrą kartą nemažina.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('raw_materials', function (Blueprint $t) {
            $t->string('pragma_code', 17)->nullable()->after('code');
        });

        Schema::create('suppliers', function (Blueprint $t) {
            $t->id();
            $t->string('name', 150)->unique();          // kaip įrašyta gavimuose
            $t->string('company_code', 20)->nullable(); // įmonės kodas Pragmoje
            $t->timestamps();
        });

        Schema::table('shops', function (Blueprint $t) {
            $t->boolean('is_intermediate')->default(false)->after('name');
        });
        // BLS - tarpinis paskirstymo sandėlis (įmonės aprašas „BLS tarpinis sandėlis“)
        DB::table('shops')->where('name', 'BLS')->update(['is_intermediate' => true]);

        Schema::create('intermediate_distributions', function (Blueprint $t) {
            $t->id();
            $t->date('distribution_date');
            $t->foreignId('shop_id')->constrained()->restrictOnDelete();          // tarpinis sandėlis (BLS)
            $t->string('destination', 150);                                        // parduotuvė, kuriai paskirstyta
            $t->foreignId('packed_product_id')->constrained()->restrictOnDelete();
            $t->unsignedInteger('qty_units');
            $t->string('document_number', 50)->nullable();                         // gautos sąskaitos Nr.
            $t->string('notes')->nullable();
            $t->boolean('is_locked')->default(false)->index();
            $t->foreignId('created_by_id')->nullable()->constrained('users')->nullOnDelete();
            $t->timestamps();
            $t->index(['shop_id', 'distribution_date']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('intermediate_distributions');
        Schema::table('shops', fn (Blueprint $t) => $t->dropColumn('is_intermediate'));
        Schema::dropIfExists('suppliers');
        Schema::table('raw_materials', fn (Blueprint $t) => $t->dropColumn('pragma_code'));
    }
};
