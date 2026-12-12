<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class PackedProduct extends Model
{
    protected $guarded = ['id'];

    protected $casts = [
        'is_active' => 'boolean',
    ];

    public function productionProduct()
    {
        return $this->belongsTo(ProductionProduct::class);
    }

    /** Pakavimo specifikacija (medžiagos 1 vnt.). */
    public function specs()
    {
        return $this->hasMany(PackingSpec::class)->orderBy('sort_order')->orderBy('id');
    }

    public function movements()
    {
        return $this->hasMany(ProductMovement::class);
    }

    /** Vieno vieneto svoris, kg: svorio ribų vidurkis arba skaičius pavadinime („0,32kg“, „Depo 1 kg“). */
    public function unitKg(): ?float
    {
        $from = $this->weight_from_kg !== null ? (float) $this->weight_from_kg : null;
        $to = $this->weight_to_kg !== null ? (float) $this->weight_to_kg : null;
        if ($from && $to) {
            return round(($from + $to) / 2, 3);
        }
        if ($from || $to) {
            return $from ?: $to;
        }
        if (preg_match('/(\d+(?:[.,]\d+)?)\s*kg/i', $this->name, $m) || preg_match('/\b(0[.,]\d+|[1-5](?:[.,]\d+)?)\b/', $this->name, $m)) {
            return (float) str_replace(',', '.', $m[1]);
        }

        return null;
    }
}
