<?php

namespace App\Models;

use App\Models\Concerns\Auditable;
use Illuminate\Database\Eloquent\Model;

/** Darbuotojams taikoma pardavimo kaina (žaliavai arba fasavimo rūšiai). */
class EmployeePrice extends Model
{
    use Auditable;

    protected $guarded = ['id'];

    protected $casts = ['price_eur' => 'float'];

    public function auditLabel(): string
    {
        return "Darbuotojų kaina #{$this->id}";
    }
}
