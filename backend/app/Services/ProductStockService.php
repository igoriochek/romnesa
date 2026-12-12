<?php

namespace App\Services;

use App\Models\ProductMovement;

/**
 * Pagamintos produkcijos likučiai sandėliuose.
 * Likutis = pack_in + move(į sandėlį) - move(iš sandėlio) - ship_out(iš sandėlio).
 */
class ProductStockService
{
    /** Likučiai pagal (packed_product_id, l_week_id, warehouse_id). */
    public function balances(): array
    {
        $rows = ProductMovement::select([
                'packed_product_id', 'l_week_id',
                'warehouse_from_id', 'warehouse_to_id', 'qty_units', 'qty_kg',
            ])->get();

        $balances = [];

        foreach ($rows as $m) {
            if ($m->warehouse_to_id) {
                $k = $m->packed_product_id . '|' . $m->l_week_id . '|' . $m->warehouse_to_id;
                $balances[$k]['units'] = ($balances[$k]['units'] ?? 0) + $m->qty_units;
                $balances[$k]['kg']    = round(($balances[$k]['kg'] ?? 0) + (float) $m->qty_kg, 3);
            }
            if ($m->warehouse_from_id) {
                $k = $m->packed_product_id . '|' . $m->l_week_id . '|' . $m->warehouse_from_id;
                $balances[$k]['units'] = ($balances[$k]['units'] ?? 0) - $m->qty_units;
                $balances[$k]['kg']    = round(($balances[$k]['kg'] ?? 0) - (float) $m->qty_kg, 3);
            }
        }

        return $balances;
    }

    /**
     * Nurašymo planas FIFO: seniausia L savaitė pirma (nurodytame sandėlyje arba visuose).
     * Skaičiuojama vienetais (jei nurodyti), kitaip – kilogramais (kintamo svorio prekės).
     * kg vienetais nurašant – proporcingai likučio vidutiniam vieneto svoriui (arba nurodytam unitKg).
     *
     * @return array{rows: array<int, array{l_week_id:int, warehouse_id:int, units:int, kg:float}>, short_units:int, short_kg:float}
     */
    public function allocate(int $packedProductId, int $units, float $kg, ?int $warehouseId = null, ?float $unitKg = null): array
    {
        $order = \App\Models\LWeek::orderBy('year')->orderBy('week_number')->pluck('id')->flip();
        $whOrder = \App\Models\Warehouse::orderBy('sort_order')->orderBy('id')->pluck('id')->flip();
        $cands = [];
        foreach ($this->balances() as $key => $b) {
            [$pp, $lw, $wh] = array_map('intval', explode('|', $key));
            if ($pp !== $packedProductId || ($warehouseId && $wh !== $warehouseId) || ($b['units'] <= 0 && $b['kg'] <= 0.0005)) {
                continue;
            }
            $cands[] = ['l_week_id' => $lw, 'warehouse_id' => $wh, 'units' => (int) $b['units'], 'kg' => (float) $b['kg']];
        }
        usort($cands, fn ($a, $b) => [$order[$a['l_week_id']] ?? 0, $whOrder[$a['warehouse_id']] ?? 0] <=> [$order[$b['l_week_id']] ?? 0, $whOrder[$b['warehouse_id']] ?? 0]);
        $rows = [];
        $needU = $units;
        $needK = round($kg, 3);
        foreach ($cands as $c) {
            if ($units > 0) {
                if ($needU <= 0) {
                    break;
                }
                $take = min($c['units'], $needU);
                if ($take <= 0) {
                    continue;
                }
                $per = $unitKg ?: ($c['units'] > 0 ? $c['kg'] / $c['units'] : 0);
                $tk = $take === $c['units'] ? $c['kg'] : round(min($c['kg'], $take * $per), 3);
                $rows[] = ['l_week_id' => $c['l_week_id'], 'warehouse_id' => $c['warehouse_id'], 'units' => $take, 'kg' => round($tk, 3)];
                $needU -= $take;
            } else {
                if ($needK <= 0.0005) {
                    break;
                }
                $tk = round(min($c['kg'], $needK), 3);
                if ($tk <= 0) {
                    continue;
                }
                $rows[] = ['l_week_id' => $c['l_week_id'], 'warehouse_id' => $c['warehouse_id'], 'units' => 0, 'kg' => $tk];
                $needK = round($needK - $tk, 3);
            }
        }

        return ['rows' => $rows, 'short_units' => max(0, $needU), 'short_kg' => $units > 0 ? 0.0 : max(0.0, $needK)];
    }

    /** Likučiai pagal produktą (visuose sandėliuose): vnt., kg. */
    public function totalsByProduct(?int $warehouseId = null): array
    {
        $out = [];
        foreach ($this->balances() as $key => $b) {
            [$pp, , $wh] = array_map('intval', explode('|', $key));
            if ($warehouseId && $wh !== $warehouseId) {
                continue;
            }
            $out[$pp]['units'] = ($out[$pp]['units'] ?? 0) + $b['units'];
            $out[$pp]['kg'] = round(($out[$pp]['kg'] ?? 0) + $b['kg'], 3);
        }

        return $out;
    }

    /** Konkretaus produkto/l-savaitės likutis sandėlyje. */
    public function balance(int $packedProductId, int $lWeekId, int $warehouseId): array
    {
        $b = $this->balances()["$packedProductId|$lWeekId|$warehouseId"] ?? ['units' => 0, 'kg' => 0.0];
        return ['qty_units' => $b['units'], 'qty_kg' => $b['kg']];
    }
}
