<?php

namespace App\Models;

use App\Models\Concerns\Auditable;
use Illuminate\Database\Eloquent\Model;

/** Maisto saugos (RVASVT) žurnalas: temperatūrų, patikrinimų sąrašo arba laisvos formos. */
class Journal extends Model
{
    use Auditable;

    protected $guarded = ['id'];

    protected $casts = [
        'temp_min' => 'float',
        'temp_max' => 'float',
        'humidity_max' => 'float',
        'records_humidity' => 'boolean',
        'fields' => 'array',
        'results' => 'array',
        'is_active' => 'boolean',
    ];

    public function auditLabel(): string
    {
        return 'Žurnalas '.$this->code.' '.$this->name;
    }

    public function items()
    {
        return $this->hasMany(JournalItem::class)->orderBy('sort_order')->orderBy('id');
    }

    public function entries()
    {
        return $this->hasMany(JournalEntry::class);
    }

    /** Ar įrašas yra nukrypimas (temperatūra už ribų, drėgmė virš ribos, neigiamas įvertinimas). */
    public function isDeviation(?float $temp, ?float $hum, ?string $result): bool
    {
        if ($temp !== null && (($this->temp_min !== null && $temp < $this->temp_min) || ($this->temp_max !== null && $temp > $this->temp_max))) {
            return true;
        }
        if ($hum !== null && $this->humidity_max !== null && $hum > $this->humidity_max) {
            return true;
        }

        return in_array($result, ['blogai', 'neatitinka', 'neatlikta'], true);
    }
}
