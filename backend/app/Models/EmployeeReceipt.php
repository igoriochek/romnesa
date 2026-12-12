<?php

namespace App\Models;

use App\Models\Concerns\Auditable;
use Illuminate\Database\Eloquent\Model;

/** Prekių išdavimo iš sandėlio kvitas (darbuotojų pirkimai). */
class EmployeeReceipt extends Model
{
    use Auditable;

    public const METHODS = ['salary' => 'Iš darbo užmokesčio', 'cash' => 'Sandėlio kasoje'];

    protected $guarded = ['id'];

    protected $casts = [
        'receipt_date' => 'date:Y-m-d', 'paid_at' => 'date:Y-m-d', 'annulled_at' => 'datetime',
        'total_eur' => 'float', 'is_locked' => 'boolean',
    ];

    public function auditLabel(): string
    {
        return "Darbuotojo kvitas {$this->number}";
    }

    public function lines()
    {
        return $this->hasMany(EmployeeReceiptLine::class)->orderBy('id');
    }

    public function worker()
    {
        return $this->belongsTo(Worker::class);
    }
}
