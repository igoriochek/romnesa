<?php

namespace App\Models;

use App\Models\Concerns\Auditable;
use Illuminate\Database\Eloquent\Model;

/** Restorano mėnesio pardavimai („Presta“) -> išdavimo iš gamybos dokumentas. */
class RestaurantPeriod extends Model
{
    use Auditable;

    protected $guarded = ['id'];

    protected $casts = ['doc_date' => 'date:Y-m-d', 'imported_at' => 'datetime', 'posted_at' => 'datetime'];

    public function auditLabel(): string
    {
        return "Restorano pardavimai {$this->period}";
    }

    public function lines()
    {
        return $this->hasMany(RestaurantSaleLine::class)->orderBy('workshop')->orderBy('presta_name');
    }
}
