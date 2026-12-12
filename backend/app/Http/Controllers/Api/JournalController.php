<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Journal;
use App\Models\JournalEntry;
use App\Models\JournalItem;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Elektroniniai maisto saugos žurnalai: žurnalų nustatymai, objektai, įrašai su filtrais,
 * nukrypimai (temperatūra už ribų, neigiamas įvertinimas).
 */
class JournalController extends Controller
{
    /** Žurnalų sąrašas su objektais ir laikotarpio statistika. */
    public function index(Request $request)
    {
        $d = $request->validate(['from' => 'nullable|date', 'to' => 'nullable|date']);
        $from = $d['from'] ?? now()->startOfMonth()->toDateString();
        $to = $d['to'] ?? now()->toDateString();
        $stats = JournalEntry::whereBetween('entry_date', [$from, $to])
            ->groupBy('journal_id')
            ->select('journal_id', DB::raw('COUNT(*) as entries'), DB::raw('SUM(is_deviation) as deviations'), DB::raw('MAX(entry_date) as last_date'))
            ->get()->keyBy('journal_id');
        $span = JournalEntry::groupBy('journal_id')->select('journal_id', DB::raw('MIN(entry_date) as first_d'), DB::raw('MAX(entry_date) as last_d'))->get()->keyBy('journal_id');
        $today = JournalEntry::where('entry_date', now()->toDateString())->groupBy('journal_id')->select('journal_id', DB::raw('COUNT(*) as c'))->pluck('c', 'journal_id');

        return Journal::with('items')->orderBy('cech')->orderBy('sort_order')->get()->map(fn ($j) => [
            ...$j->toArray(),
            'period_entries' => (int) ($stats[$j->id]->entries ?? 0),
            'period_deviations' => (int) ($stats[$j->id]->deviations ?? 0),
            'last_entry_date' => isset($span[$j->id]) ? substr((string) $span[$j->id]->last_d, 0, 10) : null,
            // elektroninis žurnalas pradėtas vesti nuo pirmo įrašo – ankstesnės dienos neužpildytomis nelaikomos
            'first_entry_date' => isset($span[$j->id]) ? substr((string) $span[$j->id]->first_d, 0, 10) : null,
            'today_entries' => (int) ($today[$j->id] ?? 0),
        ]);
    }

    /** Įrašai su filtrais (vienas žurnalas arba visi). */
    public function entries(Request $request)
    {
        $d = $request->validate([
            'journal_id' => 'nullable|integer',
            'cech' => 'nullable|in:sakociai,kulinarija',
            'from' => 'nullable|date',
            'to' => 'nullable|date',
            'item_id' => 'nullable|integer',
            'responsible' => 'nullable|string|max:100',
            'deviations' => 'nullable|boolean',
            'q' => 'nullable|string|max:100',
        ]);

        return JournalEntry::with(['journal:id,code,name,cech,kind,temp_min,temp_max,humidity_max', 'item:id,section,name,qty'])
            ->when($d['journal_id'] ?? null, fn ($q, $v) => $q->where('journal_id', $v))
            ->when($d['cech'] ?? null, fn ($q, $v) => $q->whereHas('journal', fn ($j) => $j->where('cech', $v)))
            ->when($d['from'] ?? null, fn ($q, $v) => $q->where('entry_date', '>=', $v))
            ->when($d['to'] ?? null, fn ($q, $v) => $q->where('entry_date', '<=', $v))
            ->when($d['item_id'] ?? null, fn ($q, $v) => $q->where('journal_item_id', $v))
            ->when($d['responsible'] ?? null, fn ($q, $v) => $q->where('responsible', 'like', '%'.$v.'%'))
            ->when($request->boolean('deviations'), fn ($q) => $q->where('is_deviation', true))
            ->when($d['q'] ?? null, fn ($q, $v) => $q->where(fn ($w) => $w->where('notes', 'like', "%$v%")->orWhere('data', 'like', "%$v%")->orWhere('responsible', 'like', "%$v%")))
            ->orderByDesc('entry_date')->orderByDesc('entry_time')->orderByDesc('id')
            ->limit(2000)->get();
    }

    /**
     * Naujas įrašas. Patikrinimų sąrašui galima siųsti kelis objektus iš karto (items[]),
     * temperatūrų žurnalui - temperature/humidity, laisvos formos - data{}.
     */
    public function store(Request $request)
    {
        $d = $request->validate([
            'journal_id' => 'required|exists:journals,id',
            'entry_date' => 'required|date|before_or_equal:'.today('Europe/Vilnius')->toDateString(),
            'entry_time' => ['nullable', 'regex:/^\d{1,2}:\d{2}$/'],
            'temperature' => 'nullable|numeric|between:-60,150',
            'humidity' => 'nullable|numeric|between:0,100',
            'result' => 'nullable|string|max:20',
            'data' => 'nullable|array',
            'data.*' => 'nullable|string|max:255',
            'responsible' => 'required|string|max:100',
            'notes' => 'nullable|string|max:255',
            'items' => 'nullable|array|max:300',
            'items.*.journal_item_id' => 'required|integer',
            'items.*.result' => 'nullable|string|max:20',
            'items.*.qty' => 'nullable|integer|min:0|max:100000',
            'items.*.notes' => 'nullable|string|max:255',
        ], ['entry_date.before_or_equal' => 'Įrašo data negali būti ateityje.']);
        $j = Journal::findOrFail($d['journal_id']);
        $base = [
            'journal_id' => $j->id, 'entry_date' => $d['entry_date'], 'entry_time' => $d['entry_time'] ?? null,
            'data' => $d['data'] ?? null, 'responsible' => trim($d['responsible']), 'created_by_id' => $request->user()?->id,
        ];

        if ($j->kind === 'temperature') {
            if (! isset($d['temperature'])) {
                return response()->json(['message' => 'Įveskite temperatūrą.'], 422);
            }
            $e = JournalEntry::create([...$base, 'temperature' => $d['temperature'], 'humidity' => $d['humidity'] ?? null, 'notes' => $d['notes'] ?? null,
                'is_deviation' => $j->isDeviation((float) $d['temperature'], isset($d['humidity']) ? (float) $d['humidity'] : null, null)]);

            return response()->json([$e], 201);
        }

        if ($j->kind === 'checklist') {
            $rows = array_values(array_filter($d['items'] ?? [], fn ($i) => ($i['result'] ?? '') !== '' || isset($i['qty'])));
            if (! $rows) {
                return response()->json(['message' => 'Pažymėkite bent vieno objekto vertinimą.'], 422);
            }
            $valid = JournalItem::where('journal_id', $j->id)->pluck('id')->all();
            $allowed = $j->results ?: ['atitinka', 'neatitinka'];
            foreach ($rows as $r) {
                if (! in_array((int) $r['journal_item_id'], $valid, true)) {
                    return response()->json(['message' => 'Objektas nepriklauso šiam žurnalui.'], 422);
                }
                if (($r['result'] ?? null) && ! in_array($r['result'], $allowed, true)) {
                    return response()->json(['message' => 'Neleistinas vertinimas.'], 422);
                }
            }
            $out = DB::transaction(fn () => array_map(fn ($r) => JournalEntry::create([...$base,
                'journal_item_id' => $r['journal_item_id'], 'result' => $r['result'] ?? null, 'qty' => $r['qty'] ?? null,
                'notes' => ($r['notes'] ?? null) ?: ($d['notes'] ?? null),
                'is_deviation' => $j->isDeviation(null, null, $r['result'] ?? null)]), $rows));

            return response()->json($out, 201);
        }

        $e = JournalEntry::create([...$base, 'result' => $d['result'] ?? null, 'notes' => $d['notes'] ?? null,
            'is_deviation' => $j->isDeviation(null, null, $d['result'] ?? null)]);

        return response()->json([$e], 201);
    }

    public function lock(int $id)
    {
        return JournalEntry::findOrFail($id)->toggleLock();
    }

    public function destroy(int $id)
    {
        $e = JournalEntry::findOrFail($id);
        if ($e->is_locked) {
            return response()->json(['message' => 'Įrašas įspajamotas – trinti negalima.'], 423);
        }
        $e->delete();

        return response()->noContent();
    }

    /** Žurnalo nustatymai (ribos, dažnumas, vieta, pastabos). Esami įrašai neperskaičiuojami. */
    public function update(Request $request, int $id)
    {
        $j = Journal::findOrFail($id);
        $d = $request->validate([
            'name' => 'sometimes|required|string|max:200',
            'frequency' => 'nullable|string|max:120',
            'location' => 'nullable|string|max:200',
            'temp_min' => 'nullable|numeric|between:-60,150',
            'temp_max' => 'nullable|numeric|between:-60,150',
            'humidity_max' => 'nullable|numeric|between:0,100',
            'records_humidity' => 'sometimes|boolean',
            'notes' => 'nullable|string|max:2000',
            'is_active' => 'sometimes|boolean',
        ]);
        if (isset($d['temp_min'], $d['temp_max']) && $d['temp_min'] > $d['temp_max']) {
            return response()->json(['message' => 'Apatinė riba negali būti didesnė už viršutinę.'], 422);
        }
        $j->update($d);

        return $j->load('items');
    }

    public function storeItem(Request $request, int $id)
    {
        $j = Journal::findOrFail($id);
        $d = $request->validate(['section' => 'nullable|string|max:120', 'name' => 'required|string|max:255', 'frequency' => 'nullable|string|max:60', 'qty' => 'nullable|integer|min:0|max:100000']);

        return response()->json(JournalItem::create([...$d, 'journal_id' => $j->id, 'sort_order' => (int) $j->items()->max('sort_order') + 1]), 201);
    }

    public function updateItem(Request $request, int $id)
    {
        $it = JournalItem::findOrFail($id);
        $it->update($request->validate(['section' => 'nullable|string|max:120', 'name' => 'sometimes|required|string|max:255', 'frequency' => 'nullable|string|max:60', 'qty' => 'nullable|integer|min:0|max:100000']));

        return $it;
    }

    public function destroyItem(int $id)
    {
        $it = JournalItem::findOrFail($id);
        if (JournalEntry::where('journal_item_id', $it->id)->exists()) {
            return response()->json(['message' => 'Objektas jau turi įrašų – jo trinti negalima (galite pervadinti).'], 422);
        }
        $it->delete();

        return response()->noContent();
    }

    public function storageConditions()
    {
        return DB::table('storage_conditions')->orderBy('sort_order')->get();
    }
}
