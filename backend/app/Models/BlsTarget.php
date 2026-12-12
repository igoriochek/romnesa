<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** Norimas produkto likutis BLS po pristatymo (pristatymo plano pagrindas). */
class BlsTarget extends Model
{
    protected $guarded = ['id'];

    protected $casts = ['target_kg' => 'float'];
}
