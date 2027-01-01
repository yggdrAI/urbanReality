/**
 * Delhi NCR reference data for the intelligence core.
 *
 * Coordinates are approximate public-knowledge locations suitable for planning-grade
 * screening, NOT survey-grade GIS. Every consumer must attach REFERENCE provenance.
 * Replace with authoritative layers (MCD wards, DJB network, DISCOM substations) when
 * available — CityModel.fromBoundaries() accepts real ward GeoJSON.
 */
import { DATA_KINDS, makeProvenance } from './provenance.js';

export const REFERENCE_PROVENANCE = makeProvenance({
  source: 'UrbanReality NCR reference set (approximate public locations)',
  kind: DATA_KINDS.REFERENCE,
  method: 'Hand-curated from public maps; coordinates ±300 m',
  note: 'Screening-grade. Verify against authoritative municipal GIS before decisions.',
});

export const ANALYSIS_BBOX = Object.freeze({ west: 76.86, east: 77.56, south: 28.34, north: 28.89 });
export const ZONE_CELL_DEG = 0.02;
export const BASE_YEAR = 2026;

/**
 * Approximate city extents. Order matters: first match wins.
 * population2026 / growth: approximate projections from Census-2011 decadal growth.
 */
export const NCR_CITIES = [
  {
    id: 'delhi',
    name: 'Delhi (NCT)',
    population2026: 22_000_000,
    annualGrowth: 0.016,
    domesticSupplyLpcd: null, // modeled from WTP capacities below
    groundwaterStress: 0.55,
    ring: [[76.84, 28.64], [76.95, 28.84], [77.10, 28.88], [77.20, 28.89], [77.25, 28.84], [77.23, 28.74], [77.32, 28.72], [77.34, 28.66], [77.33, 28.60], [77.34, 28.55], [77.30, 28.50], [77.25, 28.43], [77.15, 28.41], [77.10, 28.49], [76.95, 28.52], [76.84, 28.56], [76.84, 28.64]],
  },
  {
    id: 'noida',
    name: 'Noida',
    population2026: 1_000_000,
    annualGrowth: 0.042,
    domesticSupplyLpcd: 180,
    groundwaterStress: 0.5,
    ring: [[77.31, 28.62], [77.42, 28.62], [77.45, 28.55], [77.43, 28.47], [77.34, 28.47], [77.30, 28.54], [77.31, 28.62]],
  },
  {
    id: 'greater_noida',
    name: 'Greater Noida',
    population2026: 450_000,
    annualGrowth: 0.055,
    domesticSupplyLpcd: 160,
    groundwaterStress: 0.45,
    ring: [[77.43, 28.52], [77.56, 28.52], [77.56, 28.40], [77.42, 28.40], [77.40, 28.47], [77.43, 28.52]],
  },
  {
    id: 'ghaziabad',
    name: 'Ghaziabad',
    population2026: 2_300_000,
    annualGrowth: 0.028,
    domesticSupplyLpcd: 150,
    groundwaterStress: 0.6,
    ring: [[77.33, 28.62], [77.34, 28.66], [77.32, 28.72], [77.35, 28.78], [77.50, 28.74], [77.52, 28.62], [77.42, 28.62], [77.33, 28.62]],
  },
  {
    id: 'gurugram',
    name: 'Gurugram',
    population2026: 1_700_000,
    annualGrowth: 0.038,
    domesticSupplyLpcd: 135,
    groundwaterStress: 0.8,
    ring: [[76.88, 28.52], [76.95, 28.52], [77.10, 28.49], [77.15, 28.41], [77.13, 28.36], [76.93, 28.36], [76.86, 28.42], [76.88, 28.52]],
  },
  {
    id: 'faridabad',
    name: 'Faridabad',
    population2026: 1_900_000,
    annualGrowth: 0.022,
    domesticSupplyLpcd: 120,
    groundwaterStress: 0.5,
    ring: [[77.25, 28.43], [77.30, 28.50], [77.34, 28.47], [77.36, 28.36], [77.27, 28.33], [77.20, 28.36], [77.15, 28.41], [77.25, 28.43]],
  },
];

/** Density kernels: amplitude (relative) and sigma (km). */
export const DENSITY_ANCHORS = [
  { lat: 28.656, lng: 77.230, a: 1.0, s: 4 },   // Old Delhi
  { lat: 28.640, lng: 77.290, a: 1.1, s: 4 },   // East Delhi
  { lat: 28.700, lng: 77.280, a: 1.1, s: 3 },   // North-East Delhi
  { lat: 28.620, lng: 77.060, a: 0.9, s: 5 },   // West Delhi
  { lat: 28.720, lng: 77.120, a: 0.85, s: 5 },  // Rohini / NW
  { lat: 28.520, lng: 77.240, a: 0.8, s: 4 },   // South Delhi
  { lat: 28.650, lng: 77.170, a: 0.8, s: 3 },   // Karol Bagh / Patel Nagar
  { lat: 28.580, lng: 77.040, a: 0.6, s: 4 },   // Dwarka
  { lat: 28.460, lng: 77.030, a: 0.6, s: 5 },   // Gurugram
  { lat: 28.570, lng: 77.340, a: 0.6, s: 5 },   // Noida
  { lat: 28.670, lng: 77.430, a: 0.7, s: 5 },   // Ghaziabad
  { lat: 28.400, lng: 77.310, a: 0.7, s: 5 },   // Faridabad
  { lat: 28.470, lng: 77.500, a: 0.35, s: 5 },  // Greater Noida
];

/** Land-use anchor circles (radius km). */
export const LANDUSE_ANCHORS = {
  green: [
    { name: 'Central Ridge', lat: 28.645, lng: 77.195, r: 1.8 },
    { name: 'Northern Ridge', lat: 28.685, lng: 77.215, r: 1.0 },
    { name: 'Asola Bhatti / Southern Ridge', lat: 28.470, lng: 77.230, r: 4.0 },
    { name: 'Sanjay Van', lat: 28.530, lng: 77.175, r: 2.0 },
    { name: 'Lodhi Garden / Lutyens green', lat: 28.595, lng: 77.215, r: 1.5 },
    { name: 'Aravalli (Gurugram)', lat: 28.430, lng: 77.120, r: 3.0 },
    { name: 'Aravalli (Faridabad)', lat: 28.440, lng: 77.250, r: 3.0 },
    { name: 'Okhla Bird Sanctuary', lat: 28.555, lng: 77.310, r: 1.0 },
  ],
  industrial: [
    { name: 'Okhla Industrial Area', lat: 28.530, lng: 77.275, r: 1.8 },
    { name: 'Naraina / Mayapuri', lat: 28.630, lng: 77.130, r: 1.5 },
    { name: 'Wazirpur', lat: 28.700, lng: 77.165, r: 1.2 },
    { name: 'Bawana', lat: 28.800, lng: 77.050, r: 2.5 },
    { name: 'Narela', lat: 28.855, lng: 77.100, r: 2.0 },
    { name: 'Mundka', lat: 28.680, lng: 77.030, r: 2.0 },
    { name: 'Noida Phase 2', lat: 28.530, lng: 77.390, r: 2.0 },
    { name: 'Sahibabad', lat: 28.670, lng: 77.350, r: 1.8 },
    { name: 'Faridabad NIT', lat: 28.380, lng: 77.290, r: 2.5 },
    { name: 'Udyog Vihar', lat: 28.500, lng: 77.080, r: 1.5 },
  ],
  commercial: [
    { name: 'Connaught Place', lat: 28.632, lng: 77.219, r: 1.2 },
    { name: 'Nehru Place', lat: 28.549, lng: 77.252, r: 1.0 },
    { name: 'Karol Bagh', lat: 28.651, lng: 77.190, r: 1.0 },
    { name: 'Cyber City', lat: 28.495, lng: 77.089, r: 1.5 },
    { name: 'Noida Sector 18', lat: 28.570, lng: 77.321, r: 1.0 },
    { name: 'Chandni Chowk', lat: 28.656, lng: 77.230, r: 1.0 },
    { name: 'Rajouri Garden', lat: 28.647, lng: 77.122, r: 1.0 },
    { name: 'Saket', lat: 28.528, lng: 77.217, r: 0.8 },
  ],
  institutional: [
    { name: 'Central Vista / Lutyens', lat: 28.610, lng: 77.210, r: 2.0 },
    { name: 'JNU / IIT Delhi', lat: 28.545, lng: 77.190, r: 1.5 },
    { name: 'DU North Campus', lat: 28.688, lng: 77.210, r: 1.0 },
    { name: 'Delhi Cantonment', lat: 28.590, lng: 77.140, r: 2.5 },
  ],
  transport: [
    { name: 'IGI Airport', lat: 28.556, lng: 77.100, r: 2.5 },
    { name: 'Hindon Airport', lat: 28.705, lng: 77.360, r: 1.2 },
    { name: 'New Delhi Railway Station', lat: 28.642, lng: 77.220, r: 0.6 },
  ],
  planned: [
    { name: 'Dwarka', lat: 28.580, lng: 77.040, r: 4.0 },
    { name: 'Rohini', lat: 28.730, lng: 77.100, r: 4.0 },
    { name: 'Noida sectors', lat: 28.570, lng: 77.350, r: 6.0 },
    { name: 'Greater Noida', lat: 28.470, lng: 77.500, r: 6.0 },
    { name: 'New Gurugram', lat: 28.420, lng: 77.020, r: 5.0 },
    { name: 'Vasant Kunj', lat: 28.520, lng: 77.155, r: 1.5 },
  ],
};

/** Yamuna river centre-line (approximate). */
export const YAMUNA = [
  { lat: 28.880, lng: 77.200 }, { lat: 28.830, lng: 77.215 }, { lat: 28.780, lng: 77.225 },
  { lat: 28.740, lng: 77.232 }, { lat: 28.711, lng: 77.235 }, { lat: 28.680, lng: 77.242 },
  { lat: 28.655, lng: 77.250 }, { lat: 28.630, lng: 77.262 }, { lat: 28.600, lng: 77.272 },
  { lat: 28.570, lng: 77.285 }, { lat: 28.543, lng: 77.310 }, { lat: 28.500, lng: 77.330 },
  { lat: 28.450, lng: 77.350 }, { lat: 28.380, lng: 77.370 },
];

/** Najafgarh drain (approximate). */
export const NAJAFGARH_DRAIN = [
  { lat: 28.560, lng: 76.880 }, { lat: 28.610, lng: 76.980 }, { lat: 28.645, lng: 77.080 },
  { lat: 28.672, lng: 77.140 }, { lat: 28.712, lng: 77.230 },
];

/** Recurring monsoon waterlogging hotspots (public reporting). */
export const WATERLOGGING_HOTSPOTS = [
  { name: 'Minto Bridge', lat: 28.632, lng: 77.224 },
  { name: 'ITO', lat: 28.628, lng: 77.241 },
  { name: 'Pul Prahladpur', lat: 28.500, lng: 77.285 },
  { name: 'Zakhira', lat: 28.660, lng: 77.150 },
  { name: 'Azad Market', lat: 28.666, lng: 77.206 },
  { name: 'Moolchand', lat: 28.567, lng: 77.235 },
  { name: 'Dhaula Kuan', lat: 28.592, lng: 77.163 },
  { name: 'Hero Honda Chowk', lat: 28.428, lng: 77.012 },
  { name: 'Mehrauli-Badarpur Rd', lat: 28.505, lng: 77.230 },
  { name: 'Kirari', lat: 28.700, lng: 77.050 },
];

function ellipse(center, dLat, dLng, n = 24) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push({ lat: center.lat + Math.sin(a) * dLat, lng: center.lng + Math.cos(a) * dLng });
  }
  return pts;
}

/** Schematic arterial network (approximate alignments). */
export const CORRIDORS = [
  { id: 'ring_road', name: 'Ring Road (schematic)', lanes: 6, line: ellipse({ lat: 28.615, lng: 77.205 }, 0.065, 0.075) },
  { id: 'outer_ring', name: 'Outer Ring Road (schematic)', lanes: 6, line: ellipse({ lat: 28.625, lng: 77.165 }, 0.11, 0.12).filter((p) => p.lng < 77.27) },
  { id: 'nh48', name: 'NH-48 (Delhi–Gurugram)', lanes: 8, line: [{ lat: 28.592, lng: 77.163 }, { lat: 28.545, lng: 77.120 }, { lat: 28.500, lng: 77.090 }, { lat: 28.460, lng: 77.040 }, { lat: 28.420, lng: 76.990 }, { lat: 28.370, lng: 76.940 }] },
  { id: 'nh44', name: 'NH-44 (GT Karnal Rd)', lanes: 6, line: [{ lat: 28.705, lng: 77.180 }, { lat: 28.760, lng: 77.150 }, { lat: 28.820, lng: 77.120 }, { lat: 28.880, lng: 77.100 }] },
  { id: 'nh9', name: 'NH-9 (Delhi–Ghaziabad)', lanes: 8, line: [{ lat: 28.588, lng: 77.258 }, { lat: 28.620, lng: 77.300 }, { lat: 28.645, lng: 77.350 }, { lat: 28.655, lng: 77.430 }, { lat: 28.660, lng: 77.500 }] },
  { id: 'dnd_expressway', name: 'DND + Noida–Gr. Noida Expressway', lanes: 6, line: [{ lat: 28.585, lng: 77.265 }, { lat: 28.570, lng: 77.315 }, { lat: 28.540, lng: 77.345 }, { lat: 28.500, lng: 77.400 }, { lat: 28.460, lng: 77.490 }] },
  { id: 'mathura_road', name: 'Mathura Road (NH-19)', lanes: 6, line: [{ lat: 28.585, lng: 77.245 }, { lat: 28.530, lng: 77.280 }, { lat: 28.470, lng: 77.300 }, { lat: 28.400, lng: 77.310 }, { lat: 28.340, lng: 77.320 }] },
  { id: 'rohtak_road', name: 'Rohtak Road', lanes: 6, line: [{ lat: 28.660, lng: 77.170 }, { lat: 28.675, lng: 77.100 }, { lat: 28.685, lng: 77.030 }, { lat: 28.690, lng: 76.940 }] },
  { id: 'najafgarh_road', name: 'Najafgarh Road', lanes: 4, line: [{ lat: 28.645, lng: 77.160 }, { lat: 28.625, lng: 77.080 }, { lat: 28.610, lng: 76.980 }] },
  { id: 'mg_road_ggn', name: 'MG Road (Gurugram)', lanes: 4, line: [{ lat: 28.500, lng: 77.160 }, { lat: 28.480, lng: 77.100 }, { lat: 28.475, lng: 77.070 }] },
];

export const AQI_STATIONS = [
  ['DEL_ALI', 'Alipur', 28.8153, 77.1530, 'delhi'], ['DEL_AV', 'Anand Vihar', 28.6469, 77.3160, 'delhi'],
  ['DEL_BAW', 'Bawana', 28.7762, 77.0510, 'delhi'], ['DEL_DWK', 'Dwarka Sector 8', 28.5710, 77.0719, 'delhi'],
  ['DEL_ITO', 'ITO', 28.6317, 77.2494, 'delhi'], ['DEL_JAH', 'Jahangirpuri', 28.7328, 77.1706, 'delhi'],
  ['DEL_JLN', 'JLN Stadium', 28.5828, 77.2342, 'delhi'], ['DEL_KSR', 'Dr. Karni Singh Range', 28.4986, 77.2648, 'delhi'],
  ['DEL_LOD', 'Lodhi Road', 28.5918, 77.2273, 'delhi'], ['DEL_MDC', 'Major Dhyan Chand Stadium', 28.6119, 77.2372, 'delhi'],
  ['DEL_MM', 'Mandir Marg', 28.6364, 77.1986, 'delhi'], ['DEL_MUN', 'Mundka', 28.6846, 77.0765, 'delhi'],
  ['DEL_NAR', 'Narela', 28.8228, 77.1019, 'delhi'], ['DEL_OKH', 'Okhla Phase-2', 28.5308, 77.2713, 'delhi'],
  ['DEL_PAT', 'Patparganj', 28.6237, 77.2872, 'delhi'], ['DEL_PB', 'Punjabi Bagh', 28.6740, 77.1310, 'delhi'],
  ['DEL_PUS', 'Pusa Campus', 28.6391, 77.1462, 'delhi'], ['DEL_RKP', 'RK Puram', 28.5632, 77.1869, 'delhi'],
  ['DEL_ROH', 'Rohini Sector 16', 28.7325, 77.1199, 'delhi'], ['DEL_SAM', 'Sri Aurobindo Marg', 28.5313, 77.1901, 'delhi'],
  ['DEL_SV', 'Sonia Vihar', 28.7107, 77.2492, 'delhi'], ['DEL_VV', 'Vivek Vihar', 28.6724, 77.3153, 'delhi'],
  ['DEL_WAZ', 'Wazirpur', 28.6997, 77.1654, 'delhi'], ['NOIDA_1', 'Sector 1, Noida', 28.5898, 77.3108, 'noida'],
  ['NOIDA_125', 'Sector 125, Noida', 28.5447, 77.3331, 'noida'], ['NOIDA_62', 'Sector 62, Noida', 28.6245, 77.3577, 'noida'],
  ['GR_NOIDA_KP3', 'Knowledge Park III', 28.4727, 77.4820, 'greater_noida'], ['GZB_IND', 'Indirapuram', 28.6476, 77.3712, 'ghaziabad'],
  ['GZB_LON', 'Loni', 28.7520, 77.2880, 'ghaziabad'], ['GZB_SN', 'Sanjay Nagar', 28.6854, 77.4538, 'ghaziabad'],
  ['GZB_VAS', 'Vasundhara', 28.6603, 77.3575, 'ghaziabad'], ['GUR_51', 'Sector 51, Gurugram', 28.4312, 77.0725, 'gurugram'],
  ['GUR_NISE', 'Gwal Pahari', 28.4230, 77.1500, 'gurugram'], ['GUR_TERI', 'TERI Gram', 28.4275, 77.1465, 'gurugram'],
  ['GUR_VIK', 'Vikas Sadan', 28.4501, 77.0263, 'gurugram'], ['FAR_11', 'Sector 11, Faridabad', 28.3773, 77.3164, 'faridabad'],
  ['FAR_30', 'Sector 30, Faridabad', 28.4089, 77.3087, 'faridabad'], ['FAR_NIT', 'New Industrial Town', 28.3800, 77.2950, 'faridabad'],
].map(([id, name, lat, lng, city]) => ({ id, name, lat, lng, city }));

/** Critical infrastructure nodes. capacity units: beds / MVA / MGD / MLD. */
export const INFRASTRUCTURE = [
  // Hospitals (beds approximate)
  ...[
    ['hosp_aiims', 'AIIMS Delhi', 28.5672, 77.2100, 2400],
    ['hosp_safdarjung', 'Safdarjung Hospital', 28.5685, 77.2020, 2900],
    ['hosp_lnjp', 'Lok Nayak Hospital', 28.6360, 77.2410, 2000],
    ['hosp_rml', 'Ram Manohar Lohia Hospital', 28.6180, 77.2070, 1500],
    ['hosp_lhmc', 'Lady Hardinge Medical College', 28.6370, 77.2180, 900],
    ['hosp_gtb', 'Guru Teg Bahadur Hospital', 28.6740, 77.3140, 1500],
    ['hosp_sgrh', 'Sir Ganga Ram Hospital', 28.6385, 77.1896, 675],
    ['hosp_blk', 'BLK-Max Hospital', 28.6436, 77.1795, 650],
    ['hosp_ddu', 'Deen Dayal Upadhyay Hospital', 28.6293, 77.1122, 640],
    ['hosp_bjrm', 'Babu Jagjivan Ram Hospital', 28.7300, 77.1700, 500],
    ['hosp_sgm', 'Sanjay Gandhi Memorial Hospital', 28.7005, 77.0795, 300],
    ['hosp_bsa', 'Dr. BSA Hospital Rohini', 28.7090, 77.1160, 500],
    ['hosp_max_saket', 'Max Saket', 28.5275, 77.2132, 530],
    ['hosp_apollo', 'Indraprastha Apollo', 28.5406, 77.2837, 710],
    ['hosp_fortis_okhla', 'Fortis Escorts Heart Institute', 28.5605, 77.2733, 310],
    ['hosp_igh_dwarka', 'Indira Gandhi Hospital Dwarka', 28.5705, 77.0450, 700],
    ['hosp_lbs', 'Lal Bahadur Shastri Hospital', 28.6280, 77.3050, 100],
    ['hosp_max_ppg', 'Max Patparganj', 28.6331, 77.3052, 400],
    ['hosp_medanta', 'Medanta Gurugram', 28.4395, 77.0405, 1250],
    ['hosp_civil_ggn', 'Civil Hospital Gurugram', 28.4660, 77.0300, 300],
    ['hosp_fortis_noida', 'Fortis Noida', 28.6186, 77.3726, 200],
    ['hosp_dh_noida', 'District Hospital Noida', 28.5760, 77.3450, 200],
    ['hosp_mmg_gzb', 'MMG District Hospital Ghaziabad', 28.6680, 77.4350, 300],
    ['hosp_bk_fbd', 'BK Civil Hospital Faridabad', 28.3850, 77.3050, 200],
    ['hosp_gims', 'GIMS Greater Noida', 28.4590, 77.5280, 300],
  ].map(([id, name, lat, lng, capacity]) => ({ id, type: 'hospital', name, lat, lng, capacity, unit: 'beds', critical: true, backupHours: 24 })),

  // Power substations (400/220 kV; MVA approximate)
  ...[
    ['ss_bawana', 'Bawana 400 kV', 28.8000, 77.0300, 1890],
    ['ss_bamnauli', 'Bamnauli 400 kV', 28.5550, 77.0000, 1890],
    ['ss_maharanibagh', 'Maharani Bagh 400 kV', 28.5850, 77.2650, 1890],
    ['ss_mandola', 'Mandola 400 kV', 28.7500, 77.3000, 1890],
    ['ss_harshvihar', 'Harsh Vihar 400 kV', 28.7050, 77.3150, 1260],
    ['ss_tughlakabad', 'Tughlakabad 400 kV', 28.5000, 77.2650, 1260],
    ['ss_ip', 'IP Estate 220 kV', 28.6250, 77.2530, 600],
    ['ss_najafgarh', 'Najafgarh 220 kV', 28.6100, 76.9850, 400],
    ['ss_narela', 'Narela 220 kV', 28.8450, 77.0900, 400],
    ['ss_rohini', 'Rohini 220 kV', 28.7200, 77.1050, 500],
    ['ss_mehrauli', 'Mehrauli 220 kV', 28.5200, 77.1800, 500],
    ['ss_ggn52', 'Gurugram Sec-52 220 kV', 28.4300, 77.0750, 500],
    ['ss_noida62', 'Noida Sec-62 220 kV', 28.6200, 77.3650, 500],
    ['ss_gzb', 'Ghaziabad 220 kV', 28.6700, 77.4200, 500],
    ['ss_fbd', 'Faridabad 220 kV', 28.3950, 77.3000, 500],
    ['ss_grnoida', 'Greater Noida 220 kV', 28.4700, 77.5000, 400],
  ].map(([id, name, lat, lng, capacity]) => ({ id, type: 'substation', name, lat, lng, capacity, unit: 'MVA', critical: true })),

  // Water treatment plants (MGD approximate)
  ...[
    ['wtp_wazirabad', 'Wazirabad WTP', 28.7130, 77.2300, 135],
    ['wtp_chandrawal', 'Chandrawal WTP', 28.6790, 77.2220, 95],
    ['wtp_haiderpur', 'Haiderpur WTP', 28.7200, 77.1400, 225],
    ['wtp_soniavihar', 'Sonia Vihar WTP', 28.7200, 77.2550, 140],
    ['wtp_bhagirathi', 'Bhagirathi WTP', 28.7000, 77.2680, 110],
    ['wtp_okhla', 'Okhla WTP', 28.5450, 77.2900, 20],
    ['wtp_dwarka', 'Dwarka WTP', 28.5850, 77.0300, 50],
    ['wtp_bawana', 'Bawana WTP', 28.7950, 77.0400, 20],
    ['wtp_nangloi', 'Nangloi WTP', 28.6750, 77.0500, 40],
    ['wtp_ggn_basai', 'Basai WTP Gurugram', 28.4650, 76.9800, 100],
    ['wtp_noida', 'Noida Ganga-water WTP', 28.5900, 77.3900, 80],
    ['wtp_gzb', 'Ghaziabad Pratap Vihar WTP', 28.6400, 77.4300, 60],
    ['wtp_fbd', 'Faridabad Ranney Wells', 28.3900, 77.3400, 50],
  ].map(([id, name, lat, lng, capacity]) => ({ id, type: 'water_plant', name, lat, lng, capacity, unit: 'MGD', critical: true })),

  // Sewage treatment plants (MLD approximate)
  ...[
    ['stp_okhla', 'Okhla STP', 28.5400, 77.3000, 560],
    ['stp_coronation', 'Coronation Pillar STP', 28.7300, 77.1900, 320],
    ['stp_keshopur', 'Keshopur STP', 28.6400, 77.0800, 330],
    ['stp_rithala', 'Rithala STP', 28.7200, 77.1000, 360],
    ['stp_yamunavihar', 'Yamuna Vihar STP', 28.7000, 77.2700, 200],
    ['stp_kondli', 'Kondli STP', 28.6100, 77.3300, 205],
  ].map(([id, name, lat, lng, capacity]) => ({ id, type: 'sewage_plant', name, lat, lng, capacity, unit: 'MLD', critical: false })),

  // Metro interchange / major stations
  ...[
    ['metro_rajivchowk', 'Rajiv Chowk', 28.6328, 77.2197],
    ['metro_kashmeregate', 'Kashmere Gate', 28.6675, 77.2282],
    ['metro_centralsec', 'Central Secretariat', 28.6149, 77.2119],
    ['metro_hauzkhas', 'Hauz Khas', 28.5433, 77.2066],
    ['metro_mandihouse', 'Mandi House', 28.6258, 77.2340],
    ['metro_yamunabank', 'Yamuna Bank', 28.6230, 77.2677],
    ['metro_inderlok', 'Inderlok', 28.6731, 77.1700],
    ['metro_kirtinagar', 'Kirti Nagar', 28.6557, 77.1507],
    ['metro_botanical', 'Botanical Garden', 28.5641, 77.3342],
    ['metro_welcome', 'Welcome', 28.6717, 77.2775],
    ['metro_anandvihar', 'Anand Vihar', 28.6504, 77.3152],
    ['metro_dwarka21', 'Dwarka Sector 21', 28.5523, 77.0583],
    ['metro_noida52', 'Noida Sector 52', 28.5850, 77.3620],
    ['metro_mcc', 'Millennium City Centre', 28.4595, 77.0725],
    ['metro_rohiniwest', 'Rohini West', 28.7147, 77.1150],
    ['metro_lajpatnagar', 'Lajpat Nagar', 28.5708, 77.2367],
    ['metro_janakpuriw', 'Janakpuri West', 28.6296, 77.0779],
    ['metro_azadpur', 'Azadpur', 28.7074, 77.1807],
    ['metro_mayurvihar', 'Mayur Vihar Phase-1', 28.6044, 77.2896],
    ['metro_kalkaji', 'Kalkaji Mandir', 28.5500, 77.2587],
    ['metro_vaishali', 'Vaishali', 28.6500, 77.3400],
    ['metro_faridabad', 'Escorts Mujesar', 28.3700, 77.3150],
  ].map(([id, name, lat, lng]) => ({ id, type: 'metro', name, lat, lng, capacity: 50000, unit: 'riders/day', critical: false })),

  // Fire stations
  ...[
    ['fire_karolbagh', 'Karol Bagh Fire Station', 28.6510, 77.1900],
    ['fire_cp', 'Connaught Place Fire Station', 28.6315, 77.2194],
    ['fire_lajpat', 'Lajpat Nagar Fire Station', 28.5700, 77.2430],
    ['fire_rajouri', 'Rajouri Garden Fire Station', 28.6470, 77.1230],
    ['fire_dwarka', 'Dwarka Fire Station', 28.5820, 77.0500],
    ['fire_rohini', 'Rohini Fire Station', 28.7100, 77.1200],
    ['fire_shahdara', 'Shahdara Fire Station', 28.6700, 77.2900],
    ['fire_okhla', 'Okhla Fire Station', 28.5300, 77.2700],
    ['fire_narela', 'Narela Fire Station', 28.8500, 77.0900],
    ['fire_ggn29', 'Gurugram Sec-29 Fire Station', 28.4700, 77.0600],
    ['fire_noida2', 'Noida Sec-2 Fire Station', 28.5850, 77.3100],
    ['fire_gzb', 'Ghaziabad Fire Station', 28.6700, 77.4200],
    ['fire_fbd', 'Faridabad NIT Fire Station', 28.3900, 77.3000],
  ].map(([id, name, lat, lng]) => ({ id, type: 'fire_station', name, lat, lng, capacity: 6, unit: 'tenders', critical: true })),

  // Police
  ...[
    ['police_cp', 'Connaught Place PS', 28.6315, 77.2194],
    ['police_karolbagh', 'Karol Bagh PS', 28.6510, 77.1900],
    ['police_lajpat', 'Lajpat Nagar PS', 28.5700, 77.2430],
    ['police_rajouri', 'Rajouri Garden PS', 28.6470, 77.1230],
    ['police_dwarka', 'Dwarka PS', 28.5820, 77.0500],
    ['police_rohini', 'Rohini PS', 28.7380, 77.0810],
    ['police_shahdara', 'Shahdara PS', 28.6730, 77.2890],
    ['police_nangloi', 'Nangloi PS', 28.6820, 77.0670],
  ].map(([id, name, lat, lng]) => ({ id, type: 'police', name, lat, lng, capacity: 30, unit: 'personnel', critical: false })),
];

/** Named localities used to label ward-proxy zones. */
export const LOCALITIES = [
  ['Connaught Place', 28.632, 77.219], ['Karol Bagh', 28.651, 77.190], ['Chandni Chowk', 28.656, 77.230],
  ['Civil Lines', 28.681, 77.222], ['Kashmere Gate', 28.667, 77.228], ['Paharganj', 28.645, 77.212],
  ['Rajouri Garden', 28.647, 77.122], ['Janakpuri', 28.621, 77.082], ['Uttam Nagar', 28.621, 77.056],
  ['Vikaspuri', 28.638, 77.073], ['Punjabi Bagh', 28.674, 77.131], ['Paschim Vihar', 28.668, 77.100],
  ['Rohini', 28.736, 77.113], ['Pitampura', 28.699, 77.138], ['Shalimar Bagh', 28.717, 77.163],
  ['Jahangirpuri', 28.733, 77.171], ['Azadpur', 28.707, 77.181], ['Model Town', 28.716, 77.190],
  ['Mukherjee Nagar', 28.707, 77.206], ['Burari', 28.753, 77.201], ['Narela', 28.853, 77.093],
  ['Bawana', 28.799, 77.034], ['Alipur', 28.797, 77.133], ['Mundka', 28.683, 77.031],
  ['Nangloi', 28.679, 77.066], ['Najafgarh', 28.609, 76.980], ['Dwarka', 28.582, 77.050],
  ['Palam', 28.590, 77.087], ['Delhi Cantonment', 28.590, 77.140], ['Vasant Kunj', 28.520, 77.158],
  ['Mehrauli', 28.522, 77.179], ['Saket', 28.524, 77.206], ['Hauz Khas', 28.549, 77.200],
  ['RK Puram', 28.566, 77.176], ['Lajpat Nagar', 28.568, 77.243], ['Defence Colony', 28.574, 77.232],
  ['Greater Kailash', 28.548, 77.238], ['Kalkaji', 28.540, 77.258], ['Nehru Place', 28.549, 77.252],
  ['Okhla', 28.535, 77.270], ['Jamia Nagar', 28.561, 77.285], ['Sangam Vihar', 28.504, 77.243],
  ['Badarpur', 28.494, 77.303], ['Tughlakabad', 28.500, 77.265], ['Sarita Vihar', 28.531, 77.290],
  ['Lodhi Colony', 28.588, 77.222], ['Lutyens Delhi', 28.605, 77.205], ['ITO', 28.628, 77.241],
  ['Mayur Vihar', 28.605, 77.295], ['Laxmi Nagar', 28.633, 77.277], ['Preet Vihar', 28.641, 77.295],
  ['Shahdara', 28.673, 77.289], ['Seelampur', 28.668, 77.270], ['Mustafabad', 28.712, 77.278],
  ['Karawal Nagar', 28.727, 77.271], ['Dilshad Garden', 28.681, 77.321], ['Anand Vihar', 28.647, 77.316],
  ['Patparganj', 28.624, 77.287], ['Kondli', 28.612, 77.328], ['Noida Sector 18', 28.570, 77.321],
  ['Noida Sector 62', 28.624, 77.358], ['Noida Sector 50', 28.570, 77.360], ['Noida Sector 137', 28.510, 77.405],
  ['Noida Sector 150', 28.470, 77.480], ['Greater Noida', 28.474, 77.504], ['Knowledge Park', 28.466, 77.490],
  ['Indirapuram', 28.648, 77.371], ['Vaishali', 28.650, 77.340], ['Ghaziabad Centre', 28.669, 77.439],
  ['Raj Nagar Extension', 28.705, 77.425], ['Loni', 28.752, 77.288], ['Sahibabad', 28.670, 77.350],
  ['Gurugram Old City', 28.467, 77.027], ['Cyber City', 28.495, 77.089], ['Golf Course Road', 28.450, 77.100],
  ['Sohna Road', 28.410, 77.045], ['Dwarka Expressway', 28.470, 76.985], ['Manesar Road', 28.400, 76.960],
  ['Udyog Vihar', 28.500, 77.080], ['Faridabad NIT', 28.385, 77.300], ['Faridabad Sector 15', 28.395, 77.325],
  ['Ballabgarh', 28.340, 77.320], ['Surajkund', 28.470, 77.285],
].map(([name, lat, lng]) => ({ name, lat, lng }));

export const INFRA_TYPE_LABELS = {
  hospital: 'Hospital',
  substation: 'Power substation',
  water_plant: 'Water treatment plant',
  sewage_plant: 'Sewage treatment plant',
  metro: 'Metro station',
  fire_station: 'Fire station',
  police: 'Police station',
};
