<?php

namespace App\Models;

use App\Models\Concerns\Auditable;
use Illuminate\Database\Eloquent\Model;

/** Kiaušinių mušimas: sveiki kiaušiniai (vnt.) -> kiaušinių masės partija (kg). */
class EggBreaking extends Model
{
    use Auditable;

    protected $guarded = ['id'];

    protected $casts = [
        'break_date' => 'date:Y-m-d', 'eggs_count' => 'integer', 'buckets_full' => 'integer',
        'bucket_kg' => 'float', 'extra_kg' => 'float', 'mass_kg' => 'float', 'expected_mass_kg' => 'float', 'shells_kg' => 'float',
        'avg_egg_g' => 'float', 'cost_eur' => 'float', 'is_locked' => 'boolean',
    ];

    public function auditLabel(): string
    {
        return "Kiaušinių mušimas {$this->number}";
    }

    public function sources()
    {
        return $this->hasMany(EggBreakingSource::class);
    }

    public function worker()
    {
        return $this->belongsTo(Worker::class);
    }

    public function massBatch()
    {
        return $this->belongsTo(MaterialBatch::class, 'mass_batch_id');
    }
}
