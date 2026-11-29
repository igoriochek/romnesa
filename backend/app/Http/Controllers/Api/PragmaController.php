<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\MaterialBatch;
use App\Models\PackagingBatch;
use App\Models\PragmaCompany;
use Illuminate\Support\Facades\DB;
use App\Models\Supplier;
use Illuminate\Http\Request;

/**
 * Eksportas į „Pragma 3.2“ (standartinis įkėlimo formatas, pajamavimo dokumentai).
 * Serveris grąžina sugrupuotus duomenis su įspėjimais; tekstinius failus (Windows-1257, TAB, CRLF)
 * sudaro naršyklė, kad buhalterė galėtų parinkti dešimtainį skyriklį ir numatytąsias reikšmes.
 */
class PragmaController extends Controller
{
    /**
     * Pirkimai (žaliavų ir pakuočių gavimai) laikotarpyje, sugrupuoti pagal tiekėją ir sąskaitos Nr.
     * Viena tiekėjo sąskaita = vienas pajamavimo dokumentas.
     */
    public function purchases(Request $request)
    {
        $d = $request->validate([
            'from' => 'required|date',
            'to' => 'required|date|after_or_equal:from',
            'packaging' => 'sometimes|boolean',
        ]);
        $sup = Supplier::all()->keyBy('name');

        $lines = MaterialBatch::with('rawMaterial')
            ->whereBetween('received_date', [$d['from'], $d['to']])
            ->orderBy('received_date')->orderBy('id')->get()
            ->map(fn ($b) => [
                'kind' => 'material',
                'batch_id' => $b->id,
                'batch_number' => $b->batch_number,
                'date' => $b->received_date->toDateString(),
                'supplier' => trim((string) $b->supplier),
                'invoice' => trim((string) $b->invoice_number),
                'name' => $b->rawMaterial?->name,
                'code' => $b->rawMaterial?->pragma_code,
                'item_id' => $b->raw_material_id,
                'qty' => (float) $b->qty_received_kg,
                'unit' => 'kg',
                'price' => $b->unit_cost_eur === null ? null : (float) $b->unit_cost_eur,
                'locked' => (bool) $b->is_locked,
            ]);

        if ($request->boolean('packaging')) {
            $lines = $lines->concat(PackagingBatch::with('packagingMaterial')
                ->whereBetween('received_date', [$d['from'], $d['to']])
                ->orderBy('received_date')->orderBy('id')->get()
                ->map(fn ($b) => [
                    'kind' => 'packaging',
                    'batch_id' => $b->id,
                    'batch_number' => $b->batch_number,
                    'date' => $b->received_date->toDateString(),
                    'supplier' => trim((string) $b->supplier),
                    'invoice' => trim((string) $b->invoice_number),
                    'name' => $b->packagingMaterial?->name,
                    'code' => $b->packagingMaterial?->code,
                    'item_id' => $b->packaging_material_id,
                    'qty' => (float) $b->qty_received,
                    'unit' => $b->packagingMaterial?->unit ?? 'vnt',
                    'price' => $b->unit_cost_eur === null ? null : (float) $b->unit_cost_eur,
                    'locked' => (bool) $b->is_locked,
                ]));
        }

        // tiekėjų kodai: įvesti ranka, kitaip - iš Pragmos įmonių sąrašo pagal pavadinimą
        $matched = $this->matchNames($lines->pluck('supplier')->filter()->unique()->values()->all());
        $docs = [];
        $skipped = [];
        foreach ($lines as $l) {
            if ($l['invoice'] === '' || $l['supplier'] === '') {
                $skipped[] = $l + ['reason' => $l['invoice'] === '' ? 'nenurodytas sąskaitos Nr.' : 'nenurodytas tiekėjas'];
                continue;
            }
            $key = mb_strtolower($l['supplier']).'|'.mb_strtolower($l['invoice']);
            $docs[$key] ??= [
                'supplier' => $l['supplier'],
                'company_code' => $matched[$l['supplier']]['code'] ?? null,
                'code_source' => $matched[$l['supplier']]['source'] ?? null,
                'correspondence' => $sup[$l['supplier']]->correspondence ?? null,
                'invoice' => $l['invoice'],
                'date' => $l['date'],
                'lines' => [],
            ];
            // dokumento data - anksčiausia sąskaitos gavimo data
            if ($l['date'] < $docs[$key]['date']) {
                $docs[$key]['date'] = $l['date'];
            }
            $docs[$key]['lines'][] = $l;
        }

        $docs = array_values(array_map(function ($doc) {
            $w = [];
            if (! $doc['company_code']) {
                $w[] = 'tiekėjui nenurodytas įmonės kodas';
            }
            foreach ($doc['lines'] as $l) {
                if (! $l['code']) {
                    $w[] = "„{$l['name']}“ neturi Pragmos Nom. Nr.";
                }
                if ($l['price'] === null) {
                    $w[] = "partijai {$l['batch_number']} neįvesta kaina";
                }
            }
            $doc['warnings'] = array_values(array_unique($w));
            $doc['net'] = round(array_sum(array_map(fn ($l) => round($l['qty'] * ($l['price'] ?? 0) + 1e-9, 2), $doc['lines'])), 2);

            return $doc;
        }, $docs));
        usort($docs, fn ($a, $b) => [$a['date'], $a['supplier']] <=> [$b['date'], $b['supplier']]);

        return ['documents' => $docs, 'skipped' => $skipped];
    }

    /** Tiekėjai: visi pavadinimai iš gavimų + įvesti įmonių kodai. */
    public function suppliers()
    {
        $names = MaterialBatch::whereNotNull('supplier')->distinct()->pluck('supplier')
            ->concat(PackagingBatch::whereNotNull('supplier')->distinct()->pluck('supplier'))
            ->map(fn ($n) => trim($n))->filter()->unique();
        $saved = Supplier::all()->keyBy('name');

        return $names->concat($saved->keys())->unique()->sort(SORT_NATURAL | SORT_FLAG_CASE)->values()
            ->pipe(function ($c) use ($saved) {
                $m = $this->matchNames($c->all());

                return $c->map(fn ($n) => ['name' => $n, 'company_code' => $saved[$n]->company_code ?? null, 'id' => $saved[$n]->id ?? null,
                    'correspondence' => $saved[$n]->correspondence ?? null,
                    'pragma_code' => ($m[$n]['source'] ?? null) === 'pragma' ? $m[$n]['code'] : null, 'pragma_match' => $m[$n]['matched'] ?? null]);
            });
    }

    public function saveSupplier(Request $request)
    {
        $d = $request->validate([
            'name' => 'required|string|max:150',
            'company_code' => ['nullable', 'string', 'max:20', 'regex:/^[0-9A-Za-z\-]+$/'],
            'correspondence' => 'nullable|string|max:60',
        ], ['company_code.regex' => 'Įmonės kodas gali turėti tik skaitmenis ir raides.']);
        $vals = [];
        if ($request->has('company_code')) {
            $vals['company_code'] = ($d['company_code'] ?? null) ?: null;
        }
        if ($request->has('correspondence')) {
            $vals['correspondence'] = ($d['correspondence'] ?? null) ?: null;
        }

        return Supplier::updateOrCreate(['name' => trim($d['name'])], $vals);
    }

    /**
     * Įmonių kodai pagal pavadinimą: pirmiausia įvesti ranka (suppliers), tada Pragmos sąraše
     * (normalizuotas trumpas arba pilnas pavadinimas; jei randami skirtingi kodai - nepriskiriama).
     *
     * @return array<string, array{code: string|null, source: string|null, matched: string|null}>
     */
    private function matchNames(array $names): array
    {
        $manual = Supplier::whereIn('name', $names)->whereNotNull('company_code')->pluck('company_code', 'name');
        $norms = [];
        foreach ($names as $n) {
            $norms[$n] = PragmaCompany::norm($n);
        }
        $want = array_values(array_unique(array_filter($norms)));
        $rows = $want ? PragmaCompany::whereNotNull('company_code')
            ->where(fn ($q) => $q->whereIn('norm_short', $want)->orWhereIn('norm_name', $want))
            ->get(['short_name', 'name', 'company_code', 'norm_short', 'norm_name']) : collect();
        $out = [];
        foreach ($names as $n) {
            if (isset($manual[$n])) {
                $out[$n] = ['code' => $manual[$n], 'source' => 'manual', 'matched' => null];
                continue;
            }
            $nn = $norms[$n];
            $hits = $nn === '' ? collect() : $rows->filter(fn ($r) => $r->norm_short === $nn || $r->norm_name === $nn);
            $codes = $hits->pluck('company_code')->unique()->values();
            $out[$n] = $codes->count() === 1
                ? ['code' => $codes[0], 'source' => 'pragma', 'matched' => $hits->first()->name ?: $hits->first()->short_name]
                : ['code' => null, 'source' => $codes->count() > 1 ? 'ambiguous' : null, 'matched' => null];
        }

        return $out;
    }

    /** Banko išrašo mokėtojų / gavėjų kodų paieška (failui Pragmai papildyti). */
    public function matchCompanies(Request $request)
    {
        $d = $request->validate(['names' => 'required|array|max:2000', 'names.*' => 'nullable|string|max:255']);

        return $this->matchNames(array_values(array_unique(array_filter(array_map('trim', $d['names'])))));
    }

    /** Pragmos įmonių sąrašo įkėlimas (iš Excel naršyklėje), dalimis; pirmoji dalis su replace=1 išvalo seną sąrašą. */
    public function importCompanies(Request $request)
    {
        $d = $request->validate([
            'replace' => 'sometimes|boolean',
            'rows' => 'required|array|max:2000',
            'rows.*.short_name' => 'required|string|max:100',
            'rows.*.name' => 'nullable|string|max:255',
            'rows.*.company_code' => 'nullable|string|max:60',
        ]);
        $now = now();
        $data = array_map(fn ($r) => [
            'short_name' => trim($r['short_name']),
            'name' => isset($r['name']) ? trim($r['name']) : null,
            'company_code' => PragmaCompany::cleanCode($r['company_code'] ?? null),
            'norm_short' => mb_substr(PragmaCompany::norm($r['short_name']), 0, 120),
            'norm_name' => isset($r['name']) ? mb_substr(PragmaCompany::norm($r['name']), 0, 255) : null,
            'created_at' => $now,
            'updated_at' => $now,
        ], $d['rows']);
        DB::transaction(function () use ($request, $data) {
            if ($request->boolean('replace')) {
                PragmaCompany::query()->delete();
            }
            foreach (array_chunk($data, 500) as $chunk) {
                PragmaCompany::insert($chunk);
            }
        });

        return $this->companiesInfo();
    }

    public function companiesInfo()
    {
        return [
            'total' => PragmaCompany::count(),
            'with_code' => PragmaCompany::whereNotNull('company_code')->count(),
            'updated_at' => PragmaCompany::max('updated_at'),
        ];
    }

    /** Gavimo kainos įvedimas iš eksporto lentelės (€/kg arba €/vnt.). Įspajamotos partijos nekeičiamos. */
    public function setPrice(Request $request)
    {
        $d = $request->validate([
            'kind' => 'required|in:material,packaging',
            'batch_id' => 'required|integer',
            'unit_cost_eur' => 'nullable|numeric|min:0|max:100000',
        ]);
        $b = $d['kind'] === 'material' ? MaterialBatch::findOrFail($d['batch_id']) : PackagingBatch::findOrFail($d['batch_id']);
        if ($b->is_locked) {
            return response()->json(['message' => 'Partija įspajamota (užrakinta) – kainos keisti negalima.'], 423);
        }
        $b->update(['unit_cost_eur' => $d['unit_cost_eur']]);

        return ['ok' => true, 'unit_cost_eur' => $b->unit_cost_eur];
    }
}
