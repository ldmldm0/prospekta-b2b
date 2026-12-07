/**
 * PROSPEKTA · Identidad y datos de contacto oficiales.
 *
 * LOGOS OFICIALES TRANSPARENTES (sin recuadro blanco):
 * - Modo Claro: public/logo-prospekta-b2b.png
 * - Modo Oscuro: public/logo-prospekta-b2b-dark.png
 */
export const BRAND = {
  name: 'PROSPEKTA B2B',
  tagline: 'Inteligencia Comercial',
  motto: 'Encuentra · Conecta · Crece',
  signature: 'By Fiumi & Levitze',
  developer: 'Luciano DLM',
  developerUrl: 'https://contra.com/juancito_luciano_me_ris_vgm7x1qf/work',
  logoSrc: `${import.meta.env.BASE_URL}logo-prospekta-b2b.png`,
  logoSrcDark: `${import.meta.env.BASE_URL}logo-prospekta-b2b-dark.png`,
  logoPublicPath: '/logo-prospekta-b2b.png',
}

/**
 * Canales oficiales. Déjalos vacíos ('') para ocultarlos;
 * la sección Contactar mostrará "Disponibles muy pronto".
 * whatsapp: solo dígitos con indicativo, ej. '573001234567'
 */
export const CONTACT_CHANNELS = {
  email: '',
  whatsapp: '',
  whatsappLabel: '',
}
