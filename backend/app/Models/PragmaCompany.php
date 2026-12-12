<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** Įmonė iš „Pragmos“ tiekėjų / pirkėjų sąrašo (įmonės kodui rasti pagal pavadinimą). */
class PragmaCompany extends Model
{
    protected $guarded = ['id'];

    protected $casts = ['is_customer' => 'boolean'];

    private const LEGAL = ['UAB', 'AB', 'SIA', 'AS', 'MB', 'VSI', 'II', 'ZUB', 'BV', 'NV', 'GMBH', 'OHG', 'KG', 'OU', 'OY', 'LTD', 'LLC',
        'INC', 'SPZOO', 'SP', 'ZOO', 'SRO', 'SA', 'SAS', 'SRL', 'APS', 'AB', 'IMONE', 'BENDROVE', 'UZDAROJI', 'AKCINE'];

    /** Pavadinimo normalizavimas: didžiosios raidės be diakritikos, be kabučių, skyrybos ir teisinės formos. */
    public static function norm(?string $name): string
    {
        $s = mb_strtoupper(trim((string) $name));
        $s = strtr($s, ['Ą' => 'A', 'Č' => 'C', 'Ę' => 'E', 'Ė' => 'E', 'Į' => 'I', 'Š' => 'S', 'Ų' => 'U', 'Ū' => 'U', 'Ž' => 'Z',
            'Ā' => 'A', 'Ē' => 'E', 'Ī' => 'I', 'Ō' => 'O', 'Ģ' => 'G', 'Ķ' => 'K', 'Ļ' => 'L', 'Ņ' => 'N', 'Ä' => 'A', 'Ö' => 'O', 'Ü' => 'U', 'Õ' => 'O', 'ß' => 'SS']);
        $s = str_replace(['SP. Z O.O.', 'SP.Z O.O.', 'SP. Z O. O.', 'B.V.', 'N.V.', 'S.R.O.', 'S.A.'], [' SPZOO ', ' SPZOO ', ' SPZOO ', ' BV ', ' NV ', ' SRO ', ' SA '], $s);
        $s = preg_replace('/[^A-Z0-9]+/', ' ', $s);
        $words = array_filter(explode(' ', $s), fn ($w) => $w !== '' && ! in_array($w, self::LEGAL, true));

        return implode(' ', $words);
    }

    /** Įmonės kodas iš Pragmos lauko (pvz. „123033512/“, „110443493.“ -> skaitmenys ir raidės). */
    public static function cleanCode(?string $code): ?string
    {
        if ($code === null) {
            return null;
        }
        if (preg_match('/[A-Za-z]{0,4}\d[\dA-Za-z]{4,}/', $code, $m)) {
            return strtoupper($m[0]);
        }

        return null;
    }
}
