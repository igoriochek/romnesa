<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Programos sandėlių atitikmuo Pragmoje („Pragma info.xlsx“, sandėlių sąrašas):
 * žaliavos -> „Ignalinos sandėlys“, pagaminta / supakuota produkcija -> „Pagaminta produkcija“.
 * (BLS programoje – tarpinis sandėlis tarp parduotuvių, Pragmoje – sandėlis „BLS“.)
 */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasColumn('warehouses', 'pragma_warehouse')) {
            Schema::table('warehouses', fn (Blueprint $t) => $t->string('pragma_warehouse', 60)->nullable()->after('name'));
        }
        foreach (DB::table('warehouses')->whereNull('pragma_warehouse')->get(['id', 'name']) as $w) {
            $pragma = preg_match('/žaliav|zaliav/iu', $w->name) ? 'Ignalinos sandėlys' : 'Pagaminta produkcija';
            DB::table('warehouses')->where('id', $w->id)->update(['pragma_warehouse' => $pragma]);
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('warehouses', 'pragma_warehouse')) {
            Schema::table('warehouses', fn (Blueprint $t) => $t->dropColumn('pragma_warehouse'));
        }
    }
};
