<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Elektroniniai maisto saugos (RVASVT) žurnalai pagal įmonės procedūras PR-02…PR-08:
 * temperatūrų registravimas, patikrinimų sąrašai (valymas, apžiūros, stiklas/metalas/plastikas)
 * ir laisvos formos žurnalai (kiaušinių dezinfekcija, tešlos sistemos plovimas ir kt.).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('journals', function (Blueprint $t) {
            $t->id();
            $t->string('code', 40);                     // pvz. DI-03/PR-04
            $t->string('name', 200);
            $t->string('cech', 20);                     // sakociai | kulinarija
            $t->string('procedure', 10);                // PR-04
            $t->string('kind', 15);                     // temperature | checklist | log
            $t->string('frequency', 120)->nullable();
            $t->string('location', 200)->nullable();
            $t->decimal('temp_min', 5, 1)->nullable();  // kritinės ribos
            $t->decimal('temp_max', 5, 1)->nullable();
            $t->decimal('humidity_max', 5, 1)->nullable();
            $t->json('fields')->nullable();             // papildomi stulpeliai (log / checklist)
            $t->json('results')->nullable();            // galimi vertinimai (checklist)
            $t->text('notes')->nullable();
            $t->unsignedInteger('sort_order')->default(0);
            $t->boolean('is_active')->default(true);
            $t->timestamps();
            $t->unique(['cech', 'code']);
        });

        Schema::create('journal_items', function (Blueprint $t) {
            $t->id();
            $t->foreignId('journal_id')->constrained()->cascadeOnDelete();
            $t->string('section', 120)->nullable();     // grupė / vieta
            $t->string('name', 255);
            $t->string('frequency', 60)->nullable();
            $t->unsignedInteger('qty')->nullable();     // pvz. objektų skaičius
            $t->unsignedInteger('sort_order')->default(0);
            $t->timestamps();
        });

        Schema::create('journal_entries', function (Blueprint $t) {
            $t->id();
            $t->foreignId('journal_id')->constrained()->restrictOnDelete();
            $t->date('entry_date');
            $t->string('entry_time', 5)->nullable();
            $t->foreignId('journal_item_id')->nullable()->constrained()->nullOnDelete();
            $t->decimal('temperature', 5, 1)->nullable();
            $t->decimal('humidity', 5, 1)->nullable();
            $t->string('result', 20)->nullable();
            $t->unsignedInteger('qty')->nullable();
            $t->json('data')->nullable();
            $t->string('responsible', 100)->nullable();
            $t->string('notes', 255)->nullable();
            $t->boolean('is_deviation')->default(false)->index();
            $t->boolean('is_locked')->default(false)->index();
            $t->foreignId('created_by_id')->nullable()->constrained('users')->nullOnDelete();
            $t->timestamps();
            $t->index(['journal_id', 'entry_date']);
        });

        Schema::create('storage_conditions', function (Blueprint $t) {
            $t->id();
            $t->string('product_group', 120);
            $t->string('temperature', 60)->nullable();
            $t->string('humidity', 60)->nullable();
            $t->string('other', 120)->nullable();
            $t->unsignedInteger('sort_order')->default(0);
            $t->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('storage_conditions');
        Schema::dropIfExists('journal_entries');
        Schema::dropIfExists('journal_items');
        Schema::dropIfExists('journals');
    }
};
