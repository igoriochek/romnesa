<?php

namespace App\Models;

use App\Models\Concerns\Auditable;
use Illuminate\Database\Eloquent\Model;

/** Paskirstymas iš tarpinio sandėlio (BLS) parduotuvei - „Romnesos“ sandėlio likučio nemažina. */
class IntermediateDistribution extends Model
{
    use Auditable;

    protected $guarded = ['id'];

    protected $casts = [
        'distribution_date' => 'date:Y-m-d',
        'qty_units' => 'integer',
        'qty_kg' => 'float',
        'is_locked' => 'boolean',
    ];

    public function auditLabel(): string
    {
        return 'BLS paskirstymas '.($this->destination ?? '').' '.$this->distribution_date?->toDateString();
    }

    public function shop()
    {
        return $this->belongsTo(Shop::class);
    }

    public function packedProduct()
    {
        return $this->belongsTo(PackedProduct::class);
    }
}
