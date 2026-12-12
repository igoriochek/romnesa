<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class RestaurantSaleLine extends Model
{
    protected $guarded = ['id'];

    protected $casts = ['qty' => 'float', 'stock' => 'array'];

    public function period()
    {
        return $this->belongsTo(RestaurantPeriod::class, 'restaurant_period_id');
    }

    public function packedProduct()
    {
        return $this->belongsTo(PackedProduct::class);
    }
}
