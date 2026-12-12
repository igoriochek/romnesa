<?php

use App\Models\PurchaseInvoice;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

/**
 * Sąskaitų failų šifravimas: hostingas statinius failus atiduoda tiesiai iš projekto aplanko,
 * todėl skenai perkeliami į užšifruotus failus atsitiktiniais pavadinimais, o atviri ištrinami.
 */
return new class extends Migration
{
    public function up(): void
    {
        $disk = Storage::disk('local');
        foreach (DB::table('purchase_invoices')->whereNotNull('file_path')->get(['id', 'file_path']) as $i) {
            if (str_ends_with($i->file_path, '.enc') || ! $disk->exists($i->file_path)) {
                continue;
            }
            $new = PurchaseInvoice::storeEncrypted((string) $disk->get($i->file_path));
            DB::table('purchase_invoices')->where('id', $i->id)->update(['file_path' => $new]);
            $disk->delete($i->file_path);
        }
        // likę atviri skenai (neprisegti) – ištrinami
        foreach ($disk->allFiles('purchase-invoices') as $f) {
            if (! str_ends_with($f, '.enc')) {
                $disk->delete($f);
            }
        }
        $disk->deleteDirectory('purchase-invoices/scans');
    }

    public function down(): void
    {
    }
};
