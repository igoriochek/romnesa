<?php

namespace App\Models;

use App\Models\Concerns\Auditable;
use Illuminate\Database\Eloquent\Model;

/** Automobilio kelionės lapas (viena diena / išvykimas). */
class TripSheet extends Model
{
    use Auditable;

    protected $guarded = ['id'];

    protected $casts = [
        'trip_date' => 'date:Y-m-d',
        'odometer_start' => 'integer',
        'odometer_end' => 'integer',
        'km' => 'integer',
        'fuel_norm_l100' => 'float',
        'fuel_start_l' => 'float',
        'fuel_bought_l' => 'float',
        'fuel_used_l' => 'float',
        'fuel_end_l' => 'float',
        'is_locked' => 'boolean',
    ];

    public function auditLabel(): string
    {
        return 'Kelionės lapas '.($this->vehicle?->plate ?? '#'.$this->vehicle_id).' '.$this->trip_date?->toDateString();
    }

    public function vehicle()
    {
        return $this->belongsTo(Vehicle::class);
    }
}
