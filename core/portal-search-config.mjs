// Raccolta standard; gli adapter traducono questi valori nella sintassi di ciascun sito.
// I filtri business e il fronte Colli restano configurati separatamente.
const DEFAULT_FILTERS = Object.freeze({
  maxPrice: 170000,
  minAreaSqm: 20,
});

const PORTAL_IDS = Object.freeze([
  'abitarebologna', 'alfaeomega', 'ars', 'attico', 'bakeca', 'caasa', 'casadaprivato',
  'casait', 'cavallo', 'flatsearch', 'gabetti', 'giacopini', 'grandicase', 'grimaldi',
  'idealista', 'immobiliare', 'immobiliaresanlazzaro', 'intesasanpaolo', 'kapitalre',
  'limmobiliare', 'livingin', 'millecase', 'mitula', 'mondore', 'professionecasa',
  'reportimmobiliare', 'remax', 'subito', 'tecnocasa', 'tempocasa', 'toscano',
  'trovacasa', 'trovit', 'vivacasa', 'wikicasa',
]);

const PORTAL_FILTER_OVERRIDES = Object.freeze({
  immobiliare: {
    minRooms: 1,
    minBathrooms: 1,
    ownershipTypeId: 1,
    propertyTypeId: 1,
    contractTypeId: 1,
    countryId: 'IT',
    excludeAuctions: true,
  },
  intesasanpaolo: { minAreaSqm: null },
});

export function getPortalSearchFilters(portalId) {
  if (!PORTAL_IDS.includes(portalId)) {
    throw new Error(`Missing portal search filter configuration: ${portalId}`);
  }

  return Object.freeze({
    ...DEFAULT_FILTERS,
    ...PORTAL_FILTER_OVERRIDES[portalId],
  });
}
