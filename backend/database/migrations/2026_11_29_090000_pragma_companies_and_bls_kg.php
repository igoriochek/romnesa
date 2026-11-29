<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Atsakymai į „Romnesos“ klausimus (2026-11-29):
 * - Pragmos įmonių sąrašas (trumpas / pilnas pavadinimas, įmonės kodas) - kodų paieškai pagal pavadinimą
 *   banko išraše ir pirkimų eksporte (įkelia naudotojas iš Pragmos Excel);
 * - tiekėjui galima nurodyti kitą standartinę korespondenciją (pvz. „val.-pirkt.prekės trump. skolon“);
 * - BLS sandėlyje tik kintamo svorio prekės - paskirstymas registruojamas kilogramais.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('pragma_companies', function (Blueprint $t) {
            $t->id();
            $t->string('short_name', 100);
            $t->string('name', 255)->nullable();
            $t->string('company_code', 20)->nullable();
            $t->string('norm_short', 120)->index();   // normalizuoti pavadinimai paieškai
            $t->string('norm_name', 255)->nullable()->index();
            $t->timestamps();
        });

        Schema::table('suppliers', function (Blueprint $t) {
            $t->string('correspondence', 60)->nullable()->after('company_code');
        });

        Schema::table('intermediate_distributions', function (Blueprint $t) {
            $t->decimal('qty_kg', 12, 3)->nullable()->after('packed_product_id');
            $t->unsignedInteger('qty_units')->nullable()->change();
        });
    }

    public function down(): void
    {
        Schema::table('intermediate_distributions', function (Blueprint $t) {
            $t->dropColumn('qty_kg');
        });
        Schema::table('suppliers', fn (Blueprint $t) => $t->dropColumn('correspondence'));
        Schema::dropIfExists('pragma_companies');
    }
};
