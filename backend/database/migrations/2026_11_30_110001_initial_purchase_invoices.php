<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

/**
 * Pradiniai pirkimo sąskaitų įrašai (2026-11-30):
 *  1) iš jau įvestų žaliavų ir pakuočių partijų (pagal tiekėją + sąskaitos Nr.) – patvirtintos sąskaitos,
 *     eilutės susietos su esamomis partijomis (likučiai nesikeičia);
 *  2) skenuotos spalio sąskaitos: jau esančioms – pridedamas skenas, tikslios sumos, tiekėjo kodai;
 *     neįvestoms – juodraščiai (likučių nekeičia, kol nepatvirtinama).
 */
return new class extends Migration
{
    private function norm(string $n): string
    {
        return mb_strtolower(preg_replace('/\s+/', '', $n));
    }

    public function up(): void
    {
        $now = now();
        $codes = DB::table('suppliers')->whereNotNull('company_code')->pluck('company_code', 'name');
        $note = 'Sukurta iš esamų partijų – sumos apskaičiuotos iš partijų kainų; palyginkite su sąskaita.';

        // ---------- 1) iš esamų partijų ----------
        $groups = [];
        foreach (DB::table('material_batches')->get() as $b) {
            $groups[trim((string) $b->supplier).'|'.trim((string) $b->invoice_number)][] = ['m', $b];
        }
        foreach (DB::table('packaging_batches')->get() as $b) {
            $groups[trim((string) $b->supplier).'|'.trim((string) $b->invoice_number)][] = ['p', $b];
        }
        $units = DB::table('packaging_materials')->pluck('unit', 'id');
        $rawNames = DB::table('raw_materials')->pluck('name', 'id');
        $packNames = DB::table('packaging_materials')->pluck('name', 'id');
        $existing = DB::table('purchase_invoices')->get(['supplier_name', 'number'])->map(fn ($i) => mb_strtolower($i->supplier_name).'|'.$this->norm($i->number))->flip();

        foreach ($groups as $key => $items) {
            [$sup, $num] = explode('|', $key, 2);
            if ($num === '' || $num === '-') {
                continue; // be sąskaitos Nr. – paliekama kaip yra
            }
            $supName = $sup !== '' && $sup !== '-' ? $sup : '(tiekėjas nenurodytas)';
            if (isset($existing[mb_strtolower($supName).'|'.$this->norm($num)])) {
                continue;
            }
            $date = collect($items)->min(fn ($x) => $x[1]->received_date);
            $id = DB::table('purchase_invoices')->insertGetId([
                'supplier_name' => $supName, 'supplier_code' => $codes[$sup] ?? null, 'number' => $num,
                'invoice_date' => $date, 'status' => 'confirmed', 'source' => 'import', 'notes' => $note,
                'created_at' => $now, 'updated_at' => $now,
            ]);
            $net = 0.0;
            foreach ($items as $k => [$t, $b]) {
                $qty = (float) ($t === 'm' ? $b->qty_received_kg : $b->qty_received);
                $price = $b->unit_cost_eur === null ? null : (float) $b->unit_cost_eur;
                $line = $price === null ? 0.0 : round($qty * $price, 2);
                $net += $line;
                DB::table('purchase_invoice_lines')->insert([
                    'purchase_invoice_id' => $id, 'sort_order' => $k, 'kind' => $t === 'm' ? 'material' : 'packaging',
                    'raw_material_id' => $t === 'm' ? $b->raw_material_id : null,
                    'packaging_material_id' => $t === 'p' ? $b->packaging_material_id : null,
                    'description' => $t === 'm' ? ($rawNames[$b->raw_material_id] ?? 'Žaliava') : ($packNames[$b->packaging_material_id] ?? 'Pakuotė'),
                    'qty' => $qty, 'unit' => $t === 'm' ? 'kg' : ($units[$b->packaging_material_id] ?? 'vnt'), 'qty_stock' => $qty,
                    'unit_price' => $price, 'line_net' => $line, 'vat_rate' => 21, 'batch_number' => $b->batch_number,
                    'expiry_date' => $t === 'm' ? $b->expiry_date : null, 'warehouse_id' => $t === 'm' ? ($b->warehouse_id ?? null) : null,
                    'material_batch_id' => $t === 'm' ? $b->id : null, 'packaging_batch_id' => $t === 'p' ? $b->id : null,
                    'created_at' => $now, 'updated_at' => $now,
                ]);
            }
            $vat = round($net * 0.21, 2);
            DB::table('purchase_invoices')->where('id', $id)->update(['net' => round($net, 2), 'vat' => $vat, 'gross' => round($net + $vat, 2)]);
        }

        // ---------- 2) skenuotos spalio sąskaitos ----------
        $file = function (string $n) {
            $p = "purchase-invoices/scans/2026-10/{$n}.jpg";

            return Storage::disk('local')->exists($p)
                ? ['file_path' => $p, 'file_name' => "{$n}.jpg", 'file_mime' => 'image/jpeg', 'file_size' => Storage::disk('local')->size($p)]
                : [];
        };
        $find = function (string $num) {
            $n = $this->norm($num);

            return DB::table('purchase_invoices')->get(['id', 'number'])->first(fn ($i) => $this->norm($i->number) === $n);
        };

        // jau įvestos (iš partijų) – skenas, tikslios sumos, kodai
        $known = [
            ['018', 'ZTE03877358', '180240752', 'LT802407515', '2026-10-16', 288.00, 60.48, 348.48, []],
            ['010', 'IZA42016386', '148166495', 'LT481664917', '2026-11-04', 593.60, 124.66, 718.26, []],
            ['012', '175080310', '210766540', 'LT107665416', '2026-12-21', 1719.00, 360.99, 2079.99, []],
            ['004', 'PP0300023870', '148098560', 'LT480985610', '2026-11-20', 4887.00, 1026.27, 5913.27, [['other', 'Euro paletė 1200x800', 3, 'vnt', 9.0, 27.00]]],
            ['009', 'GRA37553', '221514010', 'LT215140113', '2026-11-18', 9329.40, 1959.17, 11288.57, []],
        ];
        foreach ($known as [$scan, $num, $code, $vatCode, $due, $net, $vat, $gross, $extra]) {
            $inv = $find($num);
            if (! $inv) {
                continue;
            }
            $lines = DB::table('purchase_invoice_lines')->where('purchase_invoice_id', $inv->id)->orderBy('sort_order')->get();
            if ($lines->count() === 1 && ! $extra) {
                DB::table('purchase_invoice_lines')->where('id', $lines[0]->id)->update(['line_net' => $net]);
            }
            foreach ($extra as $k => [$kind, $desc, $q, $u, $p, $ln]) {
                DB::table('purchase_invoice_lines')->insert(['purchase_invoice_id' => $inv->id, 'sort_order' => $lines->count() + $k, 'kind' => $kind,
                    'description' => $desc, 'qty' => $q, 'unit' => $u, 'unit_price' => $p, 'line_net' => $ln, 'vat_rate' => 21, 'created_at' => $now, 'updated_at' => $now]);
            }
            DB::table('purchase_invoices')->where('id', $inv->id)->update([...$file($scan),
                'supplier_code' => $code, 'supplier_vat' => $vatCode, 'due_date' => $due, 'net' => $net, 'vat' => $vat, 'gross' => $gross,
                'source' => 'scan', 'notes' => 'Patikrinta pagal skenuotą sąskaitą (2026-11-30).', 'updated_at' => $now]);
        }

        // neįvestos – juodraščiai
        $mat = fn (string $name) => DB::table('raw_materials')->where('name', $name)->value('id');
        $drafts = [
            ['003', 'UAB Aisvita', '149787722', 'LT497877219', 'AG1061576', '2026-10-08', '2026-10-22', 1988.05, 417.49, 2405.54, 'Vėdarinių žarnų žaliava (sistemoje šio cecho žaliavų dar nėra).', [
                ['other', null, 'ŽK500174', 'Kiaulių žarnos 34/36 SHORTS', 190, 'ryšulis', null, 5.20, null, 988.00, null],
                ['other', null, 'ŽK500194', 'Kiaulių žarnos 50+Short', 177, 'ryšulis', null, 5.65, null, 1000.05, null],
            ]],
            ['005', 'UAB BALTIC PACK', '300072846', 'LT100001989512', 'BPP26 04448', '2026-10-05', '2026-10-20', 3442.14, 722.85, 4164.99, 'Kulinarijos pakuotės. Kaina už 1000 vnt. / 1000 m.', [
                ['other', null, 'G084251', 'Indeliai PP 187x137x50 mm skaidrūs (1000 vnt.)', 34.56, 'tūkst. vnt.', null, 60.82, null, 2101.94, null],
                ['other', null, 'G093528', 'Indeliai PP 324x264x100 mm juodi (1000 vnt.)', 1.9, 'tūkst. vnt.', null, 344.84, null, 655.20, null],
                ['other', null, '50525', 'Užlydymo plėvelė BOPA/PP AF PEEL 355 mm 55 mk (1000 m)', 5, 'tūkst. m', null, 137.00, null, 685.00, null],
                ['other', null, '36736', 'Paletė (tara)', 5, 'vnt', null, 0, null, 0, null],
            ]],
            ['006', 'UAB DairyHub', '305831304', 'LT100014792611', 'PRD0003902', '2026-10-21', '2026-11-20', 2519.01, 528.99, 3048.00, 'Sąskaitoje kaina nurodyta su PVM (1,27 €/kg); be PVM – 1,0496 €/kg.', [
                ['material', 'Riebalų mišinys', 'POKSVIESTAS(AR)-8', 'Fat Blend 82% fat, 25 kg', 2400, 'kg', 2400, 1.0496, null, 2519.01, null],
                ['other', null, 'T00002', 'Medinė EURO paletė (tara)', 3, 'vnt', null, 0, null, 0, null],
            ]],
            ['007', 'UAB Estilita', '123743786', 'LT237437811', 'EST0106575', '2026-10-28', '2026-11-27', 576.00, 120.96, 696.96, 'Etiketės šakočiams (pakuočių kortelės sistemoje nėra – galima priskirti pakuotei).', [
                ['other', null, '411191', 'Etiketės 57,5x104 mm Tradicinis Šakotis', 6, 'tūkst. vnt.', null, 23.00, null, 138.00, null],
                ['other', null, '411190', 'Etiketės 57,5x104 mm Klasikinis Šakotis', 6, 'tūkst. vnt.', null, 23.00, null, 138.00, null],
                ['service', null, null, 'Spaudos formos gamyba', 10, 'vnt', null, 30.00, null, 300.00, null],
            ]],
            ['008', 'Ūkininkas Gytis Greičius', '50110140601', 'LT100013782114', 'GYT 69', '2026-10-01', '2026-10-15', 4822.00, 1012.62, 5834.62, 'Kulinarijos žaliava. Važtaraštis Nr. 9-15.', [
                ['other', null, null, 'Bulvės „Gala“', 24110, 'kg', null, 0.20, null, 4822.00, null],
            ]],
            ['011', 'Ūkininkas Jonas Manikas', '5505343', 'LT100000755711', 'MJ 00491', '2026-10-29', null, 3872.00, 813.12, 4685.12, 'Ranka rašyta sąskaita – serija, kiekis ir kodas perskaityti netiksliai, patikrinkite pagal skeną.', [
                ['other', null, null, 'Bulvės SORAJA II kl. 50–70 mm', 24200, 'kg', null, 0.16, null, 3872.00, null],
            ]],
            ['013', 'UAB Lomista', '303416882', 'LT100008942016', 'LOM14319', '2026-10-01', '2026-10-15', 1918.00, 402.78, 2320.78, 'Kulinarijos žaliava (5 l bakeliai).', [
                ['other', null, '4779035960981', 'Gruzdinimo rapsų aliejus 5 l (partija EL22809/1, galioja iki 2028-03-29)', 280, 'vnt', null, 6.85, null, 1918.00, null],
                ['other', null, '2000000000039', 'Euro padėklai 800x1200 (užstatinė tara)', 2, 'vnt', null, 0, null, 0, null],
            ]],
            ['014', 'UAB Sanitex', '110443493', 'LT104434917', 'SNT5 252060', '2026-10-05', '2026-10-26', 1239.46, 260.29, 1499.75, 'Šakočių žaliavos (pienas, miltai, cukrus) ir kulinarijos prekės.', [
                ['material', 'Pienas', '4770119202089', 'PIEMENĖLIO pienas 2,5 %, 1 l maišelyje', 300, 'vnt', 300, 0.76, 13.64, 228.00, '2026-10-09'],
                ['other', null, '4771535072164', 'Svogūnai lupti, 5 kg', 70, 'kg', null, 1.2865, 17.00, 90.06, null],
                ['other', null, '4770107244701', 'Malti džiūvėsėliai KAUNO GRŪDAI, 20 kg', 40, 'kg', null, 1.18, 7.81, 47.20, null],
                ['other', null, '4771323257971', 'Valgomoji druska su jodu, 1 kg', 60, 'vnt', null, 0.57, null, 34.20, null],
                ['material', 'Miltai', '4770079111285', 'Kvietiniai miltai MALSENA 550D, 25 kg', 800, 'kg', 800, 0.48, 22.58, 384.00, '2027-09-10'],
                ['material', 'Cukrus', '5907069000116', 'Cukrus DIAMANT, 25 kg (partija LP66394)', 800, 'kg', 800, 0.57, 12.31, 456.00, null],
            ]],
            ['015', 'SPAISVILE', '300571728', 'LT100002419010', 'SVA260016408', '2026-10-01', '2026-10-31', 1142.50, 239.94, 1382.44, 'Kulinarijos prieskoniai.', [
                ['other', null, '20302465', 'Prieskonių mišinys UNIVERSALUS NR. 2', 50, 'kg', null, 2.55, null, 127.50, null],
                ['other', null, '20302641', 'Prieskonių mišinys GARLIC ONION GRILL MIX', 75, 'kg', null, 6.60, null, 495.00, null],
                ['other', null, '20303693', 'Prieskonių mišinys GRILL MIX BALTIC SP', 25, 'kg', null, 5.40, null, 135.00, null],
                ['other', null, '20301320', 'Prieskonių mišinys VIGORA ROMNESA be morkų (partija 26/07/03)', 25, 'kg', null, 3.50, null, 87.50, null],
                ['other', null, '20301320', 'Prieskonių mišinys VIGORA ROMNESA be morkų (partija 26/09/29)', 25, 'kg', null, 3.50, null, 87.50, null],
                ['other', null, '20000401', 'Kepti svogūnai', 50, 'kg', null, 4.20, null, 210.00, null],
                ['other', null, null, 'Padėklas vienkartinis (grąžinamas)', 1, 'vnt', null, 0, null, 0, null],
            ]],
            ['016', 'ŽŪB Sparnai', '187834298', 'LT878342917', 'SPA26-010095', '2026-10-23', '2026-11-22', 1555.20, 326.59, 1881.79, 'Kiaušiniai vienetais – patvirtinant įveskite kiekį kg.', [
                ['material', 'Kiaušiniai', '01-017', 'Kiaušiniai AM vienetais', 8640, 'vnt', null, 0.18, null, 1555.20, '2026-11-19'],
            ]],
            ['017', 'UAB Technoinform popierius', '225277110', 'LT252771113', 'TTS 0216625', '2026-10-23', '2026-12-07', 534.44, 112.23, 646.67, 'Etiketės ir jų spausdinimas.', [
                ['other', null, '58x103/40-500 MK', 'Lipnios etiketės 58x103 T/TOP MK (su logo)', 50, 'rul.', null, 3.25, null, 162.50, null],
                ['service', null, null, 'Etikečių spausdinimas 58x103 mm', 50, 'vnt', null, 1.00, null, 50.00, null],
                ['other', null, '1-58x150/40-500', 'Lipnios etiketės 58x150 Thermal Eco', 30, 'rul.', null, 4.27, null, 128.10, null],
                ['service', null, null, 'Etikečių spausdinimas, įvairūs dydžiai', 30, 'vnt', null, 1.00, null, 30.00, null],
                ['other', null, '1-58x40/40-700', 'Lipnios etiketės 58x40 Thermal Eco', 51, 'rul.', null, 1.34, null, 68.34, null],
                ['service', null, null, 'Etikečių spausdinimas 58x40 mm', 51, 'vnt', null, 1.40, null, 71.40, null],
                ['other', null, '1-58x60/40-500', 'Lipnios etiketės 58x60 Thermal Eco', 10, 'rul.', null, 1.41, null, 14.10, null],
                ['service', null, null, 'Etikečių spausdinimas 58x60 mm', 10, 'vnt', null, 1.00, null, 10.00, null],
            ]],
        ];
        foreach ($drafts as [$scan, $sup, $code, $vatCode, $num, $date, $due, $net, $vat, $gross, $notes, $lines]) {
            if ($find($num)) {
                continue;
            }
            $id = DB::table('purchase_invoices')->insertGetId([...$file($scan),
                'supplier_name' => $sup, 'supplier_code' => $code, 'supplier_vat' => $vatCode, 'number' => $num,
                'invoice_date' => $date, 'due_date' => $due, 'net' => $net, 'vat' => $vat, 'gross' => $gross,
                'status' => 'draft', 'source' => 'scan', 'notes' => $notes, 'created_at' => $now, 'updated_at' => $now,
            ]);
            foreach ($lines as $k => [$kind, $matName, $itemCode, $desc, $q, $u, $qs, $p, $disc, $ln, $exp]) {
                $rid = $kind === 'material' ? $mat($matName) : null;
                DB::table('purchase_invoice_lines')->insert([
                    'purchase_invoice_id' => $id, 'sort_order' => $k, 'kind' => $kind === 'material' && ! $rid ? 'other' : $kind,
                    'raw_material_id' => $rid, 'supplier_item_code' => $itemCode, 'description' => $desc,
                    'qty' => $q, 'unit' => $u, 'qty_stock' => $qs, 'unit_price' => $p, 'discount_pct' => $disc, 'line_net' => $ln,
                    'vat_rate' => 21, 'expiry_date' => $exp, 'created_at' => $now, 'updated_at' => $now,
                ]);
            }
        }
    }

    public function down(): void
    {
        DB::table('purchase_invoice_lines')->delete();
        DB::table('purchase_invoices')->delete();
    }
};
