<?php

namespace App\Models;

use App\Models\Concerns\Auditable;
use Illuminate\Database\Eloquent\Model;

/** Automobilis kelionės lapams. */
class Vehicle extends Model
{
    use Auditable;

    protected $guarded = ['id'];

    protected $casts = [
        'fuel_norm_l100' => 'float',
        'fuel_norm_winter_l100' => 'float',
        'initial_fuel_l' => 'float',
        'initial_odometer' => 'integer',
        'is_active' => 'boolean',
    ];

    public function auditLabel(): string
    {
        return "Automobilis {$this->plate}";
    }

    public function tripSheets()
    {
        return $this->hasMany(TripSheet::class);
    }
}
