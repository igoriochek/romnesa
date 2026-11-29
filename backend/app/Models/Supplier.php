<?php

namespace App\Models;

use App\Models\Concerns\Auditable;
use Illuminate\Database\Eloquent\Model;

/** Tiekėjas eksportui į Pragmą: pavadinimas (kaip gavimuose) ir įmonės kodas. */
class Supplier extends Model
{
    use Auditable;

    protected $guarded = ['id'];

    public function auditLabel(): string
    {
        return 'Tiekėjas '.$this->name;
    }
}
