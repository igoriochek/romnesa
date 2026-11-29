<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Automobilių kelionės lapai: automobiliai (markė, valst. Nr., kuro norma l/100 km)
 * ir kelionės lapai (vairuotojas, data, maršrutas, tikslas, spidometras, kuras).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('vehicles', function (Blueprint $table) {
            $table->id();
            $table->string('make', 100);                              // markė, modelis
            $table->string('plate', 20)->unique();                    // valstybinis numeris
            $table->string('fuel_type', 20)->default('dyzelinas');
            $table->decimal('fuel_norm_l100', 6, 2);                  // kuro norma l/100 km
            $table->unsignedInteger('initial_odometer')->default(0);  // spidometras pradedant apskaitą
            $table->decimal('initial_fuel_l', 8, 2)->default(0);      // kuro likutis pradedant apskaitą
            $table->string('default_driver', 100)->nullable();
            $table->boolean('is_active')->default(true);
            $table->string('notes', 255)->nullable();
            $table->timestamps();
        });

        Schema::create('trip_sheets', function (Blueprint $table) {
            $table->id();
            $table->foreignId('vehicle_id')->constrained()->restrictOnDelete();
            $table->date('trip_date');
            $table->string('driver', 100);
            $table->string('route', 255);
            $table->string('purpose', 255);
            $table->unsignedInteger('odometer_start');
            $table->unsignedInteger('odometer_end');
            $table->unsignedInteger('km');                            // = pabaiga - pradžia
            $table->decimal('fuel_norm_l100', 6, 2);                  // norma, taikyta šiam lapui
            $table->decimal('fuel_start_l', 8, 2);                    // likutis išvykstant
            $table->decimal('fuel_bought_l', 8, 2)->default(0);       // įpilta (pirkta)
            $table->string('fuel_doc', 50)->nullable();               // kuro čekio / sąskaitos Nr.
            $table->decimal('fuel_used_l', 8, 2);                     // sunaudota pagal normą
            $table->decimal('fuel_end_l', 8, 2);                      // likutis baigus darbą
            $table->string('notes', 255)->nullable();
            $table->boolean('is_locked')->default(false);
            $table->foreignId('created_by_id')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
            $table->index(['vehicle_id', 'trip_date']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('trip_sheets');
        Schema::dropIfExists('vehicles');
    }
};
