<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** Pirkimo sąskaitos eilutė (patvirtinus žaliavos / pakuotės eilutei sukuriama partija). */
class PurchaseInvoiceLine extends Model
{
    protected $guarded = ['id'];

    protected $casts = [
        'expiry_date' => 'date:Y-m-d',
        'qty' => 'float',
        'qty_stock' => 'float',
        'unit_price' => 'float',
        'discount_pct' => 'float',
        'line_net' => 'float',
        'vat_rate' => 'float',
    ];

    public function invoice()
    {
        return $this->belongsTo(PurchaseInvoice::class, 'purchase_invoice_id');
    }

    public function rawMaterial()
    {
        return $this->belongsTo(RawMaterial::class);
    }

    public function packagingMaterial()
    {
        return $this->belongsTo(PackagingMaterial::class);
    }
}
