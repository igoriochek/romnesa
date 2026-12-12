<?php

use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\CrudController;
use App\Http\Controllers\Api\EggController;
use App\Http\Controllers\Api\EmployeeSaleController;
use App\Http\Controllers\Api\RestaurantController;
use App\Http\Controllers\Api\HistoryController;
use App\Http\Controllers\Api\IntermediateController;
use App\Http\Controllers\Api\JournalController;
use App\Http\Controllers\Api\MaterialBatchController;
use App\Http\Controllers\Api\MovementController;
use App\Http\Controllers\Api\OutflowController;
use App\Http\Controllers\Api\PackagingController;
use App\Http\Controllers\Api\ProductionController;
use App\Http\Controllers\Api\PayrollController;
use App\Http\Controllers\Api\PragmaController;
use App\Http\Controllers\Api\PurchaseInvoiceController;
use App\Http\Controllers\Api\RecipeAdjustmentController;
use App\Http\Controllers\Api\RecipeController;
use App\Http\Controllers\Api\ReportController;
use App\Http\Controllers\Api\TraceabilityController;
use App\Http\Controllers\Api\TripSheetController;
use App\Http\Controllers\Api\WriteoffActController;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;

// Sveikatos patikra - frontendas tikrina ryšį su backend
Route::get('/health', function () {
    try {
        DB::connection()->getPdo();
    } catch (\Throwable $e) {
        return response()->json([
            'status' => 'db_error',
            'app' => config('app.name'),
        ], 503);
    }

    return response()->json([
        'status' => 'ok',
        'app' => config('app.name'),
    ]);
});

// ---- Prisijungimas ----
Route::post('login', [AuthController::class, 'login'])->middleware('throttle:10,1');

// Visa kita - tik prisijungusiems
Route::middleware(['auth:sanctum', 'password.changed', 'throttle:300,1'])->group(function () {

Route::get('user', [AuthController::class, 'me']);
Route::post('logout', [AuthController::class, 'logout']);
Route::post('change-password', [AuthController::class, 'changePassword'])->middleware('throttle:10,1,pwd');

// ---- Klasifikatoriai (paprasčiausi CRUD) ----
// tvarka (tempimas pele) - prieš apiResource, kad nesusikirstų su {id}
foreach (['raw-materials', 'production-products', 'packed-products', 'warehouses', 'shops', 'packaging-materials'] as $res) {
    Route::post($res . '/reorder', [CrudController::class, 'reorder']);
}
Route::apiResource('packaging-materials', CrudController::class)->parameters(['packaging-materials' => 'id']);
Route::apiResource('raw-materials', CrudController::class)->parameters(['raw-materials' => 'id']);
Route::apiResource('production-products', CrudController::class)->parameters(['production-products' => 'id']);
Route::apiResource('packed-products', CrudController::class)->parameters(['packed-products' => 'id']);
Route::apiResource('warehouses', CrudController::class)->parameters(['warehouses' => 'id']);
Route::apiResource('shops', CrudController::class)->parameters(['shops' => 'id']);
Route::apiResource('l-weeks', CrudController::class)->parameters(['l-weeks' => 'id']);

// ---- Receptūros (su eilutėmis) ----
Route::get('recipes', [RecipeController::class, 'index']);
Route::get('recipes/{id}', [RecipeController::class, 'show']);
Route::post('recipes', [RecipeController::class, 'store']);
Route::put('recipes/{id}', [RecipeController::class, 'update']);
Route::delete('recipes/{id}', [RecipeController::class, 'destroy']);

// ---- Pakavimas ----
Route::get('packaging-batches', [PackagingController::class, 'batches']);
Route::post('packaging-batches', [PackagingController::class, 'storeBatch']);
Route::put('packaging-batches/{id}', [PackagingController::class, 'updateBatch']);
Route::post('packaging-batches/{id}/lock', [PackagingController::class, 'lockBatch']);
Route::delete('packaging-batches/{id}', [PackagingController::class, 'destroyBatch']);
Route::get('packaging-stock', [PackagingController::class, 'stock']);
Route::get('transport-norms', [PackagingController::class, 'norms']);
Route::post('transport-norms/reorder', [PackagingController::class, 'reorderNorms']);
Route::post('transport-norms', [PackagingController::class, 'storeNorm']);
Route::put('transport-norms/{id}', [PackagingController::class, 'updateNorm']);
Route::delete('transport-norms/{id}', [PackagingController::class, 'destroyNorm']);
Route::get('packing-specs', [PackagingController::class, 'specs']);
Route::put('packing-specs/{packedProductId}', [PackagingController::class, 'saveSpecs']);
Route::get('packings', [PackagingController::class, 'index']);
Route::post('packings', [PackagingController::class, 'store']);
Route::post('packings/{id}/lock', [PackagingController::class, 'lock']);
Route::delete('packings/{id}', [PackagingController::class, 'destroy']);

// ---- Žaliavų apskaita ----
Route::get('material-batches', [MaterialBatchController::class, 'index']);
Route::post('material-batches', [MaterialBatchController::class, 'store']);
Route::put('material-batches/{id}', [MaterialBatchController::class, 'update']);    // taisymas (pvz. vėliau įvesta savikaina)
Route::get('material-batches/{id}', [MaterialBatchController::class, 'show']);
Route::post('material-batches/{id}/lock', [MaterialBatchController::class, 'lock']);      // įspajamojimas
Route::delete('material-batches/{id}', [MaterialBatchController::class, 'destroy']);

Route::get('productions', [ProductionController::class, 'index']);
Route::post('productions', [ProductionController::class, 'store']);   // automatinis FIFO sunaudojimas
Route::post('productions/recalculate', [ProductionController::class, 'recalculate'])->middleware('throttle:10,1,recalc'); // TRŪKSTA / perskaičiavimas
Route::post('productions/preview', [ProductionController::class, 'preview']); // FIFO planas nerašant
Route::get('productions/product-info/{id}', [ProductionController::class, 'productInfo']); // pasirinktos rūšies informacija
Route::post('productions/{id}/lock', [ProductionController::class, 'lock']);
Route::get('productions/{id}', [ProductionController::class, 'show']);
Route::delete('productions/{id}', [ProductionController::class, 'destroy']);

// ---- Mėnesio sunaudojimo korekcijos (pagrindinė receptūra nekeičiama) ----
Route::get('recipe-adjustments', [RecipeAdjustmentController::class, 'index']);
Route::get('recipe-adjustments/context', [RecipeAdjustmentController::class, 'context']);
Route::post('recipe-adjustments/reconcile', [RecipeAdjustmentController::class, 'reconcile'])->middleware('throttle:10,1,reconcile'); // mėnesio suderinimas be TRŪKSTA
Route::post('recipe-adjustments', [RecipeAdjustmentController::class, 'store']);
Route::put('recipe-adjustments/{id}', [RecipeAdjustmentController::class, 'update']);
Route::post('recipe-adjustments/{id}/lock', [RecipeAdjustmentController::class, 'lock']);
Route::delete('recipe-adjustments/{id}', [RecipeAdjustmentController::class, 'destroy']);

// ---- Darbo užmokestis (DU) ----
Route::get('workers', [PayrollController::class, 'workers']);
Route::post('workers', [PayrollController::class, 'storeWorker']);
Route::put('workers/{id}', [PayrollController::class, 'updateWorker']);
Route::delete('workers/{id}', [PayrollController::class, 'destroyWorker']);
Route::get('baking-positions', [PayrollController::class, 'positions']);
Route::post('baking-positions', [PayrollController::class, 'storePosition']);
Route::put('baking-positions/{id}', [PayrollController::class, 'updatePosition']);
Route::delete('baking-positions/{id}', [PayrollController::class, 'destroyPosition']);
Route::get('work-operations', [PayrollController::class, 'operations']);
Route::post('work-operations', [PayrollController::class, 'storeOperation']);
Route::put('work-operations/{id}', [PayrollController::class, 'updateOperation']);
Route::delete('work-operations/{id}', [PayrollController::class, 'destroyOperation']);
Route::get('work-rates', [PayrollController::class, 'rates']);
Route::post('work-rates', [PayrollController::class, 'storeRate']);
Route::put('work-rates/{id}', [PayrollController::class, 'updateRate']);
Route::delete('work-rates/{id}', [PayrollController::class, 'destroyRate']);
Route::get('work-entries', [PayrollController::class, 'entries']);
Route::post('work-entries', [PayrollController::class, 'storeEntry']);
Route::post('work-entries/baking-sheet', [PayrollController::class, 'saveBakingSheet']);
Route::post('work-entries/approve-period', [PayrollController::class, 'approvePeriod']);
Route::put('work-entries/{id}', [PayrollController::class, 'updateEntry']);
Route::post('work-entries/{id}/lock', [PayrollController::class, 'lockEntry']);
Route::delete('work-entries/{id}', [PayrollController::class, 'destroyEntry']);
Route::get('work-summary', [PayrollController::class, 'summary']);

// ---- Automobilių kelionės lapai ----
Route::get('vehicles', [TripSheetController::class, 'vehicles']);
Route::post('vehicles', [TripSheetController::class, 'storeVehicle']);
Route::put('vehicles/{id}', [TripSheetController::class, 'updateVehicle']);
Route::delete('vehicles/{id}', [TripSheetController::class, 'destroyVehicle']);
Route::get('trip-sheets', [TripSheetController::class, 'index']);
Route::get('trip-sheets/defaults', [TripSheetController::class, 'defaults']);
Route::get('trip-sheets/balance', [TripSheetController::class, 'balance']);
Route::post('trip-sheets', [TripSheetController::class, 'store']);
Route::put('trip-sheets/{id}', [TripSheetController::class, 'update']);
Route::post('trip-sheets/{id}/lock', [TripSheetController::class, 'lock']);
Route::delete('trip-sheets/{id}', [TripSheetController::class, 'destroy']);

Route::get('material-outflows', [OutflowController::class, 'index']);
Route::post('material-outflows', [OutflowController::class, 'store']);
Route::post('material-outflows/{id}/lock', [OutflowController::class, 'lock']);
Route::delete('material-outflows/{id}', [OutflowController::class, 'destroy']);

// ---- Tarpinis sandėlis (BLS): paskirstymas parduotuvėms ----
Route::get('intermediate/balance', [IntermediateController::class, 'balance']);
Route::get('intermediate/distributions', [IntermediateController::class, 'index']);
Route::post('intermediate/distributions', [IntermediateController::class, 'store']);
Route::post('intermediate/distributions/{id}/lock', [IntermediateController::class, 'lock']);
Route::delete('intermediate/distributions/{id}', [IntermediateController::class, 'destroy']);
Route::get('intermediate/plan', [IntermediateController::class, 'plan']);
Route::post('intermediate/checks', [IntermediateController::class, 'storeCheck']);
Route::post('intermediate/targets', [IntermediateController::class, 'saveTarget']);

// ---- Kiaušinių apskaita (mušimas: vnt. -> masė kg) ----
Route::get('eggs/stock', [EggController::class, 'stock']);
Route::get('eggs/breakings', [EggController::class, 'index']);
Route::post('eggs/breakings', [EggController::class, 'store']);
Route::post('eggs/breakings/{id}/lock', [EggController::class, 'lock'])->whereNumber('id');
Route::delete('eggs/breakings/{id}', [EggController::class, 'destroy'])->whereNumber('id');

// ---- Darbuotojų pirkimai (prekių išdavimo kvitai) ----
Route::get('employee-receipts', [EmployeeSaleController::class, 'index']);
Route::get('employee-receipts/catalog', [EmployeeSaleController::class, 'catalog']);
Route::get('employee-receipts/summary', [EmployeeSaleController::class, 'summary']);
Route::post('employee-receipts', [EmployeeSaleController::class, 'store']);
Route::post('employee-receipts/lock-period', [EmployeeSaleController::class, 'lockPeriod']);
Route::post('employee-receipts/{id}/annul', [EmployeeSaleController::class, 'annul'])->whereNumber('id');
Route::post('employee-receipts/{id}/paid', [EmployeeSaleController::class, 'markPaid'])->whereNumber('id');
Route::post('employee-receipts/{id}/lock', [EmployeeSaleController::class, 'lock'])->whereNumber('id');
Route::get('employee-prices', [EmployeeSaleController::class, 'prices']);
Route::post('employee-prices', [EmployeeSaleController::class, 'savePrice']);

// ---- Restorano pardavimai („Presta“ -> išdavimas iš gamybos) ----
Route::get('restaurant', [RestaurantController::class, 'index']);
Route::get('restaurant/products', [RestaurantController::class, 'products']);
Route::post('restaurant/import', [RestaurantController::class, 'import']);
Route::post('restaurant/lines/{id}', [RestaurantController::class, 'mapLine'])->whereNumber('id');
Route::get('restaurant/{period}', [RestaurantController::class, 'show'])->where('period', '\d{4}-\d{2}');
Route::post('restaurant/{period}/post', [RestaurantController::class, 'post'])->where('period', '\d{4}-\d{2}');
Route::post('restaurant/{period}/unpost', [RestaurantController::class, 'unpost'])->where('period', '\d{4}-\d{2}');
Route::delete('restaurant/{period}', [RestaurantController::class, 'destroy'])->where('period', '\d{4}-\d{2}');

// ---- Eksportas į „Pragma 3.2“ ----
Route::get('pragma/purchases', [PragmaController::class, 'purchases']);
Route::get('pragma/suppliers', [PragmaController::class, 'suppliers']);
Route::put('pragma/suppliers', [PragmaController::class, 'saveSupplier']);
Route::get('pragma/companies', [PragmaController::class, 'companiesInfo']);
Route::post('pragma/companies/import', [PragmaController::class, 'importCompanies'])->middleware('throttle:60,1,pragma-import');
Route::post('pragma/companies/match', [PragmaController::class, 'matchCompanies']);
Route::get('pragma/companies/search', [PragmaController::class, 'searchCompanies']);
Route::get('pragma/products', [PragmaController::class, 'products']);
Route::post('pragma/products/import', [PragmaController::class, 'importProducts'])->middleware('throttle:30,1,pragma-products');
Route::put('pragma/price', [PragmaController::class, 'setPrice']);

// ---- Maisto saugos (RVASVT) žurnalai ----
// ---- Pirkimo sąskaitos (skenavimas, atpažinimas, patvirtinimas -> partijos) ----
Route::get('purchase-invoices', [PurchaseInvoiceController::class, 'index']);
Route::get('purchase-invoices/summary', [PurchaseInvoiceController::class, 'summary']);
Route::get('purchase-invoices/supplier', [PurchaseInvoiceController::class, 'supplierLookup']);
Route::post('purchase-invoices', [PurchaseInvoiceController::class, 'store'])->middleware('throttle:60,1');
Route::get('purchase-invoices/{id}', [PurchaseInvoiceController::class, 'show'])->whereNumber('id');
Route::post('purchase-invoices/{id}', [PurchaseInvoiceController::class, 'update'])->whereNumber('id')->middleware('throttle:120,1');
Route::get('purchase-invoices/{id}/file', [PurchaseInvoiceController::class, 'file'])->whereNumber('id');
Route::post('purchase-invoices/{id}/confirm', [PurchaseInvoiceController::class, 'confirm'])->whereNumber('id');
Route::post('purchase-invoices/{id}/unconfirm', [PurchaseInvoiceController::class, 'unconfirm'])->whereNumber('id');
Route::post('purchase-invoices/{id}/lock', [PurchaseInvoiceController::class, 'lock'])->whereNumber('id');
Route::delete('purchase-invoices/{id}', [PurchaseInvoiceController::class, 'destroy'])->whereNumber('id');

Route::get('journals', [JournalController::class, 'index']);
Route::put('journals/{id}', [JournalController::class, 'update']);
Route::post('journals/{id}/items', [JournalController::class, 'storeItem']);
Route::put('journal-items/{id}', [JournalController::class, 'updateItem']);
Route::delete('journal-items/{id}', [JournalController::class, 'destroyItem']);
Route::get('journal-entries', [JournalController::class, 'entries']);
Route::post('journal-entries', [JournalController::class, 'store']);
Route::post('journal-entries/{id}/lock', [JournalController::class, 'lock']);
Route::delete('journal-entries/{id}', [JournalController::class, 'destroy']);
Route::get('storage-conditions', [JournalController::class, 'storageConditions']);

// ---- Žaliavų nurašymo aktai ----
Route::get('writeoff-acts', [WriteoffActController::class, 'index']);
Route::post('writeoff-acts', [WriteoffActController::class, 'store']);
Route::get('writeoff-acts/{id}', [WriteoffActController::class, 'show']);
Route::post('writeoff-acts/{id}/lock', [WriteoffActController::class, 'lock']);
Route::delete('writeoff-acts/{id}', [WriteoffActController::class, 'destroy']);

// ---- Produkto judėjimai ----
Route::get('product-movements', [MovementController::class, 'index']);
Route::post('product-movements', [MovementController::class, 'store']);
Route::post('product-movements/{id}/lock', [MovementController::class, 'lock']);
Route::delete('product-movements/{id}', [MovementController::class, 'destroy']);

// ---- Istorija (visos registracijos/keitimai/uzraktai) ----
Route::get('history', [HistoryController::class, 'index']);

// ---- Atsekamumas ----
Route::get('traceability/batch/{id}', [TraceabilityController::class, 'batch']);
Route::get('traceability/l-week/{code}', [TraceabilityController::class, 'lWeek']);

// ---- Ataskaitos (Excel suvestinės) ----
Route::get('reports/dashboard', [ReportController::class, 'dashboard']);
Route::get('reports/batch-balances', [ReportController::class, 'batchBalances']);
Route::get('reports/batches', [ReportController::class, 'batches']);   // partijų / likučių ataskaita
Route::get('reports/usage', [ReportController::class, 'usage']);       // sunaudojimo ataskaita
Route::get('reports/cost', [ReportController::class, 'cost']);         // gaminių žaliavų savikaina
Route::get('reports/warehouse-stock', [ReportController::class, 'warehouseStock']);
Route::get('reports/shipments', [ReportController::class, 'shipments']);

// ---- Automatinis fasavimo rūšies parinkimas pagal svorį (Priedas A) ----
Route::get('suggest-pack', [RecipeController::class, 'suggestPack']);

});
