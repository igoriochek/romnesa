<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class EmployeeReceiptLine extends Model
{
    protected $guarded = ['id'];

    protected $casts = ['qty' => 'float', 'price_eur' => 'float', 'amount_eur' => 'float', 'stock' => 'array'];

    public function receipt()
    {
        return $this->belongsTo(EmployeeReceipt::class, 'employee_receipt_id');
    }
}
