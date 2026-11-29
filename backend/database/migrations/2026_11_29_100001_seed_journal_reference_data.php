<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Žurnalų nustatymai pagal „Romnesos“ popierinių žurnalų nuotraukas (2026-11-24):
 * žurnalų sąrašas, kritinės ribos, patikrinimų objektai, stiklo/metalo/plastiko inventorius (2026-11-10)
 * ir žaliavų laikymo sąlygos. Istoriniai ranka rašyti įrašai NEKELIAMI.
 * Neaiškios / nenurodytos reikšmės paliktos tuščios su pastaba „patikslinti“ (redaguojamos sistemoje).
 */
return new class extends Migration
{
    public function up(): void
    {
        if (DB::table('journals')->exists()) {
            return;
        }
        $now = now();
        $ok = ['atitinka', 'neatitinka'];
        $grade = ['gerai', 'patenkinamai', 'blogai'];
        $done = ['atlikta', 'neatlikta'];
        $twoDaily = '2 k./dieną (8 ir 16–17 val.)';
        $tempNote = 'Kritinės ribos nuotraukose nematomos arba neaiškios – patikslinkite ir įveskite nustatymuose.';

        // ---- bendri objektų sąrašai ----
        $inspection = [
            'I. Vidaus patalpų, apšvietimo ir vėdinimo vertinimas' => [
                'Visi paviršiai, kurie liečiasi su maistu, yra švarūs, nepažeisti',
                'Langai švarūs, nenaudojami kaip lentynos; vabzdžių tinkleliai švarūs, nesuplyšę',
                'Apšvietimas pakankamas. Šviestuvai švarūs, apsaugoti nuo dūžių',
                'Vėdinimo sistema gera, nėra garų ar kondensato sankaupų; šalina kvapus, dulkes',
                'Ventiliacijos tinkleliai švarūs',
                'Grindys švarios, užglaistytomis sandūromis, vandens nuvedimo sistema efektyvi',
                'Sienos švarios, užglaistytomis sandūromis',
                'Lubos švarios, netrupa; kondensatas, nešvarumai, pelėsiai nesikaupia',
                'Durys švarios, drėgmės neabsorbuoja, sandarios',
            ],
            'II. Maisto saugojimo patalpos' => [
                'Patalpos švarios, nėra pelėsių; nėra nesandarių plyšių sienose, grindyse',
                'Produktai saugomi pakelti nuo grindų, atitraukus nuo sienų',
                'Patalpų durys sandarios, rakinamos',
                'Produkto pakrovimo vieta tinkamai įrengta; sandari; nėra galimybės atidaryti vartų iš išorės',
            ],
            'III. Buitinių patalpų ir tualetų vertinimas' => [
                'Patalpos švarios, apšviestos, gerai vėdinamos',
                'Praustuvai su šiltu ir šaltu vandeniu; rankų džiovinimo priemonės įrengtos',
                'Pakankamai rankšluosčių tiekimo įtaisų; pakankamai šiukšliadėžių',
                'Yra užrašai apie rankų plovimo taisykles',
                'Yra užrašai: būtina plautis rankas pasinaudojus tualetu',
            ],
            'IV. Pastatų vertinimas' => [
                'Pastatų pagrindinėse konstrukcijose nėra vizualiai matomų įtrūkimų',
                'Pastatuose nėra angų, plyšių, pro kurias galėtų patekti graužikai, vabzdžiai',
                'Pastatai palaiko tinkamą temperatūrą ir drėgmę',
            ],
            'V. Teritorijos vertinimas' => [
                'Teritorijos danga tvarkinga, tinkama valymui',
                'Teritorija neužliejama. Vandens nuvedimas tinkamas',
                'Privažiavimo kelių danga tvarkinga, tinka transportui',
                'Teritorija apsaugota nuo pašalinių asmenų patekimo',
                'Teritorija apsaugota nuo palaidų gyvūnų (kačių, šunų) patekimo',
                'Atliekų surinkimo vietos įrengtos tinkamai, apsaugotos',
            ],
        ];
        $roomCleaning = [
            'Gamybinės patalpos' => [['Grindys', 'kiekv. d.'], ['Sienos', '1 k./sav.'], ['Durys, durų stiklai', '1 k./sav.'], ['Palangės', '1 k./sav.'],
                ['Langai', '1 k./3 mėn.'], ['Šiukšlių dėžės', '1 k./sav.'], ['Kriauklės', 'kiekv. d.'], ['Lempų gaubtai', '1 k./3 mėn.'], ['Buitinės atliekos', 'kiekv. d.']],
            'Žaliavų, produktų sandėliavimo patalpos' => [['Grindys', 'kiekv. d.'], ['Sienos, durys', '1 k./mėn.'], ['Langai', '1 k./metus'], ['Stelažai', '1 k./3 mėn.'], ['Buitinės atliekos', 'kiekv. d.']],
            'Buitinės, higienos, administracinės patalpos' => [['Grindys', 'kiekv. d.'], ['Sienos, durys, palangės', '1 k./mėn.'], ['Langai', '1 k./3 mėn.'], ['Šiukšlių dėžės', '1 k./sav.'],
                ['Kriauklės', 'kiekv. d.'], ['Tualetai', 'kiekv. d.'], ['Lempų gaubtai', '1 k./metus'], ['Spintelės, stalai', '1 k./sav.'], ['Buitinės atliekos', 'kiekv. d.']],
        ];
        $transportFields = [
            ['key' => 'vehicle', 'label' => 'Transporto priemonė', 'type' => 'text'],
            ['key' => 'wash', 'label' => 'Plovimo priemonė', 'type' => 'text'],
            ['key' => 'disinfect', 'label' => 'Dezinfekavimo priemonė', 'type' => 'text'],
            ['key' => 'lab', 'label' => 'Laboratorinių tyrimų data ir rezultatai', 'type' => 'text'],
        ];
        $chemFields = [
            ['key' => 'material', 'label' => 'Medžiaga', 'type' => 'text'],
            ['key' => 'action', 'label' => 'Veiksmas', 'type' => 'select', 'options' => ['gauta', 'išduota']],
            ['key' => 'quantity', 'label' => 'Kiekis', 'type' => 'text'],
        ];
        $washFields = [
            ['key' => 'chemical', 'label' => 'Chemikalo pavadinimas', 'type' => 'text'],
            ['key' => 'washed', 'label' => 'Išplauta', 'type' => 'select', 'options' => ['taip', 'ne']],
            ['key' => 'rinsed', 'label' => 'Išskalauta', 'type' => 'select', 'options' => ['taip', 'ne']],
        ];
        $shift = [['key' => 'shift', 'label' => 'Pamaina', 'type' => 'select', 'options' => ['diena', 'naktis']]];

        // [cech, code, name, procedure, kind, frequency, location, min, max, hum, fields, results, notes, items]
        $J = [
            // ================= ŠAKOČIŲ CECHAS =================
            ['sakociai', 'DI-01/PR-02', 'Patalpų apžiūros žurnalas', 'PR-02', 'checklist', '1 k./metus', 'Visos patalpos ir teritorija', null, null, null, null, $ok, null, $inspection],
            ['sakociai', 'DI-02/PR-04', 'Temperatūrų registravimo žurnalas – kiaušiniai', 'PR-04', 'temperature', $twoDaily, 'Kiaušinių laikymo vieta', 0, 6, null, null, null, 'Kritinės ribos 0…+6 °C (iš žurnalo lapo).', null],
            ['sakociai', 'DI-03/PR-04', 'Temperatūrų registravimo žurnalas – šaldytuvas Nr. 2 (pienas, grietinė)', 'PR-04', 'temperature', $twoDaily, 'Šaldytuvas Nr. 2', 0, 6, null, null, null, 'Pienas, grietinės ir augalinių riebalų mišinys: 0…+6 °C (laikymo sąlygų lentelė).', null],
            ['sakociai', 'DI-04/PR-04', 'Temperatūrų registravimo žurnalas – žaliavų sandėlis (miltai, cukrus, margarinas)', 'PR-04', 'temperature', $twoDaily, 'Žaliavų sandėlis', 0, 18, null, null, null, 'Kritinės ribos 0…+18 °C (iš žurnalo lapo).', null],
            ['sakociai', 'DI-05/PR-04', 'Dezinfekcinių ir valymo medžiagų priėmimo ir išdavimo žurnalas', 'PR-04', 'log', 'gaunant / išduodant', null, null, null, null, $chemFields, null, 'Stulpeliai sudaryti pagal žurnalo pavadinimą – patikslinkite pagal popierinę formą.', null],
            ['sakociai', 'DI-06/PR-04', 'Kiaušinių plovimo ir dezinfekavimo žurnalas', 'PR-04', 'log', 'kasdien (10, 12, 14 val.)', 'Kiaušinių paruošimo patalpa', null, null, null, [
                ['key' => 'buckets', 'label' => 'Paruošta kibirų tirpalo (10 l)', 'type' => 'number'],
                ['key' => 'soda', 'label' => 'Sodos sunaudojimas, g', 'type' => 'number'],
                ['key' => 'eggs', 'label' => 'Dezinfekuotų kiaušinių kiekis, vnt.', 'type' => 'number'],
            ], null, 'Tirpalas: 200 g sodos / 10 l vandens.', null],
            ['sakociai', 'DI-01/PR-05 (Nr. 1)', 'Temperatūrų registravimo žurnalas – šakočių sandėlis Nr. 1', 'PR-05', 'temperature', $twoDaily, 'Šakočių sandėlis Nr. 1', null, null, 75, null, null, 'Lape ranka užrašyta „+18 °C +12 °C“ ir drėgmė 75 % – temperatūros ribas patikslinkite su gamybos vadove.', null],
            ['sakociai', 'DI-01/PR-05 (Nr. 2)', 'Temperatūrų registravimo žurnalas – šakočių sandėlis Nr. 2', 'PR-05', 'temperature', $twoDaily, 'Šakočių sandėlis Nr. 2', null, null, 75, null, null, 'Lape ranka užrašyta „+18 °C +12 °C“ ir drėgmė 75 % – temperatūros ribas patikslinkite su gamybos vadove.', null],
            ['sakociai', 'DI-05/PR-06', 'Transporto priemonių valymo, plovimo ir dezinfekavimo žurnalas', 'PR-06', 'log', 'kasdien', null, null, null, null, $transportFields, null, 'Dezinfekcija: 50 g / 5 l H₂O, Kiilto Antibact.', null],
            ['sakociai', 'DI-06/PR-06', 'Stiklo, metalo ir plastiko objektų kontrolė', 'PR-06', 'checklist', '1 k./mėn.', 'Gamybos vietos', null, null, null, null, $ok, 'Objektų sąrašas ir kiekiai – iš 2026-11-10 patikrinimo lapų.', 'glass'],
            ['sakociai', 'DI-01/PR-08', 'Patalpų plovimų ir dezinfekcijų tikrinimo žurnalas', 'PR-08', 'checklist', '1 k./mėn. (09–04 mėn.), 2 k./mėn. (05–09 mėn.)', null, null, null, null, null, $grade, null,
                ['' => ['Kiaušinių apdorojimo patalpa', 'Žaliavų sandėlis', 'Maišymo cechas', 'Kepimo cechas', 'Pakavimo patalpa', 'Gatavos produkcijos sandėlis']]],
            ['sakociai', 'DI-02/PR-08', 'Įrenginių plovimų ir dezinfekcijų tikrinimo žurnalas', 'PR-08', 'checklist', '1 k./mėn. (09–04 mėn.), 2 k./mėn. (05–09 mėn.)', 'Šakočių kepimo cechas', null, null, null, null, $grade, null,
                ['' => ['Žaliavų keltuvas', 'Konditerinės maišyklės', 'Tešlos linija', 'Kepimo cechas', 'Kepimo krosnys', 'Gatavos produkcijos keltuvas', 'Fasavimo aparatai', 'Svarstyklės']]],
            ['sakociai', 'DI-05/PR-08', 'Darbo vietos patikros grafikas – tešlos paruošimo cechas', 'PR-08', 'checklist', 'kasdien prieš darbą (diena, naktis)', 'Tešlos paruošimo cechas', null, null, null, $shift, $ok, 'Pildo tešlos paruošėjai; kontrolė – gamybos vadovas 1 k./mėn.',
                ['' => ['Darbo vieta: maišyklės, tešlos paruošimo katilai, samčiai – nėra likusių produktų iš ankstesnės pamainos',
                    'Maišyklės – įrenginys veikia (reguliavimas, sukimas)',
                    'Darbo zona: stiklo, metalo ir plastiko objektai neįskilę, nesutrupėję, nėra dingusių detalių',
                    'Įrankiai, indai, darbo priemonės – visi numatytoje vietoje, nėra dingusių',
                    'Darbo vieta: darbo stalas, vežimėliai, indai, tara išvalyti ir dezinfekuoti (Kiilto Antibact)',
                    'Atliktų valymo ir dezinfekcijos darbų kontrolė']]],
            ['sakociai', 'DI-07/PR-08', 'Darbo vietos patikros grafikas – kiaušinių mušimo patalpa', 'PR-08', 'checklist', 'kasdien prieš darbą (diena, naktis)', 'Kiaušinių mušimo patalpa', null, null, null, $shift, $ok, 'Pildo kiaušinių paruošėjai; kontrolė – gamybos vadovas 1 k./mėn.',
                ['' => ['Kiaušinių mušimo mašina – darbo vieta paruošta, nėra likusių produktų',
                    'Kiaušinių mušimo mašina – įrenginys veikia',
                    'Darbo zona: stiklo, metalo ir plastiko objektai neįskilę, nesutrupėję',
                    'Įrankiai, indai, darbo priemonės – visi numatytoje vietoje',
                    'Darbo vieta: darbo stalas, indai, tara išvalyti ir dezinfekuoti',
                    'Atliktų valymo ir dezinfekcijos darbų kontrolė']]],
            ['sakociai', 'DI-08/PR-08', 'Patalpų (gamybinių, sandėliavimo) generalinio valymo darbų žurnalas', 'PR-08', 'checklist', '09–04 mėn. 1 kartą; 05–08 mėn. 2 kartus', null, null, null, null, null, $done, null, [
                'Žaliavų sandėlis' => [['Lentynos', '1 k./mėn.'], ['Stelažai', '1 k./mėn.'], ['Liftas', '1 k./mėn.'], ['Šaldytuvas 1', '1 k./mėn.'], ['Šaldytuvas 2', '1 k./mėn.'], ['Ortakiai', '1 k./3 mėn.']],
                'Tešlos paruošimo cechas' => [['Tešlos maišyklės', '1 k./mėn.'], ['Indai', '1 k./mėn.'], ['Stalai, lentynos', '1 k./mėn.'], ['Ortakiai', '1 k./3 mėn.'], ['Sienos', '1 k./mėn.'], ['Liftas', '1 k./mėn.']],
                'Koridorius rūsyje' => [['Koridorius', '1 k./sav.'], ['Ortakiai', '1 k./3 mėn.'], ['Sienos', '1 k./mėn.']],
                'Koridorius prie gamybos' => [['Koridorius', '1 k./sav.'], ['Ortakiai', '1 k./3 mėn.'], ['Sienos', '1 k./mėn.'], ['Tinklelis nuo vabzdžių', '1 k./6 mėn.']],
                'Kiaušinių paruošimo patalpa' => [['Indai', '1 k./mėn.'], ['Stalai, lentynos', '1 k./mėn.'], ['Ortakiai', '1 k./3 mėn.']],
                'Kepimo cechas 1' => [['Indai', '1 k./mėn.'], ['Stalai, lentynos', '1 k./mėn.'], ['Ortakiai', '1 k./3 mėn.'], ['Kepimo krosnys', '1 k./mėn.'], ['Sienos', '1 k./mėn.'], ['Tinklelis nuo vabzdžių', '1 k./6 mėn.']],
                'Kepimo cechas 2' => [['Indai', '1 k./mėn.'], ['Stalai, lentynos', '1 k./mėn.'], ['Ortakiai', '1 k./3 mėn.'], ['Kepimo krosnys', '1 k./mėn.'], ['Sienos', null], ['Tinklelis nuo vabzdžių', '1 k./6 mėn.']],
                'Plovimo patalpa' => [['Stalai, lentynos', '1 k./mėn.'], ['Sienos', '1 k./mėn.'], ['Tinklelis nuo vabzdžių', '1 k./6 mėn.']],
                'Pakavimas ir sandėlis' => [['Stalai, lentynos', '1 k./mėn.'], ['Sienos', '1 k./3 mėn.'], ['Ortakiai', '1 k./3 mėn.']],
            ]],
            ['sakociai', 'DI-10/PR-08', 'Tešlos transportavimo sistemos plovimo registracijos žurnalas', 'PR-08', 'log', 'kasdien po darbo', 'Tešlos transportavimo sistema', null, null, null, $washFields, null, null, null],
            ['sakociai', 'DI-11/PR-08', 'Patalpų valymo darbų žurnalas', 'PR-08', 'checklist', 'pagal objektų periodiškumą', null, null, null, null, null, $done, 'Atlikus sanitarijos darbus pasirašo valytoja; kontrolė – gamybos vadovas 1 k./mėn.', $roomCleaning],

            // ================= KULINARINIS CECHAS =================
            ['kulinarija', 'DI-01/PR-02', 'Teritorijos, pastatų, patalpų apžiūros žurnalas', 'PR-02', 'checklist', '1 k./metus', 'Visos patalpos ir teritorija', null, null, null, null, $ok, null, $inspection],
            ['kulinarija', 'DI-02/PR-04', 'Temperatūrų registravimo žurnalas – bulvių sandėlis', 'PR-04', 'temperature', $twoDaily, 'Bulvių sandėlis', null, null, null, null, null, $tempNote, null],
            ['kulinarija', 'DI-03/PR-04', 'Temperatūrų registravimo žurnalas – šaldytuvas Nr. 1 (nefasuota produkcija)', 'PR-04', 'temperature', $twoDaily, 'Šaldytuvas Nr. 1', null, null, null, null, null, $tempNote, null],
            ['kulinarija', 'DI-05/PR-04', 'Dezinfekcinių ir valymo medžiagų priėmimo ir išdavimo žurnalas', 'PR-04', 'log', 'gaunant / išduodant', null, null, null, null, $chemFields, null, 'Stulpeliai sudaryti pagal žurnalo pavadinimą – patikslinkite pagal popierinę formą.', null],
            ['kulinarija', 'DI-06/PR-04', 'Šokfrosterio temperatūrų registracija', 'PR-04', 'temperature', $twoDaily, 'Šokfrosteris', null, null, null, null, null, $tempNote, null],
            ['kulinarija', 'DI-09/PR-04', 'Temperatūrų registravimo žurnalas – žaliavų šaldytuvas Nr. 4 (mėsa)', 'PR-04', 'temperature', $twoDaily, 'Žaliavų šaldytuvas Nr. 4', null, null, null, null, null, $tempNote, null],
            ['kulinarija', 'DI-10/PR-04', 'Temperatūrų registravimo žurnalas – mėsos apdorojimo patalpa', 'PR-04', 'temperature', $twoDaily, 'Mėsos apdorojimo patalpa', null, null, null, null, null, $tempNote, null],
            ['kulinarija', 'DI-11/PR-04', 'Temperatūrų registravimo žurnalas – šaldytuvas Nr. 5', 'PR-04', 'temperature', $twoDaily, 'Šaldytuvas Nr. 5', null, null, null, null, null, $tempNote, null],
            ['kulinarija', 'DI-01/PR-05', 'Temperatūrų registravimo žurnalas – gatava supakuota produkcija, šaldytuvas Nr. 2', 'PR-05', 'temperature', $twoDaily, 'Šaldytuvas Nr. 2', null, null, null, null, null, $tempNote, null],
            ['kulinarija', 'DI-03/PR-05', 'Temperatūrų registravimo žurnalas – gatava produkcija, šaldytuvas Nr. 3', 'PR-05', 'temperature', $twoDaily, 'Šaldytuvas Nr. 3', null, null, null, null, null, $tempNote, null],
            ['kulinarija', 'DI-05/PR-06', 'Transporto priemonių valymo, plovimo ir dezinfekavimo žurnalas', 'PR-06', 'log', 'kasdien', null, null, null, null, $transportFields, null, 'Dezinfekcija: 50 g / 5 l H₂O, Kiilto Antibact.', null],
            ['kulinarija', 'DI-06/PR-06', 'Stiklo, metalo ir plastiko objektų kontrolė', 'PR-06', 'checklist', '1 k./mėn.', 'Gamybos vietos', null, null, null, null, $ok, 'Kulinarijos objektų sąrašo nuotraukose aiškiai nematyti – papildykite nustatymuose.', null],
            ['kulinarija', 'DI-01/PR-08', 'Patalpų plovimų ir dezinfekcijų tikrinimo žurnalas', 'PR-08', 'checklist', '1 k./mėn. (09–04 mėn.), 2 k./mėn. (05–09 mėn.)', null, null, null, null, null, $grade, null,
                ['' => ['Žaliavų sandėlis', 'Pakavimo patalpa', 'Kepimo cechas', 'Bulvių paruošimo patalpa', 'Nefasuotos produkcijos šaldytuvas', 'Gatavos produkcijos šaldytuvas']]],
            ['kulinarija', 'DI-02/PR-08', 'Įrenginių plovimų ir dezinfekcijų tikrinimo žurnalas', 'PR-08', 'checklist', '1 k./mėn. (09–04 mėn.), 2 k./mėn. (05–09 mėn.)', 'Kulinarinis cechas', null, null, null, null, $grade, null,
                ['' => ['Bulvių skutimo mašina', 'Bulvių pakėlimo linija', 'Tarkavimo mašina', 'Tarkių linija', 'Žaliavų keltuvas', 'Presas', 'Konvekcinės krosnys', 'Svogūnų smulkinimo mašina', 'Svarstyklės', 'Fasavimo aparatai']]],
            ['kulinarija', 'DI-04/PR-08', 'Darbo vietos patikrinimo žurnalas – bulvių paruošimo patalpa', 'PR-08', 'checklist', 'kasdien prieš darbą', 'Bulvių paruošimo patalpa', null, null, null, null, $ok, 'Objektų sąrašo nuotraukose aiškiai nematyti – papildykite nustatymuose.', null],
            ['kulinarija', 'DI-06/PR-08', 'Buitinių patalpų ir darbuotojų spintelių patikrinimas', 'PR-08', 'log', 'pasirinktinai 1 k./mėn.; radus neatitikimų – dažniau', 'Buitinės patalpos', null, null, null, [
                ['key' => 'lockers', 'label' => 'Patikrintos darbuotojų spintelės Nr.', 'type' => 'text'],
                ['key' => 'room', 'label' => 'Patalpos švara', 'type' => 'text'],
                ['key' => 'kitchen', 'label' => 'Virtuvė (šaldytuvas, spintelės)', 'type' => 'text'],
                ['key' => 'showers', 'label' => 'Dušai, tualetai', 'type' => 'text'],
            ], null, 'Tikrinama: šaldytuvas ir bendros virtuvės spintelės – švaru, nėra gendančių produktų; asmeninės spintelės – švaru, darbo ir asmeniniai drabužiai atskirti, nelaikomi maisto produktai; buitinės patalpos – švaru, nėra dulkių; tualetai, dušai – švaru, be pašalinio kvapo. Tikrina gamybos vadovas.', null],
            ['kulinarija', 'DI-08/PR-08', 'Patalpų (gamybinių, sandėliavimo) generalinio valymo darbų žurnalas', 'PR-08', 'checklist', '1 k./mėn.', null, null, null, null, null, $done, 'Dalis lapo nuotraukoje nukirpta – objektus ir periodiškumą patikrinkite.', [
                'Žaliavų sandėlis' => [['Žaliavų sandėlis', '1 k./mėn.']],
                'Šaldytuvai' => [['Šaldytuvas 1 (nefasuotos)', '1 k./mėn.'], ['Šaldytuvas 2, 3 (gatavos)', '1 k./mėn.'], ['Šaldytuvas 4 (mėsos atšildymo)', '1 k./mėn.'], ['Mėsos paruošimo patalpa', '1 k./mėn.']],
                'Bulvių paruošimo patalpa' => [['Bulvių skutimo mašina', '1 k./mėn.'], ['Bulvių gavimo linija', '1 k./mėn.'], ['Bulvių kėlimo linija į cechą', '1 k./mėn.'], ['Sienos', '1 k./mėn.'], ['Ortakiai', '1 k./3 mėn.']],
                'Koridorius rūsyje' => [['Ortakiai', '1 k./3 mėn.'], ['Sienos', '1 k./mėn.']],
                'Koridorius 1 a.' => [['Ortakiai', '1 k./3 mėn.'], ['Sienos', '1 k./mėn.']],
                'Kepimo cechas 1' => [['Bulvių tarkavimo mašina', '1 k./mėn.'], ['Tarkių linija', '1 k./mėn.'], ['Presas', '1 k./mėn.'], ['Konvekcinės krosnys', '1 k./mėn.'], ['Šokfrosteris', '1 k./mėn.'], ['Stalai, lentynos', '1 k./mėn.'], ['Ortakiai', '1 k./3 mėn.']],
                'Kepimo cechas 2' => [['Indai', '1 k./mėn.'], ['Stalai, lentynos', '1 k./mėn.'], ['Ortakiai', '1 k./3 mėn.'], ['Kepimo keptuvės', '1 k./mėn.'], ['Sienos', '1 k./mėn.'], ['Šaldytuvas', '1 k./mėn.'], ['Mėsos dalytuvas', '1 k./mėn.'], ['Tarkių maišyklė', '1 k./mėn.']],
                'Pakavimas ir sandėlis' => [['Stalai, lentynos', '1 k./mėn.'], ['Sienos', '1 k./3 mėn.'], ['Ortakiai', '1 k./mėn.'], ['Fasavimo aparatai', '1 k./mėn.'], ['Svarstyklės', '1 k./mėn.']],
            ]],
            ['kulinarija', 'DI-10/PR-08', 'Bulvių transportavimo įrenginio plovimo ir dezinfekavimo žurnalas', 'PR-08', 'log', 'kasdien po darbo', 'Bulvių transportavimo įrenginys', null, null, null, $washFields, null, 'Stulpeliai – kaip tešlos transportavimo sistemos žurnale; patikslinkite pagal popierinę formą.', null],
            ['kulinarija', 'DI-11/PR-08', 'Valymo žurnalas – šaldytuvai ir buitinės patalpos', 'PR-08', 'checklist', 'pagal objektų periodiškumą', null, null, null, null, null, $done, null,
                ['' => ['Nefasuotos produkcijos šaldytuvas Nr. 1', 'Gatavos produkcijos šaldytuvas Nr. 2', 'Gatavos produkcijos šaldytuvas Nr. 3', 'Buitinės, higienos, administracinės patalpos']]],
            ['kulinarija', 'DI-12/PR-08', 'Šaldytuvo Nr. 4 (mėsos atšildymas) valymo darbų žurnalas', 'PR-08', 'checklist', 'pagal periodiškumą', 'Šaldytuvas Nr. 4', null, null, null, null, $done, null, ['' => ['Šaldytuvas Nr. 4 (mėsos atšildymas)']]],
            ['kulinarija', 'DI-13/PR-08', 'Darbo vietos patikrinimo žurnalas – mėsos apdorojimo patalpa', 'PR-08', 'checklist', 'kasdien prieš darbą', 'Mėsos apdorojimo patalpa', null, null, null, null, $ok, 'Objektų sąrašo nuotraukose aiškiai nematyti – papildykite nustatymuose.', null],
        ];

        // stiklo, metalo ir plastiko inventorius (šakočiai, 2026-11-10)
        $glass = [
            'Žaliavų sandėlis' => [['Lempos', 'stiklas', 6], ['Termometrai', 'stiklas', 1], ['Durys', 'metalas', 2], ['Lentynos', 'metalas', 1], ['Lempų gaubtai', 'plastikas', 3], ['Svarstyklės', 'plastikas', 1]],
            'Šaldytuvas' => [['Lempos', 'stiklas', 6], ['Termometrai', 'stiklas', 1], ['Durys', 'metalas', 1], ['Lempų gaubtai', 'plastikas', 6]],
            'Tešlos paruošimo patalpa' => [['Lempos', 'stiklas', 5], ['Stalai', 'metalas', 3], ['Kranai', 'metalas', 2], ['Durys', 'metalas', 3], ['Vandens šildytuvas', 'metalas', 1], ['Lentynos', 'metalas', 1],
                ['Maišyklės', 'metalas', 5], ['Ventiliacijos vamzdynas', 'metalas', 1], ['Plautuvė plovykloje', 'metalas', 2], ['Lempų gaubtai', 'plastikas', 5], ['Svarstyklės', 'plastikas', 2], ['Kibirai', 'plastikas', 44], ['Kibirų dangčiai', 'plastikas', 44]],
            'Kiaušinių paruošimo patalpa' => [['Lempos', 'stiklas', 2], ['Langai', 'stiklas', 1], ['Termometrai', 'stiklas', 1], ['Durys', 'metalas', 3], ['Stalai', 'metalas', 1], ['Vandens šildytuvas', 'metalas', 1],
                ['Plautuvas', 'metalas', 4], ['Kranai', 'metalas', 4], ['Kiaušinių daužymo mašina', 'metalas', 1], ['Lempų gaubtai', 'plastikas', 2], ['Svarstyklės', 'plastikas', 1], ['Kibirai', 'plastikas', 36], ['Kibirų dangčiai', 'plastikas', 36]],
            'Šakočių kepimo cechas' => [['Lempos', 'stiklas', 48], ['Lentynos', 'stiklas', 17], ['Ventiliacijos vamzdynas', 'metalas', 1], ['Durys', 'metalas', 9], ['Stalai', 'metalas', 7], ['Kepimo krosnys', 'metalas', 30],
                ['Iešmai', 'metalas', null], ['Formos', 'metalas', null], ['Vežimai šakočiams', 'metalas', 27], ['Stalai, stovai šakočių iešmams laikyti', 'metalas', 24], ['Kranai', 'metalas', 5],
                ['Šakočių vežimų skardos', 'metalas', 47], ['Šakočių vežimų grotelės', 'metalas', 35], ['Plautuvės plovykloje', 'metalas', 3], ['Lentynos', 'metalas', 1],
                ['Lempų gaubtai', 'plastikas', 14], ['Svarstyklės', 'plastikas', 7], ['Kibirai', 'plastikas', 22], ['Kibirų dangčiai', 'plastikas', 22]],
            'Pakavimo patalpa' => [['Lempos', 'stiklas', 7], ['Langai', 'stiklas', 3], ['Durys', 'metalas', 3], ['Stalai', 'metalas', 2], ['Lentynos', 'metalas', 3], ['Ventiliacijos vamzdynas', 'metalas', 1],
                ['Pakavimo aparatas', 'metalas', 1], ['Lempų gaubtai', 'plastikas', 4], ['Svarstyklės', 'plastikas', 2], ['Padėklai', 'plastikas', 6]],
            'Šakočių sandėlis' => [['Langai', 'stiklas', 6], ['Lempos', 'stiklas', 18], ['Lempų gaubtai', 'plastikas', 9], ['Padėklai', 'plastikas', 2], ['Pakeliami vartai', 'plastikas', 2]],
        ];

        $order = 0;
        foreach ($J as $j) {
            [$cech, $code, $name, $proc, $kind, $freq, $loc, $min, $max, $hum, $fields, $results, $notes, $items] = $j;
            $id = DB::table('journals')->insertGetId([
                'code' => $code, 'name' => $name, 'cech' => $cech, 'procedure' => $proc, 'kind' => $kind, 'frequency' => $freq,
                'location' => $loc, 'temp_min' => $min, 'temp_max' => $max, 'humidity_max' => $hum,
                'fields' => $fields ? json_encode($fields, JSON_UNESCAPED_UNICODE) : null,
                'results' => $results ? json_encode($results, JSON_UNESCAPED_UNICODE) : null,
                'notes' => $notes, 'sort_order' => ++$order, 'is_active' => true, 'created_at' => $now, 'updated_at' => $now,
            ]);
            $rows = [];
            $k = 0;
            if ($items === 'glass') {
                foreach ($glass as $place => $list) {
                    foreach ($list as [$n, $type, $qty]) {
                        $rows[] = ['journal_id' => $id, 'section' => $place, 'name' => "$n ($type)", 'frequency' => null, 'qty' => $qty, 'sort_order' => ++$k, 'created_at' => $now, 'updated_at' => $now];
                    }
                }
            } elseif (is_array($items)) {
                foreach ($items as $section => $list) {
                    foreach ($list as $it) {
                        [$n, $f] = is_array($it) ? $it : [$it, null];
                        $rows[] = ['journal_id' => $id, 'section' => $section !== '' ? $section : null, 'name' => $n, 'frequency' => $f, 'qty' => null, 'sort_order' => ++$k, 'created_at' => $now, 'updated_at' => $now];
                    }
                }
            }
            if ($rows) {
                DB::table('journal_items')->insert($rows);
            }
        }

        // žaliavų priėmimo ir laikymo sąlygos (lentelė žurnale DI-04/PR-04)
        $sc = [
            ['Miltai', 'iki +18 °C', 'iki 75 %', 'sausa, vėsi patalpa'],
            ['Pienas', '0…+6 °C', null, 'laikyti šaldytuvuose'],
            ['Grietinės ir augalinių riebalų mišinys', '0…+6 °C', null, 'laikyti šaldytuvuose'],
            ['Liesi pieniniai milteliai', '0…+25 °C', 'iki 85 %', 'sausa, vėsi patalpa'],
            ['Kiaušiniai', '0…+18 °C', null, 'sausa, vėsi patalpa'],
            ['Kiaušinių masė', '0…+4 °C', null, 'laikyti šaldytuvuose'],
            ['Cukrus', '+15…+25 °C', 'iki 65 %', 'sausa, vėsi patalpa'],
            ['Ciberžolė', '+20 °C', null, 'sausa patalpa'],
            ['Margarinas', '0…+18 °C', null, 'sausa, vėsi patalpa'],
            ['Kvapnioji medžiaga Cream (grietinėlė)', '+10…+20 °C', null, 'sausa, vėsi patalpa'],
            ['Šaltalankių sultys', '+7…+15 °C', null, 'tamsoje'],
            ['Raudonasis palmių aliejus', '0…+25 °C', null, 'sausa, vėsi patalpa'],
            ['Sviestas', 'ne aukščiau +6 °C', null, 'šaldytuve'],
        ];
        $k = 0;
        foreach ($sc as [$p, $t, $h, $o]) {
            DB::table('storage_conditions')->insert(['product_group' => $p, 'temperature' => $t, 'humidity' => $h, 'other' => $o, 'sort_order' => ++$k, 'created_at' => $now, 'updated_at' => $now]);
        }
    }

    public function down(): void
    {
        DB::table('storage_conditions')->delete();
        DB::table('journal_items')->delete();
        DB::table('journals')->whereNotExists(fn ($q) => $q->from('journal_entries')->whereColumn('journal_entries.journal_id', 'journals.id'))->delete();
    }
};
