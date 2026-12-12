<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** „Presta“ prekės kodo / pavadinimo susiejimas su gamybos programos gaminio kortele. */
class PrestaMapping extends Model
{
    protected $guarded = ['id'];

    public static function keyOf(?string $code, string $name): string
    {
        $c = trim((string) $code);

        return $c !== '' ? 'kodas:'.mb_strtolower($c) : 'pav:'.mb_strtolower(preg_replace('/\s+/', ' ', trim($name)));
    }
}
