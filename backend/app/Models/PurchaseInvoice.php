<?php

namespace App\Models;

use App\Models\Concerns\Auditable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

/** Pirkimo sąskaita (tiekėjo PVM sąskaita faktūra) su skenuotu failu. */
class PurchaseInvoice extends Model
{
    use Auditable;

    protected $guarded = ['id'];

    protected $hidden = ['file_path', 'ocr_text'];

    protected $casts = [
        'invoice_date' => 'date:Y-m-d',
        'due_date' => 'date:Y-m-d',
        'net' => 'float',
        'vat' => 'float',
        'gross' => 'float',
        'is_locked' => 'boolean',
    ];

    public function auditLabel(): string
    {
        return "Sąskaita {$this->number} ({$this->supplier_name})";
    }

    /**
     * Sąskaitos failas saugomas UŽŠIFRUOTAS (APP_KEY) atsitiktiniu pavadinimu: hostingas statinius failus
     * gali atiduoti tiesiogiai iš projekto aplanko, todėl net atspėtas adresas neatskleidžia turinio.
     */
    public static function storeEncrypted(string $contents): string
    {
        $path = 'purchase-invoices/'.now()->format('Y/m').'/'.Str::random(40).'.enc';
        Storage::disk('local')->put($path, Crypt::encryptString(base64_encode($contents)));

        return $path;
    }

    /** Failo turinys (iššifruotas; seni nešifruoti failai – kaip yra). */
    public function fileContents(): string
    {
        $raw = (string) Storage::disk('local')->get($this->file_path);

        return str_ends_with($this->file_path, '.enc') ? base64_decode(Crypt::decryptString($raw)) : $raw;
    }

    public function lines()
    {
        return $this->hasMany(PurchaseInvoiceLine::class)->orderBy('sort_order')->orderBy('id');
    }
}
