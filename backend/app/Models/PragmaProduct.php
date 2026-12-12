<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** Parduodama prekė iš Pragmos (Nom. Nr.) – pardavimų dokumentams ir pakuotų gaminių susiejimui. */
class PragmaProduct extends Model
{
    protected $guarded = ['id'];

    protected $casts = [
        'qty' => 'float',
        'avg_price_vat' => 'float',
        'sum_vat' => 'float',
        'sum_novat' => 'float',
    ];
}
