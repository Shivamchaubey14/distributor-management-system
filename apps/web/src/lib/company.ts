/**
 * The dairy's letterhead for printed documents (the GRN book's header, as the
 * business supplied it, 2026-11-28). Until it comes from Settings.
 */
export const COMPANY = {
  name: 'SHWETDHARA MILK PRODUCER COMPANY LIMITED',
  address:
    'Gorakhnath Complex, First Floor Left Side, Prayagraj Road, Near Awadh University Ayodhya, Ayodhya, 224001',
  cin: 'U01100UP2016PTC082671',
  email: 'info@shwetdharamilk.com',
  phone: '7991402222',
  /** Who the dairy buys from (DEC-059); a GRN can name another supplier. */
  defaultSupplier: 'Mother Dairy',
} as const;
