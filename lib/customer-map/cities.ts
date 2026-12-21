/**
 * Customer Map: towns and cities with a position on the map, so the heatmap can
 * show where inside a district customers are. Positions are approximate (good to
 * about a kilometre or two, which is plenty for a soft heat blob). A town that is
 * not listed here is still counted in its district, as a blob at the district centre.
 * Each town's district comes from `CITY_TO_DISTRICT` in lib/address-district.ts.
 */

export const CITY_COORDS: Record<string, [lat: number, lng: number]> = {
  // Colombo
  Colombo: [6.9344, 79.8428],
  Kotte: [6.8905, 79.9187],
  Boralesgamuwa: [6.842, 79.9],
  Battaramulla: [6.9018, 79.9235],
  Piliyandala: [6.8018, 79.9228],
  "Mount Lavinia": [6.8389, 79.8653],
  Dehiwala: [6.8511, 79.8659],
  Maharagama: [6.848, 79.9265],
  Avissawella: [6.9553, 80.2114],
  Homagama: [6.8441, 80.0023],
  Rajagiriya: [6.9106, 79.8942],
  Nugegoda: [6.8649, 79.8997],
  Moratuwa: [6.773, 79.8816],
  Kaduwela: [6.93, 79.984],
  Malabe: [6.9061, 79.9582],
  Pannipitiya: [6.8485, 79.9494],
  Kottawa: [6.8419, 79.9655],
  Athurugiriya: [6.875, 79.999],
  Nawala: [6.8947, 79.8885],
  Angoda: [6.934, 79.907],
  Thalawathugoda: [6.8725, 79.936],
  Wellampitiya: [6.938, 79.894],
  Hanwella: [6.9035, 80.0836],
  Kolonnawa: [6.933, 79.88],
  Pelawatte: [6.898, 79.934],
  Hokandara: [6.879, 79.968],
  Kohuwala: [6.866, 79.882],
  Pitakotte: [6.873, 79.91],
  Pepiliyana: [6.858, 79.901],
  Mattegoda: [6.825, 79.958],
  Meegoda: [6.8434, 80.0467],
  Kosgama: [6.942, 80.125],
  Ratmalana: [6.819, 79.883],
  Kesbewa: [6.79, 79.939],
  Padukka: [6.845, 80.092],
  Godagama: [6.825, 80.025],
  Mulleriyawa: [6.931, 79.942],
  Kotikawatta: [6.933, 79.902],
  Wellawatta: [6.875, 79.859],
  Bambalapitiya: [6.89, 79.856],
  Kollupitiya: [6.91, 79.849],
  Borella: [6.914, 79.878],

  // Gampaha
  Kiribathgoda: [6.9785, 79.9275],
  Katunayake: [7.1698, 79.884],
  Minuwangoda: [7.17, 79.95],
  Kadawatha: [7.001, 79.951],
  Gampaha: [7.0873, 79.9925],
  Negombo: [7.209, 79.8358],
  Wattala: [6.989, 79.89],
  Kelaniya: [6.9553, 79.922],
  "Ja-Ela": [7.074, 79.892],
  Ragama: [7.028, 79.92],
  Seeduwa: [7.12, 79.89],
  Mirigama: [7.242, 80.133],
  Nittambuwa: [7.144, 80.097],
  Veyangoda: [7.156, 80.06],
  Kotugoda: [7.083, 79.941],
  Kirindiwele: [7.08, 80.05],
  Yakkala: [7.098, 80.016],
  Ganemulla: [7.0657, 80.0034],
  Kandana: [7.05, 79.897],
  Divulapitiya: [7.22, 80.014],
  Attanagalla: [7.11, 80.12],
  Makola: [7.0, 79.94],
  Peliyagoda: [6.968, 79.89],
  Mahabage: [6.999, 79.904],
  Biyagama: [6.957, 79.992],

  // Kalutara
  Bandaragama: [6.714, 79.988],
  Panadura: [6.7132, 79.904],
  Kalutara: [6.5854, 79.9607],
  Horana: [6.715, 80.062],
  Wadduwa: [6.665, 79.928],
  Beruwala: [6.479, 79.982],
  Aluthgama: [6.43, 79.999],
  Ingiriya: [6.744, 80.15],
  Matugama: [6.521, 80.113],
  Alubomulla: [6.703, 79.91],
  Agalawatta: [6.542, 80.159],
  Millaniya: [6.696, 80.036],
  Bulathsinhala: [6.688, 80.18],

  // Galle
  Galle: [6.0535, 80.221],
  Ambalangoda: [6.235, 80.054],
  Bentota: [6.415, 80.005],
  Hikkaduwa: [6.14, 80.103],
  Ahangama: [5.971, 80.364],
  Imaduwa: [6.095, 80.31],

  // Matara
  Matara: [5.9485, 80.5353],
  Weligama: [5.974, 80.429],
  Deniyaya: [6.341, 80.556],

  // Hambantota
  Tissamaharama: [6.279, 81.287],
  Hambantota: [6.14, 81.115],
  Tangalle: [6.04, 80.795],
  Ambalantota: [6.119, 81.03],
  Beliatta: [6.043, 80.734],

  // Ratnapura
  Embilipitiya: [6.343, 80.849],
  Ratnapura: [6.6828, 80.3992],
  Balangoda: [6.659, 80.693],
  Pelmadulla: [6.623, 80.542],
  Eheliyagoda: [6.847, 80.27],
  Kuruwita: [6.779, 80.364],
  Godakawela: [6.5, 80.63],
  Kahawatta: [6.599, 80.457],
  Nivithigala: [6.552, 80.3],
  Rakwana: [6.462, 80.602],

  // Kegalle
  Kegalle: [7.2513, 80.3464],
  Mawanella: [7.253, 80.444],
  Rambukkana: [7.325, 80.391],
  Warakapola: [7.224, 80.198],
  Ruwanwella: [7.051, 80.256],
  Deraniyagala: [6.924, 80.338],
  Yatiyantota: [6.989, 80.297],

  // Kandy
  Kandy: [7.2906, 80.6337],
  Nawalapitiya: [7.045, 80.536],
  Peradeniya: [7.266, 80.597],
  Katugastota: [7.326, 80.624],
  Kadugannawa: [7.254, 80.524],
  Gampola: [7.164, 80.57],
  Wattegama: [7.353, 80.686],
  Kundasale: [7.283, 80.69],
  Digana: [7.298, 80.737],
  Pilimathalawa: [7.263, 80.547],
  Akurana: [7.366, 80.613],
  Ampitiya: [7.274, 80.646],

  // Matale
  Matale: [7.4675, 80.6234],
  Dambulla: [7.87, 80.649],
  Galewela: [7.756, 80.575],

  // Nuwara Eliya
  "Nuwara Eliya": [6.9497, 80.7891],
  Hatton: [6.892, 80.595],

  // Badulla
  Badulla: [6.9934, 81.055],
  Mahiyanganaya: [7.332, 80.999],
  Bandarawela: [6.83, 80.989],
  Haputale: [6.766, 80.956],
  Welimada: [6.904, 80.912],
  Passara: [6.931, 81.145],
  Ella: [6.8667, 81.0466],
  Haldummulla: [6.765, 80.886],
  Diyatalawa: [6.807, 80.964],

  // Monaragala
  Monaragala: [6.872, 81.35],
  Wellawaya: [6.733, 81.104],
  Thanamalwila: [6.44, 81.119],

  // Anuradhapura
  Anuradhapura: [8.3114, 80.4037],
  Kekirawa: [8.036, 80.597],
  Thambuttegama: [8.159, 80.297],
  Medawachchiya: [8.54, 80.49],
  Eppawala: [8.15, 80.38],
  Nochchiyagama: [8.32, 80.2],
  Habarana: [8.039, 80.749],

  // Polonnaruwa, Trincomalee, Batticaloa, Ampara
  Polonnaruwa: [7.9403, 81.0188],
  Trincomalee: [8.56, 81.2],
  Batticaloa: [7.731, 81.6747],
  Ampara: [7.2975, 81.682],
  Pottuvil: [6.89, 81.82],

  // Puttalam
  Puttalam: [8.0362, 79.8283],
  Chilaw: [7.5758, 79.7953],
  Wennappuwa: [7.351, 79.854],
  Nattandiya: [7.408, 79.86],
  Dankotuwa: [7.301, 79.878],
  Marawila: [7.412, 79.835],
  Madampe: [7.503, 79.824],
  Katuneriya: [7.383, 79.85],

  // Kurunegala
  Kurunegala: [7.4863, 80.3647],
  Kuliyapitiya: [7.468, 80.042],
  Giriulla: [7.331, 80.125],
  Wariyapola: [7.624, 80.237],
  Polgahawela: [7.334, 80.3],
  Alawwa: [7.3, 80.23],
  Nikaweratiya: [7.75, 80.117],

  // North
  Vavuniya: [8.7514, 80.4971],
  Mannar: [8.981, 79.9044],
  Jaffna: [9.6615, 80.0255],
  Kilinochchi: [9.3803, 80.377],
  Mullaitivu: [9.26, 80.79],
};

/** Other spellings of the towns above, so one town is not split into two blobs. */
const CITY_SPELLINGS: Record<string, string> = {
  "Sri Jayawardenepura Kotte": "Kotte",
  Kegalla: "Kegalle",
  Jaela: "Ja-Ela",
  Pelawatta: "Pelawatte",
  Maththegoda: "Mattegoda",
  Rathmalana: "Ratmalana",
  Beliatte: "Beliatta",
};

/** The name a town is counted under, or null when it has no position on the map. */
export function mapCityName(town: string | null | undefined): string | null {
  if (!town) return null;
  const name = CITY_SPELLINGS[town] ?? town;
  return CITY_COORDS[name] ? name : null;
}
