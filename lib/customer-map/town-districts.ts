/**
 * Customer Map only: towns (with the spellings seen in real addresses) by district.
 * Used when the ordinary address matching finds nothing. A town that is not
 * certain is left out, so its customers stay listed for fixing.
 */

const TOWNS: Record<string, string> = {
  Colombo: `papiliyana|papliyana|papilyana|h/o papiliyana|h/o papilyana|h/o papiliyane|h/o|head office|
    pickup head office|pepiliyana showroom|ogf|ogf outlet|gothatuwa|gothathuwa|kalubowila|kalubovwila|
    katubedda|katubeddda|narahenpita|ranala|gangodawila|attidiya|baththaramulla|battarmulla|battatamulla|
    polgaswita|polgaovita|mattakkuliya|madapatha|kolannawa|wellawatte|dedigamuwa|waga|athurugriya|
    talawatugoda|wallampitiya|wellampitya|borelesgamuwa|boralesgmuwa|borelasgamuwa|embuldeniya|katuwawala|
    mount lavaniya|mt lavinia|habarakada|matttegoda|mahragama|madampitiya|borrella|dematagoda|mirihana|
    akuregoda|kahathuduwa|thalanagama|thalangama|kirulapona|malambe|angulana|kotikawatha|bellanvila|
    nawinna|thalapathpitiya|raththanapitiya|makumbura|pliyandala|piliyqndala|puwakpitiya|nawagamuwa|
    kiriwaththuduwa|kiriwattuduwa|jayawardanapura|
    koswatta|mallabe|idh|magammana|thalangama south|
    dadigamuwa`,
  Gampaha: `welisara|delgoda|katana|malwana|weliweriya|weliveriya|katunayaka|kochchikade|kochchikada|
    raddolugama|raddolugana|udugampola|udugampla|dekatana|dewalapola|imbulgoda|dompe|pamunugama|
    andiambalama|ekala|badalgama|wathupitiwala|wathurugama|radawana|marandagahamula|dunagaha|gonawala|
    bemmulla|nedungamuwa|pasyala|miunwangoda|buthpitiya|katuwellegama|siyambalape|siyabalape|kaleniya|kalaniya|
    diulapitiya|demanhandiya|urapola|kirillawala|heiyanthuduwa|kotadeniyawa|uduthuththiripitiya|a ela|
    mudungoda|makewita|negambo|kirindiwela|banduragoda|mabodala|weweldeniya|ellakkala|kottugoda|pallewela|
    kimbulapitiya|pepiliyawala|kaleliya|
    dagonne road|viharamawatha|wabada|katuwapitiya|elakanda|ambepussa|danovita|vegouwa|divuldeniya|
    webada|mellawagedara|thiththapaththara|demalagama|watinapaha|thibirigaskatuwa|bokalagama|modarawana`,
  Kalutara: `gonapola|gonapala|gonapola junction|pokunuwita|moronthuduwa|mathugama|payagala|anguruwathota|
    millewa|millawa|waskaduwa|maggona|baduraliya|meegahathenna|iththapana|neboda|govinna|halthota|
    agalawaththa|weboda|wellmilla|welmilla|poruwadanda|moragahahena|kallutara|kalutra|dharga|dharga town|
    darga town`,
  Galle: `elpitiya|elpitiya loc|balapitiya|neluwa|baddegama|amabalangoda|batapola|ahungalle|ahungalla|
    ahunglle|karapitiya|kosgoda|kuleegoda|yakkalamulla|rathgama|induruwa|gintota|habaraduwa|unawatuna|
    talpe|thalgaswala|akmeemana|boossa|benthota|ampegama|
    walahanduuwa|
    nindana|gallandala|maththaka|thelwaththa|opatha|ethkandura`,
  Matara: `mirissa|akuressa|kamburupitiya|dickwella|dikwella|devinuwara|hakmana|morawaka|talalla|deiyandara|
    pitabaddara|pitabeddara|telijjawila|denipitiya|kottegoda|mathara|urugamuwa|
    pulhulwalla|yatiyana|yatiyama|ruhuna`,
  Hambantota: `nakulugamuwa|sooriyawewa|sooriyawewe|suriyawewa|sooriyawewa town|middeniya|walasmulla|
    katuwana|ranna|hungama|hambanthota|hamabanthota|vitharandeniya|angunakolapelessa|agunkolapalessa|
    tissamaharamaya|thissamaharama|thissaamaharama|lunugamwehera|ambalanthota|weeravila|debarawewa|
    medamulana|
    kariyamaditta|
    barawakumbuka`,
  Monaragala: `buttala|buttalata|siyambalanduwa|bibile|sewanagala|thanamalvila|thanamawilla|okkampitiya|
    katharagama|kataragama|medagama|madulla|ethiliwewa`,
  Ratnapura: `kalawana|belihuloya|pallebedda|pallebadda|udawalawe|udawalawa|rathanapura|ratnpura|ratnapaura|
    kuruvita|kahawatte|opanayaka|bulutota|lellopitiya|atakalanpanna|udakarawita|
    kolombageara|mandire|
    muladiyawala`,
  Kegalle: `dehiowita|mawanalla|mawanalle|hemmatagama|hemmathagama|aranayaka|nelundeniya|bulathkohupitiya|
    yatiyanthota|kithulgala|kotiyakumbura|galigamuwa|kagalle|kegella|amithirigala|mawanelle|
    imbulgasdeniya|gevilipitiya|doravaka|kudadeniya|nooriya|ussapitiya|
    pitagaldeniya|gonagala|kehelpannala`,
  Kandy: `kengalla|handessa|theldeniya|teldeniya|katugasthota|danthure|harispaththuwa|galagedara|hassalaka|
    hasalaka|doluwa|pussellawa|muruthalawa|manikdiwela|mahanuwara|watapuluwa|poojapitiya|ankumbura|
    werellagama|ulapane|gomagoda|kiribathkubura|
    heeressagala|yahalathenna|
    waligalla|doragamuwa|kapuliyadda|palleweliketiya|malpana`,
  "Nuwara Eliya": `rikillagaskada|rikilla gaskada|walapane|kotagala|kottagala|padiyapelella|watawala|
    agarapathana|maskeliya|udapussellawa|bogawantalawa|ragala|halgranoya|nuwareliya|hanguranketha|
    hagurnketha|
    no 64 palallpathana ragala halgranoya|
    udubulathgama`,
  Matale: `naula|sigiriya|rattota|ukuwela|ukuwel|mathale|dewahuwa|
    madipola|palapathwela|pallegama|
    malwatta road`,
  Kurunegala: `maho|mahawa|galgamuwa|ibbagamuwa|dambadeniya|bingiriya|pothuhera|ambanpola|polpithigama|
    kurungla|kurunagala|melsiripura|gokarella|ridigama|rideegama|katupotha|pannal|dodamgaslanda|
    kalugamuwa|bujjomuwa|sandalankawa|uhumeeya|makandura|weerapokuna|
    halmillawewa|kanadeniyawala|labbala|monnekulama|ilukhena|kubukgata|meegalawa|kadigamuwa|anukkane|horombawa|kithalawa|thalakolawewa|nawathalwatta|welpalla`,
  Puttalam: `dummalasooriya|puttlam|puttalama|kalpitiya|halawatha|battuluoya|madurankuliya|norochcholai|
    mundel|kakkapalliya|arachchikattuwa|pallama|anamaduwa|naththandiya|bangadeniya|lunuvila|nainamadama|
    kottukachchiya|
    mahawawa|kudawawa`,
  Anuradhapura: `galnewa|kahatagasdigiliya|padaviya|mihintale|mihinthale|horowpothana|madawachchiya|rabewa|
    thalawa|anuradaphura|anuradhpura|maradankadawala|kakirawa|galenbidunuwewa|
    bogashandiya|kattiyawa|gemunupura|kiralogama|
    kalaoya|morakewa|kalankuttiya`,
  Polonnaruwa: `hingurakgoda|higurakgoda|medirigiriya|bakamuna|welikanda|polonnaruva|giritale|manampitiya|
    diulankadavala|aththanakadawala`,
  Trincomalee: `kinniya|trincomale|kanthale|kantalai`,
  Batticaloa: `chenkaladi|valaichenai|vantharumoolai|oddamavadi`,
  Ampara: `kalmunai|sammanthurai|sammanthurei|addalaichenai|nintavur|akkaraipattu|thambiluvil|pothuvil|
    higurana|padiyathalawa|padiyatalawa|dehiaththakandiya|dehiyaththakandiya|dehiattakandiya|inginiyagala|
    hulannuge`,
  Badulla: `diyathalawa|hali ela|girandurukotte|mahiyangana|boralanda|nikapotha|madulsima|mirahawaththa|
    uvaparanagama|keppetipola|
    nugathalawa|hebarawa|bogahakumbura|hopton|
    maussagolla`,
  Jaffna: `chavakachcheri|uduvil|jaffana|kankesanthurai`,
  Vavuniya: `vauniya`,
  Mullaitivu: `mankulam|
    welioya`,
};

const DISTRICT_BY_TOWN = new Map<string, string>(
  Object.entries(TOWNS).flatMap(([district, towns]) =>
    towns.split("|").map((town): [string, string] => [town.trim(), district])
  )
);

/** Postcodes seen where the address names no town. */
const DISTRICT_BY_POSTCODE: Record<string, string> = {
  "11550": "Gampaha",
  "71000": "Kegalle",
  "71540": "Kegalle",
};

/** "Dharga Town.", "Addalaichenai-15" and "Kinniya 03" name the town without the extras. */
const townKey = (value: string) =>
  value
    .toLowerCase()
    .replace(/\s*-?\s*\d+\s*$/, "")
    .replace(/[.;:]+$/, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * District of the town an address ends with. Parts are read from the end, so a
 * note after the town ("pickup", a postcode, "paid via koko") is stepped over.
 * A part has to be exactly a town name.
 */
export function districtFromLastTown(address: string): string | null {
  const parts = address.split(",");
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const postcode = DISTRICT_BY_POSTCODE[parts[i].trim()];
    if (postcode) return postcode;
    const key = townKey(parts[i]);
    // "Col 06" loses its number above.
    if (/^(col|colombo|coombo)$/.test(key)) return "Colombo";
    const district = DISTRICT_BY_TOWN.get(key);
    if (district) return district;
  }
  return null;
}
