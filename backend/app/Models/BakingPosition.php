<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** Šakočių kepimo pozicija (rūšis + svoris). Įkainis – iš susieto darbo. */
class BakingPosition extends Model
{
    protected $guarded = ['id'];

    protected $casts = [
        'unit_kg' => 'float',
        'is_active' => 'boolean',
    ];

    public function productionProduct()
    {
        return $this->belongsTo(ProductionProduct::class);
    }

    public function operation()
    {
        return $this->belongsTo(WorkOperation::class, 'work_operation_id');
    }
}
