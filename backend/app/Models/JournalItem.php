<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** Žurnalo objektas / patikrinimo punktas (patalpa, įrenginys, reikalavimas, stiklo objektas). */
class JournalItem extends Model
{
    protected $guarded = ['id'];

    protected $casts = ['qty' => 'integer'];

    public function journal()
    {
        return $this->belongsTo(Journal::class);
    }
}
