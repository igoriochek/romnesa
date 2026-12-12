<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

/**
 * Serveryje dvi skenuotos sąskaitos jau buvo įvestos per partijas (iš dalies):
 * DairyHub PRD0003902 ir Sanitex SNT5 252060 (pajamuoti tik miltai). Pridedamas skenas, tikslios sumos,
 * rekvizitai ir trūkstamos eilutės kaip „Kita“ (sandėlio likučiai nekeičiami).
 */
return new class extends Migration
{
    public function up(): void
    {
        $now = now();
        $find = fn (string $num) => DB::table('purchase_invoices')->get(['id', 'number', 'source'])
            ->first(fn ($i) => mb_strtolower(preg_replace('/\s+/', '', $i->number)) === mb_strtolower(preg_replace('/\s+/', '', $num)));
        $file = function (string $n) {
            $p = "purchase-invoices/scans/2026-10/{$n}.jpg";

            return Storage::disk('local')->exists($p)
                ? ['file_path' => $p, 'file_name' => "{$n}.jpg", 'file_mime' => 'image/jpeg', 'file_size' => Storage::disk('local')->size($p)] : [];
        };
        $add = function (int $id, array $lines) use ($now) {
            $k = (int) DB::table('purchase_invoice_lines')->where('purchase_invoice_id', $id)->max('sort_order') + 1;
            foreach ($lines as [$code, $desc, $q, $u, $p, $disc, $ln]) {
                DB::table('purchase_invoice_lines')->insert(['purchase_invoice_id' => $id, 'sort_order' => $k++, 'kind' => 'other',
                    'supplier_item_code' => $code, 'description' => $desc, 'qty' => $q, 'unit' => $u, 'unit_price' => $p, 'discount_pct' => $disc,
                    'line_net' => $ln, 'vat_rate' => 21, 'created_at' => $now, 'updated_at' => $now]);
            }
        };

        $d = $find('PRD0003902');
        if ($d && $d->source === 'import') {
            DB::table('purchase_invoice_lines')->where('purchase_invoice_id', $d->id)->where('kind', 'material')->update(['line_net' => 2519.01]);
            $add($d->id, [['T00002', 'Medinė EURO paletė (tara)', 3, 'vnt', 0, null, 0]]);
            DB::table('purchase_invoices')->where('id', $d->id)->update([...$file('006'), 'supplier_code' => '305831304', 'supplier_vat' => 'LT100014792611',
                'due_date' => '2026-11-20', 'net' => 2519.01, 'vat' => 528.99, 'gross' => 3048.00, 'source' => 'scan',
                'notes' => 'Patikrinta pagal skeną (2026-11-30). Sąskaitoje kaina su PVM 1,27 €/kg, be PVM 1,0496 €/kg.', 'updated_at' => $now]);
        }

        $s = $find('SNT5 252060');
        if ($s && $s->source === 'import') {
            $add($s->id, [
                ['4770119202089', 'PIEMENĖLIO pienas 2,5 %, 1 l maišelyje (sandėlyje nepajamuota)', 300, 'vnt', 0.76, 13.64, 228.00],
                ['4771535072164', 'Svogūnai lupti, 5 kg', 70, 'kg', 1.2865, 17.00, 90.06],
                ['4770107244701', 'Malti džiūvėsėliai KAUNO GRŪDAI, 20 kg', 40, 'kg', 1.18, 7.81, 47.20],
                ['4771323257971', 'Valgomoji druska su jodu, 1 kg', 60, 'vnt', 0.57, null, 34.20],
                ['5907069000116', 'Cukrus DIAMANT, 25 kg (sandėlyje nepajamuota)', 800, 'kg', 0.57, 12.31, 456.00],
            ]);
            DB::table('purchase_invoices')->where('id', $s->id)->update([...$file('014'), 'supplier_code' => '110443493', 'supplier_vat' => 'LT104434917',
                'due_date' => '2026-10-26', 'net' => 1239.46, 'vat' => 260.29, 'gross' => 1499.75, 'source' => 'scan',
                'notes' => 'Patikrinta pagal skeną (2026-11-30): sandėlyje pajamuoti tik miltai; pienas ir cukrus iš šios sąskaitos partijomis neįvesti (įrašyti kaip „Kita“).', 'updated_at' => $now]);
        }
    }

    public function down(): void
    {
    }
};
