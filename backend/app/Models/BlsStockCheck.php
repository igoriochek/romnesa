<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** BLS programoje matomas likutis (pardavimų vadovės patikra) – palyginimui ir pristatymo planui. */
class BlsStockCheck extends Model
{
    protected $guarded = ['id'];

    protected $casts = ['check_date' => 'date:Y-m-d', 'qty_kg' => 'float', 'qty_units' => 'integer'];
}
