<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** Mušimo operacijoje panaudota sveikų kiaušinių partija (atsekamumui). */
class EggBreakingSource extends Model
{
    protected $guarded = ['id'];

    protected $casts = ['qty' => 'integer'];

    public function batch()
    {
        return $this->belongsTo(MaterialBatch::class, 'material_batch_id');
    }

    public function breaking()
    {
        return $this->belongsTo(EggBreaking::class, 'egg_breaking_id');
    }
}
