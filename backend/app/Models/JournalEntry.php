<?php

namespace App\Models;

use App\Models\Concerns\Auditable;
use Illuminate\Database\Eloquent\Model;

/** Žurnalo įrašas. */
class JournalEntry extends Model
{
    use Auditable;

    protected $guarded = ['id'];

    protected $casts = [
        'entry_date' => 'date:Y-m-d',
        'temperature' => 'float',
        'humidity' => 'float',
        'qty' => 'integer',
        'data' => 'array',
        'is_deviation' => 'boolean',
        'is_locked' => 'boolean',
    ];

    public function auditLabel(): string
    {
        return 'Žurnalo įrašas '.($this->journal?->code ?? '#'.$this->journal_id).' '.$this->entry_date?->toDateString();
    }

    public function journal()
    {
        return $this->belongsTo(Journal::class);
    }

    public function item()
    {
        return $this->belongsTo(JournalItem::class, 'journal_item_id');
    }
}
