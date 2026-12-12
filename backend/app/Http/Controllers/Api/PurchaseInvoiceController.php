<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\MaterialBatch;
use App\Models\MaterialUsage;
use App\Models\PackagingBatch;
use App\Models\PragmaCompany;
use App\Models\PurchaseInvoice;
use App\Models\PurchaseInvoiceLine;
use App\Models\Supplier;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;

/**
 * Pirkimo sąskaitų registras: įkėlimas (skenas / PDF), atpažinti duomenys, eilutės,
 * patvirtinimas (žaliavų ir pakuočių partijų sukūrimas) ir atšaukimas.
 */
class PurchaseInvoiceController extends Controller
{
    private const ROMNESA_CODE = '155612122';

    public function index(Request $request)
    {
        $d = $request->validate([
            'from' => 'nullable|date', 'to' => 'nullable|date',
            'status' => 'nullable|in:draft,confirmed', 'q' => 'nullable|string|max:100',
        ]);

        return PurchaseInvoice::withCount('lines')
            ->when($d['from'] ?? null, fn ($q, $v) => $q->where('invoice_date', '>=', $v))
            ->when($d['to'] ?? null, fn ($q, $v) => $q->where('invoice_date', '<=', $v))
            ->when($d['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when($d['q'] ?? null, fn ($q, $v) => $q->where(fn ($w) => $w->where('supplier_name', 'like', "%$v%")
                ->orWhere('number', 'like', "%$v%")->orWhere('supplier_code', 'like', "%$v%")
                ->orWhereHas('lines', fn ($l) => $l->where('description', 'like', "%$v%"))))
            ->orderByDesc('invoice_date')->orderByDesc('id')->limit(1000)->get()
            ->map(fn ($i) => [...$i->toArray(), 'has_file' => $i->file_path !== null]);
    }

    public function show(int $id)
    {
        $i = PurchaseInvoice::with(['lines.rawMaterial:id,name', 'lines.packagingMaterial:id,name,unit'])->findOrFail($id)->makeVisible('ocr_text');

        return [...$i->toArray(), 'has_file' => $i->file_path !== null];
    }

    /** Tiekėjas pagal kodą arba pavadinimą: rankiniai kodai, tada Pragmos įmonių sąrašas. */
    public function supplierLookup(Request $request)
    {
        $d = $request->validate(['code' => 'nullable|string|max:20', 'name' => 'nullable|string|max:150']);
        $code = PragmaCompany::cleanCode($d['code'] ?? null);
        if ($code) {
            $s = Supplier::where('company_code', $code)->first();
            $p = PragmaCompany::where('company_code', $code)->first();
            $prev = PurchaseInvoice::where('supplier_code', $code)->latest('invoice_date')->first();
            if ($s || $p || $prev) {
                return ['code' => $code, 'name' => $prev?->supplier_name ?? $s?->name ?? ($p->name ?: $p->short_name), 'vat' => $prev?->supplier_vat];
            }
        }
        if (! empty($d['name'])) {
            $n = PragmaCompany::norm($d['name']);
            $p = PragmaCompany::whereNotNull('company_code')->where(fn ($q) => $q->where('norm_short', $n)->orWhere('norm_name', $n))->first();
            if ($p) {
                return ['code' => $p->company_code, 'name' => $p->name ?: $p->short_name, 'vat' => null];
            }
        }

        return ['code' => $code, 'name' => null, 'vat' => null];
    }

    private function rules(): array
    {
        return [
            'supplier_name' => 'required|string|max:150',
            'supplier_code' => 'nullable|string|max:20',
            'supplier_vat' => 'nullable|string|max:20',
            'number' => 'required|string|max:60',
            'invoice_date' => 'required|date',
            'due_date' => 'nullable|date',
            'currency' => 'nullable|string|size:3',
            'net' => 'nullable|numeric|between:-9999999,9999999',
            'vat' => 'nullable|numeric|between:-9999999,9999999',
            'gross' => 'nullable|numeric|between:-9999999,9999999',
            'notes' => 'nullable|string|max:500',
            'source' => 'nullable|in:manual,scan',
            'ocr_text' => 'nullable|string|max:200000',
            'lines' => 'nullable|array|max:300',
            'lines.*.kind' => 'required|in:material,packaging,service,other',
            'lines.*.raw_material_id' => 'nullable|exists:raw_materials,id',
            'lines.*.packaging_material_id' => 'nullable|exists:packaging_materials,id',
            'lines.*.supplier_item_code' => 'nullable|string|max:60',
            'lines.*.description' => 'required|string|max:255',
            'lines.*.qty' => 'required|numeric|between:-9999999,9999999',
            'lines.*.unit' => 'nullable|string|max:20',
            'lines.*.qty_stock' => 'nullable|numeric|between:0,9999999',
            'lines.*.unit_price' => 'nullable|numeric|between:-9999999,9999999',
            'lines.*.discount_pct' => 'nullable|numeric|between:0,100',
            'lines.*.line_net' => 'nullable|numeric|between:-9999999,9999999',
            'lines.*.vat_rate' => 'nullable|numeric|between:0,100',
            'lines.*.batch_number' => 'nullable|string|max:50',
            'lines.*.expiry_date' => 'nullable|date',
            'lines.*.warehouse_id' => 'nullable|exists:warehouses,id',
        ];
    }

    /** Duomenys ateina kaip JSON laukas „data“ (kartu su failu multipart užklausoje) arba kaip įprastas JSON. */
    private function payload(Request $request): array
    {
        $raw = $request->has('data') ? json_decode((string) $request->input('data'), true) : $request->all();
        $v = validator(is_array($raw) ? $raw : [], $this->rules(), [
            'supplier_name.required' => 'Įveskite tiekėją.', 'number.required' => 'Įveskite sąskaitos numerį.',
            'invoice_date.required' => 'Įveskite sąskaitos datą.', 'lines.*.description.required' => 'Kiekviena eilutė turi turėti pavadinimą.',
        ]);

        return $v->validate();
    }

    private function fileRules(): array
    {
        return ['file' => 'nullable|file|max:15360|mimes:jpg,jpeg,png,webp,pdf'];
    }

    private function storeFile(Request $request, PurchaseInvoice $i): void
    {
        if (! $request->hasFile('file')) {
            return;
        }
        $f = $request->file('file');
        $old = $i->file_path;
        $i->file_path = PurchaseInvoice::storeEncrypted((string) file_get_contents($f->getRealPath()));
        $i->file_name = mb_substr($f->getClientOriginalName(), 0, 200);
        $i->file_mime = $f->getMimeType();
        $i->file_size = $f->getSize();
        $i->save();
        if ($old && $old !== $i->file_path) {
            Storage::disk('local')->delete($old);
        }
    }

    private function duplicate(array $d, ?int $ignore = null): ?PurchaseInvoice
    {
        $num = mb_strtolower(preg_replace('/\s+/', '', $d['number']));

        return PurchaseInvoice::when($ignore, fn ($q) => $q->where('id', '!=', $ignore))->get(['id', 'number', 'supplier_name', 'supplier_code'])
            ->first(fn ($i) => mb_strtolower(preg_replace('/\s+/', '', $i->number)) === $num
                && (($d['supplier_code'] ?? null) && $i->supplier_code ? $i->supplier_code === $d['supplier_code'] : mb_strtolower($i->supplier_name) === mb_strtolower($d['supplier_name'])));
    }

    private function fill(PurchaseInvoice $i, array $d): void
    {
        $lines = $d['lines'] ?? [];
        unset($d['lines']);
        $d['supplier_code'] = PragmaCompany::cleanCode($d['supplier_code'] ?? null);
        if ($d['supplier_code'] === self::ROMNESA_CODE) {
            $d['supplier_code'] = null;
        }
        $i->fill($d);
        $i->currency = strtoupper($d['currency'] ?? 'EUR');
        $sumNet = 0.0;
        $sumVat = 0.0;
        $rows = [];
        foreach (array_values($lines) as $k => $l) {
            $net = isset($l['line_net']) ? (float) $l['line_net'] : round((float) $l['qty'] * (float) ($l['unit_price'] ?? 0), 2);
            $rate = isset($l['vat_rate']) ? (float) $l['vat_rate'] : 21.0;
            $sumNet += $net;
            $sumVat += round($net * $rate / 100, 2);
            $rows[] = [
                'sort_order' => $k, 'kind' => $l['kind'],
                'raw_material_id' => $l['kind'] === 'material' ? ($l['raw_material_id'] ?? null) : null,
                'packaging_material_id' => $l['kind'] === 'packaging' ? ($l['packaging_material_id'] ?? null) : null,
                'supplier_item_code' => $l['supplier_item_code'] ?? null, 'description' => trim($l['description']),
                'qty' => $l['qty'], 'unit' => $l['unit'] ?? null, 'qty_stock' => $l['qty_stock'] ?? null,
                'unit_price' => $l['unit_price'] ?? null, 'discount_pct' => $l['discount_pct'] ?? null,
                'line_net' => $net, 'vat_rate' => $rate, 'batch_number' => $l['batch_number'] ?? null,
                'expiry_date' => $l['expiry_date'] ?? null, 'warehouse_id' => $l['warehouse_id'] ?? null,
            ];
        }
        // sumos: jei neįvestos - iš eilučių
        if (! isset($d['net']) && $rows) {
            $i->net = round($sumNet, 2);
        }
        if (! isset($d['vat']) && $rows) {
            $i->vat = round($sumVat, 2);
        }
        if (! isset($d['gross'])) {
            $i->gross = round((float) $i->net + (float) $i->vat, 2);
        }
        $i->save();
        $i->lines()->delete();
        foreach ($rows as $r) {
            $i->lines()->create($r);
        }
    }

    public function store(Request $request)
    {
        $request->validate($this->fileRules());
        $d = $this->payload($request);
        if ($dup = $this->duplicate($d)) {
            return response()->json(['message' => "Tokia sąskaita jau įvesta ({$dup->supplier_name}, {$dup->number}).", 'duplicate_id' => $dup->id], 422);
        }
        $i = DB::transaction(function () use ($request, $d) {
            $i = new PurchaseInvoice(['status' => 'draft', 'created_by_id' => $request->user()?->id]);
            $this->fill($i, $d);
            $this->storeFile($request, $i);

            return $i;
        });

        return response()->json($this->show($i->id), 201);
    }

    public function update(Request $request, int $id)
    {
        $i = PurchaseInvoice::findOrFail($id);
        $request->validate($this->fileRules());
        if ($i->status === 'confirmed') {
            // patvirtintoje keičiami tik rekvizitai be kiekių (terminas, pastabos, failas)
            $d = $request->has('data') ? (json_decode((string) $request->input('data'), true) ?: []) : $request->all();
            $i->fill(array_intersect_key(validator($d, ['due_date' => 'nullable|date', 'notes' => 'nullable|string|max:500', 'supplier_code' => 'nullable|string|max:20', 'supplier_vat' => 'nullable|string|max:20'])->validate(), array_flip(['due_date', 'notes', 'supplier_code', 'supplier_vat'])))->save();
            $this->storeFile($request, $i);

            return $this->show($i->id);
        }
        $d = $this->payload($request);
        if ($dup = $this->duplicate($d, $i->id)) {
            return response()->json(['message' => "Tokia sąskaita jau įvesta ({$dup->supplier_name}, {$dup->number})."], 422);
        }
        DB::transaction(function () use ($request, $i, $d) {
            $this->fill($i, $d);
            $this->storeFile($request, $i);
        });

        return $this->show($i->id);
    }

    public function file(int $id)
    {
        $i = PurchaseInvoice::findOrFail($id);
        abort_unless($i->file_path && Storage::disk('local')->exists($i->file_path), 404, 'Failas nerastas');
        $name = str_replace(['"', '\\', "\r", "\n"], '', $i->file_name ?? 'saskaita');

        return response($i->fileContents(), 200, [
            'Content-Type' => $i->file_mime ?? 'application/octet-stream',
            'Content-Disposition' => 'inline; filename="'.$name.'"',
            'Cache-Control' => 'private, no-store',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    /** Patvirtinimas: žaliavų ir pakuočių eilutėms sukuriamos partijos (sandėlio likutis, savikaina, atsekamumas). */
    public function confirm(Request $request, int $id)
    {
        $i = PurchaseInvoice::with('lines.rawMaterial')->findOrFail($id);
        if ($i->status === 'confirmed') {
            return response()->json(['message' => 'Sąskaita jau patvirtinta.'], 422);
        }
        $errors = [];
        foreach ($i->lines as $k => $l) {
            $n = $k + 1;
            if ($l->kind === 'material') {
                if (! $l->raw_material_id) { $errors[] = "{$n} eil.: pasirinkite žaliavą."; }
                if (! $l->expiry_date) { $errors[] = "{$n} eil.: įveskite galiojimo datą."; }
                elseif ($l->expiry_date->lte($i->invoice_date)) { $errors[] = "{$n} eil.: galiojimo data turi būti vėlesnė už sąskaitos datą."; }
                $mUnit = strtolower((string) ($l->rawMaterial?->unit ?: 'kg'));
                $iUnit = strtolower(rtrim((string) $l->unit, '.'));
                if (! ($l->qty_stock ?? 0) && $iUnit !== $mUnit) { $errors[] = "{$n} eil.: įveskite kiekį sistemos matu – {$mUnit} (sąskaitoje „{$l->unit}“)."; }
            }
            if ($l->kind === 'packaging' && ! $l->packaging_material_id) {
                $errors[] = "{$n} eil.: pasirinkite pakuotę.";
            }
        }
        if ($errors) {
            return response()->json(['message' => implode(' ', $errors)], 422);
        }
        $userId = $request->user()?->id;
        DB::transaction(function () use ($i, $userId) {
            foreach ($i->lines as $k => $l) {
                if (! in_array($l->kind, ['material', 'packaging'], true) || $l->material_batch_id || $l->packaging_batch_id) {
                    continue;
                }
                $qty = (float) ($l->qty_stock ?: $l->qty);
                if ($qty <= 0) {
                    continue;
                }
                $bn = $l->batch_number ?: $this->batchNumber($i, $k);
                $common = ['received_date' => $i->invoice_date, 'supplier' => $i->supplier_name, 'invoice_number' => $i->number,
                    'unit_cost_eur' => round((float) $l->line_net / $qty, 4), 'created_by_id' => $userId];
                if ($l->kind === 'material') {
                    $b = MaterialBatch::create([...$common, 'raw_material_id' => $l->raw_material_id, 'warehouse_id' => $l->warehouse_id,
                        'batch_number' => $bn, 'qty_received_kg' => $qty, 'expiry_date' => $l->expiry_date]);
                    $l->update(['material_batch_id' => $b->id, 'batch_number' => $bn]);
                } else {
                    $b = PackagingBatch::create([...$common, 'packaging_material_id' => $l->packaging_material_id, 'batch_number' => $bn, 'qty_received' => $qty]);
                    $l->update(['packaging_batch_id' => $b->id, 'batch_number' => $bn]);
                }
            }
            $i->update(['status' => 'confirmed']);
        });

        return $this->show($i->id);
    }

    /** Unikalus partijos Nr.: sąskaitos Nr. + eilutė (jei užimtas - pridedama raidė). */
    private function batchNumber(PurchaseInvoice $i, int $k): string
    {
        $base = mb_substr(preg_replace('/[^A-Za-z0-9\-\/]+/', '', $i->number) ?: 'S'.$i->id, 0, 44).'-'.($k + 1);
        $bn = $base;
        $n = 0;
        while (MaterialBatch::where('batch_number', $bn)->exists() || PackagingBatch::where('batch_number', $bn)->exists()) {
            $bn = $base.chr(65 + ($n++ % 26)).($n > 26 ? $n : '');
        }

        return $bn;
    }

    /** Atšaukimas: partijos ištrinamos, jei jos dar nenaudotos ir neįspajamotos. */
    public function unconfirm(int $id)
    {
        $i = PurchaseInvoice::with('lines')->findOrFail($id);
        if ($i->status !== 'confirmed') {
            return response()->json(['message' => 'Sąskaita nepatvirtinta.'], 422);
        }
        if ($i->is_locked) {
            return response()->json(['message' => 'Sąskaita įspajamota – pirma atrakinkite.'], 423);
        }
        $mIds = $i->lines->pluck('material_batch_id')->filter()->all();
        $pIds = $i->lines->pluck('packaging_batch_id')->filter()->all();
        if (MaterialBatch::whereIn('id', $mIds)->where('is_locked', true)->exists() || PackagingBatch::whereIn('id', $pIds)->where('is_locked', true)->exists()) {
            return response()->json(['message' => 'Dalis partijų įspajamotos – atšaukti negalima.'], 423);
        }
        if (MaterialUsage::whereIn('material_batch_id', $mIds)->exists() || DB::table('packing_usages')->whereIn('packaging_batch_id', $pIds)->exists()) {
            return response()->json(['message' => 'Sąskaitos partijos jau panaudotos gamyboje ar pakavime – atšaukti negalima. Pataisykite partiją „Partijose“.'], 422);
        }
        try {
            DB::transaction(function () use ($i, $mIds, $pIds) {
                PurchaseInvoiceLine::where('purchase_invoice_id', $i->id)->update(['material_batch_id' => null, 'packaging_batch_id' => null]);
                MaterialBatch::whereIn('id', $mIds)->get()->each->delete();
                PackagingBatch::whereIn('id', $pIds)->get()->each->delete();
                $i->update(['status' => 'draft']);
            });
        } catch (QueryException) {
            return response()->json(['message' => 'Partijos jau naudojamos kituose dokumentuose – atšaukti negalima.'], 422);
        }

        return $this->show($i->id);
    }

    public function lock(int $id)
    {
        $i = PurchaseInvoice::findOrFail($id);
        $i->update(['is_locked' => ! $i->is_locked]);

        return $this->show($i->id);
    }

    public function destroy(int $id)
    {
        $i = PurchaseInvoice::findOrFail($id);
        if ($i->status === 'confirmed') {
            return response()->json(['message' => 'Patvirtintą sąskaitą pirma atšaukite.'], 422);
        }
        $path = $i->file_path;
        $i->delete();
        if ($path) {
            Storage::disk('local')->delete($path);
        }

        return response()->noContent();
    }

    /** Suvestinė pagal tiekėją ir mėnesį (sąskaitų registras vietoj Pragmos pirkimų žurnalo). */
    public function summary(Request $request)
    {
        $d = $request->validate(['from' => 'required|date', 'to' => 'required|date']);

        return PurchaseInvoice::whereBetween('invoice_date', [$d['from'], $d['to']])
            ->groupBy('supplier_name')
            ->select('supplier_name', DB::raw('COUNT(*) as invoices'), DB::raw('SUM(net) as net'), DB::raw('SUM(vat) as vat'), DB::raw('SUM(gross) as gross'),
                DB::raw("SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END) as drafts"))
            ->orderByDesc('gross')->get();
    }
}
