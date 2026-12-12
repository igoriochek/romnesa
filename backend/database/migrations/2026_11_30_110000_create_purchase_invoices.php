<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Pirkimo sąskaitų registras – pirkimai vedami šioje programoje (ne Pragmoje).
 * Sąskaita: rekvizitai, sumos, skenuotas failas ir atpažintas tekstas.
 * Eilutės: žaliava / pakuotė (patvirtinus sukuriama partija) / paslauga / kita.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('purchase_invoices', function (Blueprint $t) {
            $t->id();
            $t->string('supplier_name', 150);
            $t->string('supplier_code', 20)->nullable();   // įmonės (ar ūkininko) kodas
            $t->string('supplier_vat', 20)->nullable();    // PVM mokėtojo kodas
            $t->string('number', 60);                      // serija ir numeris
            $t->date('invoice_date');
            $t->date('due_date')->nullable();
            $t->char('currency', 3)->default('EUR');
            $t->decimal('net', 12, 2)->default(0);
            $t->decimal('vat', 12, 2)->default(0);
            $t->decimal('gross', 12, 2)->default(0);
            $t->string('status', 12)->default('draft');    // draft | confirmed
            $t->string('source', 12)->default('manual');   // manual | scan | import
            $t->string('file_path')->nullable();
            $t->string('file_name', 200)->nullable();
            $t->string('file_mime', 100)->nullable();
            $t->unsignedInteger('file_size')->nullable();
            $t->longText('ocr_text')->nullable();
            $t->string('notes', 500)->nullable();
            $t->boolean('is_locked')->default(false);
            $t->foreignId('created_by_id')->nullable()->constrained('users')->nullOnDelete();
            $t->timestamps();
            $t->index('invoice_date');
            $t->index(['supplier_name', 'number']);
        });

        Schema::create('purchase_invoice_lines', function (Blueprint $t) {
            $t->id();
            $t->foreignId('purchase_invoice_id')->constrained()->cascadeOnDelete();
            $t->unsignedSmallInteger('sort_order')->default(0);
            $t->string('kind', 12)->default('material');   // material | packaging | service | other
            $t->foreignId('raw_material_id')->nullable()->constrained()->restrictOnDelete();
            $t->foreignId('packaging_material_id')->nullable()->constrained()->restrictOnDelete();
            $t->string('supplier_item_code', 60)->nullable();
            $t->string('description', 255);
            $t->decimal('qty', 14, 3);                     // kiekis sąskaitos matu
            $t->string('unit', 20)->nullable();            // sąskaitos matas
            $t->decimal('qty_stock', 14, 3)->nullable();   // kiekis sistemos matu (žaliavoms - kg)
            $t->decimal('unit_price', 14, 4)->nullable();  // kaina be PVM (po nuolaidos)
            $t->decimal('discount_pct', 6, 2)->nullable();
            $t->decimal('line_net', 12, 2)->default(0);
            $t->decimal('vat_rate', 5, 2)->default(21);
            $t->string('batch_number', 50)->nullable();
            $t->date('expiry_date')->nullable();
            $t->foreignId('warehouse_id')->nullable()->constrained()->nullOnDelete();
            $t->foreignId('material_batch_id')->nullable()->constrained()->nullOnDelete();
            $t->foreignId('packaging_batch_id')->nullable()->constrained()->nullOnDelete();
            $t->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('purchase_invoice_lines');
        Schema::dropIfExists('purchase_invoices');
    }
};
