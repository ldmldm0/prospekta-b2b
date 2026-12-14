/**
 * PROSPEKTA · Catálogos del Buscador B2B (bilingüe ES / EN)
 * ─ `value` es el valor canónico que se envía al servidor (en español).
 * ─ `es` / `en` son las etiquetas visibles según el idioma activo.
 */

const opt = (es, en) => ({ value: es, es, en })

/** Devuelve la etiqueta de una opción en el idioma activo (o el texto libre si es personalizada). */
export const optionLabel = (list, value, lang) => {
  const found = list.find((o) => o.value === value)
  return found ? found[lang] : value
}

export const ALL_COUNTRIES_VALUE = 'Todos'
export const ALL_SIZES_VALUE = 'Todos los tamaños'

export const COUNTRIES = [
  { value: ALL_COUNTRIES_VALUE, es: 'Todos los países', en: 'All countries' },
  opt('Chile', 'Chile'),
  opt('Argentina', 'Argentina'),
  opt('Perú', 'Peru'),
  opt('Colombia', 'Colombia'),
  opt('México', 'Mexico'),
  opt('Brasil', 'Brazil'),
  opt('Ecuador', 'Ecuador'),
  opt('Uruguay', 'Uruguay'),
  opt('Paraguay', 'Paraguay'),
  opt('Bolivia', 'Bolivia'),
  opt('Costa Rica', 'Costa Rica'),
  opt('Panamá', 'Panama'),
  opt('República Dominicana', 'Dominican Republic'),
  opt('Guatemala', 'Guatemala'),
  opt('Estados Unidos', 'United States'),
  opt('Canadá', 'Canada'),
  opt('España', 'Spain'),
  opt('Alemania', 'Germany'),
  opt('Francia', 'France'),
  opt('Reino Unido', 'United Kingdom'),
  opt('Italia', 'Italy'),
  opt('Portugal', 'Portugal'),
  opt('Países Bajos', 'Netherlands'),
]

export const INDUSTRIES = [
  opt('Tecnología y Servicios TI', 'Technology & IT Services'),
  opt('Desarrollo de Software', 'Software Development'),
  opt('Banca y Finanzas', 'Banking & Finance'),
  opt('Seguros', 'Insurance'),
  opt('Salud, Clínicas y Hospitales', 'Healthcare, Clinics & Hospitals'),
  opt('Farmacéutica', 'Pharmaceutical'),
  opt('Logística y Transporte', 'Logistics & Transportation'),
  opt('Manufactura / Producción', 'Manufacturing / Production'),
  opt('Alimentos y Bebidas', 'Food & Beverage'),
  opt('Retail y Comercio', 'Retail & Commerce'),
  opt('Educación', 'Education'),
  opt('Construcción', 'Construction'),
  opt('Inmobiliario', 'Real Estate'),
  opt('Energía y Minería', 'Energy & Mining'),
  opt('Agroindustria', 'Agribusiness'),
  opt('Telecomunicaciones', 'Telecommunications'),
  opt('Consultoría y Servicios Profesionales', 'Consulting & Professional Services'),
]

/** Ordenados estrictamente de mayor a menor. */
export const SIZES = [
  { value: ALL_SIZES_VALUE, es: 'Todos los tamaños', en: 'All sizes' },
  opt('Más de 1.000 emp.', '1,000+ emp.'),
  opt('501 a 1.000 emp.', '501 – 1,000 emp.'),
  opt('201 a 500 emp.', '201 – 500 emp.'),
  opt('51 a 200 emp.', '51 – 200 emp.'),
  opt('11 a 50 emp.', '11 – 50 emp.'),
  opt('1 a 10 emp.', '1 – 10 emp.'),
]

/** Cantidad de áreas principales visibles por defecto antes del desplegable. */
export const PRIMARY_AREAS_COUNT = 14

/** 34 áreas funcionales (14 principales + 20 adicionales desplegables). */
export const AREAS = [
  // 14 principales (visibles por defecto)
  opt('Dirección general', 'General Management'),
  opt('Comercial / Ventas', 'Sales'),
  opt('Marketing', 'Marketing'),
  opt('Compras', 'Procurement'),
  opt('Logística', 'Logistics'),
  opt('Finanzas', 'Finance'),
  opt('RRHH / Talento', 'HR / Talent'),
  opt('Tecnología / TI', 'Technology / IT'),
  opt('Producción', 'Production'),
  opt('Calidad', 'Quality'),
  opt('Comunicaciones', 'Communications'),
  opt('Jurídica', 'Legal'),
  opt('Servicio al cliente', 'Customer Service'),
  opt('Ingeniería y Diseño', 'Engineering & Design'),
  // 20 áreas adicionales (desplegables)
  opt('Operaciones', 'Operations'),
  opt('Cadena de Suministro / Supply Chain', 'Supply Chain'),
  opt('Mantenimiento / Planta', 'Maintenance / Plant'),
  opt('Seguridad y Salud en el Trabajo (SST / HSE)', 'Occupational Health & Safety (OHS / HSE)'),
  opt('Comercio Exterior / Importaciones y Exportaciones', 'Foreign Trade / Import & Export'),
  opt('Desarrollo de Negocios / Alianzas', 'Business Development / Partnerships'),
  opt('Estrategia / Expansión Corporativa', 'Strategy / Corporate Expansion'),
  opt('Producto / Innovación / I+D', 'Product / Innovation / R&D'),
  opt('Datos / Analítica / BI', 'Data / Analytics / BI'),
  opt('Ciberseguridad / Infraestructura', 'Cybersecurity / Infrastructure'),
  opt('Contabilidad / Auditoría / Impuestos', 'Accounting / Audit / Tax'),
  opt('Tesorería / Crédito y Cartera', 'Treasury / Credit & Collections'),
  opt('Administración / Servicios Generales / Facilities', 'Administration / General Services / Facilities'),
  opt('Proyectos / PMO', 'Projects / PMO'),
  opt('Sostenibilidad / ESG / Medio Ambiente', 'Sustainability / ESG / Environment'),
  opt('Cumplimiento / Asuntos Regulatorios (Compliance)', 'Compliance / Regulatory Affairs'),
  opt('Relaciones Públicas / Asuntos Corporativos', 'Public Relations / Corporate Affairs'),
  opt('E-commerce / Trade Marketing', 'E-commerce / Trade Marketing'),
  opt('Postventa / Customer Success', 'After-Sales / Customer Success'),
  opt('Dirección Médica / Área Clínica', 'Medical Management / Clinical Area'),
]

const AREA_BY_VALUE = new Map(AREAS.map((a) => [a.value, a]))
const pickAreas = (values) => values.map((v) => AREA_BY_VALUE.get(v)).filter(Boolean)

/**
 * Agrupación visual en 6 categorías claras para las 34 áreas funcionales:
 * ─ `primary`: las 14 áreas principales visibles por defecto.
 * ─ `extra`: las 20 áreas adicionales mostradas al expandir "Ver más áreas".
 */
export const AREA_GROUPS = [
  {
    id: 'direccion-estrategia',
    es: 'Dirección y Estrategia',
    en: 'Management & Strategy',
    primary: pickAreas(['Dirección general']),
    extra: pickAreas([
      'Estrategia / Expansión Corporativa',
      'Proyectos / PMO',
      'Sostenibilidad / ESG / Medio Ambiente',
      'Dirección Médica / Área Clínica',
    ]),
  },
  {
    id: 'comercial-marketing',
    es: 'Comercial y Marketing',
    en: 'Sales & Marketing',
    primary: pickAreas(['Comercial / Ventas', 'Marketing', 'Comunicaciones', 'Servicio al cliente']),
    extra: pickAreas([
      'Desarrollo de Negocios / Alianzas',
      'E-commerce / Trade Marketing',
      'Postventa / Customer Success',
      'Relaciones Públicas / Asuntos Corporativos',
    ]),
  },
  {
    id: 'operaciones-cadena',
    es: 'Operaciones y Cadena de Suministro',
    en: 'Operations & Supply Chain',
    primary: pickAreas(['Compras', 'Logística', 'Producción', 'Calidad', 'Ingeniería y Diseño']),
    extra: pickAreas([
      'Operaciones',
      'Cadena de Suministro / Supply Chain',
      'Mantenimiento / Planta',
      'Comercio Exterior / Importaciones y Exportaciones',
      'Seguridad y Salud en el Trabajo (SST / HSE)',
    ]),
  },
  {
    id: 'tecnologia-datos',
    es: 'Tecnología y Datos',
    en: 'Technology & Data',
    primary: pickAreas(['Tecnología / TI']),
    extra: pickAreas([
      'Producto / Innovación / I+D',
      'Datos / Analítica / BI',
      'Ciberseguridad / Infraestructura',
    ]),
  },
  {
    id: 'finanzas-legal',
    es: 'Finanzas y Legal',
    en: 'Finance & Legal',
    primary: pickAreas(['Finanzas', 'Jurídica']),
    extra: pickAreas([
      'Contabilidad / Auditoría / Impuestos',
      'Tesorería / Crédito y Cartera',
      'Cumplimiento / Asuntos Regulatorios (Compliance)',
    ]),
  },
  {
    id: 'personas-gestion',
    es: 'Personas y Gestión',
    en: 'People & Administration',
    primary: pickAreas(['RRHH / Talento']),
    extra: pickAreas(['Administración / Servicios Generales / Facilities']),
  },
]

/** Cantidad de niveles jerárquicos principales visibles por defecto antes del desplegable. */
export const PRIMARY_LEVELS_COUNT = 9

/**
 * Niveles jerárquicos separados de forma individual y ordenada (sin cargos combinados pegados).
 */
export const LEVELS = [
  // Alta Dirección y Propiedad
  opt('Propietario', 'Owner'),
  opt('CEO', 'CEO'),
  opt('Vicepresidente', 'Vice President'),
  opt('Socio', 'Partner'),
  opt('Fundador', 'Founder'),
  opt('Junta Directiva', 'Board Member'),
  opt('C-Level (CFO, CTO, COO, CMO, CIO)', 'C-Level (CFO, CTO, COO, CMO, CIO)'),
  // Gerencia y Dirección
  opt('Director', 'Director'),
  opt('Gerente', 'Manager'),
  opt('Subdirector', 'Associate Director'),
  opt('Subgerente', 'Deputy Manager'),
  // Jefaturas y Supervisión
  opt('Jefe', 'Head'),
  opt('Coordinador', 'Coordinator'),
  opt('Superintendente', 'Superintendent'),
  opt('Jefe de Planta', 'Plant Manager'),
  opt('Supervisor', 'Supervisor'),
  opt('Líder de Equipo', 'Team Lead'),
  opt('Encargado', 'In-Charge / Lead'),
  // Especialistas y Soporte
  opt('Analista', 'Analyst'),
  opt('Especialista', 'Specialist'),
  opt('Consultor', 'Consultant'),
  opt('Asesor', 'Advisor'),
  opt('Auditor', 'Auditor'),
  opt('Asistente', 'Assistant'),
  opt('Auxiliar', 'Support / Clerk'),
]

const LEVEL_BY_VALUE = new Map(LEVELS.map((l) => [l.value, l]))
const pickLevels = (values) => values.map((v) => LEVEL_BY_VALUE.get(v)).filter(Boolean)

/**
 * Agrupación visual en 4 categorías claras para los niveles jerárquicos individuales:
 * ─ `primary`: niveles principales visibles por defecto.
 * ─ `extra`: niveles adicionales mostrados al expandir "Ver más niveles".
 */
export const LEVEL_GROUPS = [
  {
    id: 'alta-direccion',
    es: 'Alta Dirección y Propiedad',
    en: 'Executive & Ownership',
    primary: pickLevels(['Propietario', 'CEO', 'Vicepresidente']),
    extra: pickLevels(['Socio', 'Fundador', 'Junta Directiva', 'C-Level (CFO, CTO, COO, CMO, CIO)']),
  },
  {
    id: 'gerencia-direccion',
    es: 'Gerencia y Dirección',
    en: 'Management & Direction',
    primary: pickLevels(['Director', 'Gerente']),
    extra: pickLevels(['Subdirector', 'Subgerente']),
  },
  {
    id: 'jefaturas-supervision',
    es: 'Jefaturas y Supervisión',
    en: 'Heads & Supervision',
    primary: pickLevels(['Jefe', 'Coordinador']),
    extra: pickLevels(['Superintendente', 'Jefe de Planta', 'Supervisor', 'Líder de Equipo', 'Encargado']),
  },
  {
    id: 'especialistas-soporte',
    es: 'Especialistas y Soporte',
    en: 'Specialists & Support',
    primary: pickLevels(['Analista', 'Especialista']),
    extra: pickLevels(['Consultor', 'Asesor', 'Auditor', 'Asistente', 'Auxiliar']),
  },
]

export const QUANTITIES = [
  { value: 10, range: '1 a 10', es: '1 a 10 prospectos', en: '1 – 10 prospects' },
  { value: 50, range: '11 a 50', es: '11 a 50 prospectos', en: '11 – 50 prospects' },
  { value: 100, range: '51 a 100', es: '51 a 100 prospectos', en: '51 – 100 prospects' },
  { value: 200, range: '51 a 200', es: '51 a 200 prospectos', en: '51 – 200 prospects' },
  { value: 500, range: '201 a 500', es: '201 a 500 prospectos', en: '201 – 500 prospects' },
  { value: 1000, range: '501 a 1.000', es: '501 a 1.000 prospectos', en: '501 – 1,000 prospects' },
  { value: 1500, range: 'Más de 1.000', es: 'Más de 1.000 prospectos', en: '1,000+ prospects' },
  { value: 9999, range: 'Todos los posibles', es: 'Todos los posibles (según saldo)', en: 'As many as possible (up to balance)' },
]

/** Devuelve el texto completo del rango elegido para `cantidad_resultados` (ej. "11 a 50", "51 a 200", "Más de 1.000"). */
export const quantityRangeLabel = (val) => {
  if (typeof val === 'string' && isNaN(Number(val))) return val
  const found = QUANTITIES.find((q) => Number(q.value) === Number(val))
  return found ? found.range : String(val ?? '11 a 50')
}

export const MAX_PROFILE_WORDS = 60

/** Cuenta palabras reales separadas por espacios. */
export const countWords = (text = '') => {
  const trimmed = String(text || '').trim()
  return trimmed ? trimmed.split(/\s+/).length : 0
}

/** Recorta un texto a un máximo de N palabras preservando el espaciado final si aún está dentro del límite. */
export const clampWords = (text = '', max = MAX_PROFILE_WORDS) => {
  const raw = String(text || '')
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const words = trimmed.split(/\s+/)
  if (words.length <= max) return raw
  return words.slice(0, max).join(' ')
}

export const PROFILE_EXAMPLES = [
  {
    es: { label: 'Clínicas', text: 'Clínicas y centros médicos especializados con alta demanda operativa' },
    en: { label: 'Clinics', text: 'Specialized clinics and medical centers with high operational demand' },
  },
  {
    es: { label: 'Software B2B', text: 'Empresas de tecnología que desarrollen software empresarial B2B' },
    en: { label: 'B2B Software', text: 'Technology companies that develop B2B enterprise software' },
  },
  {
    es: { label: 'Manufactura', text: 'Empresas manufactureras de calzado, textiles y dotación industrial' },
    en: { label: 'Manufacturing', text: 'Footwear, textile and industrial workwear manufacturers' },
  },
  {
    es: { label: 'Logística', text: 'Compañías de logística, transporte de carga y cadena de suministro' },
    en: { label: 'Logistics', text: 'Logistics, freight transportation and supply chain companies' },
  },
  {
    es: { label: 'Educación', text: 'Instituciones del sector educativo y universidades privadas' },
    en: { label: 'Education', text: 'Education sector institutions and private universities' },
  },
]

export const DEFAULT_MAX_PER_COMPANY = 4
export const MIN_PER_COMPANY = 1
export const MAX_PER_COMPANY = 10
export const MAX_SEARCH_SELECTIONS = 20
export const MAX_EXPLORATORIA_COMBOS = MAX_SEARCH_SELECTIONS

export const createDefaultExploratoria = () => ({
  perfil: '',
  industrias: ['Manufactura / Producción'],
  cantidad: 50,
  max_por_empresa: DEFAULT_MAX_PER_COMPANY,
  paises: ['Colombia', 'México'],
  tamanos: ['201 a 500 emp.', '501 a 1.000 emp.'],
  areas: ['Dirección general', 'Comercial / Ventas', 'Producción'],
  niveles: ['CEO', 'Director', 'Gerente'],
})

export const createDefaultEspecifica = () => ({
  max_por_empresa: DEFAULT_MAX_PER_COMPANY,
  paises: [ALL_COUNTRIES_VALUE],
  tamanos: [ALL_SIZES_VALUE],
  areas: ['Dirección general', 'Comercial / Ventas'],
  niveles: ['CEO', 'Director', 'Gerente'],
})

export const DEFAULT_EXPLORATORIA = createDefaultExploratoria()
export const DEFAULT_ESPECIFICA = createDefaultEspecifica()

/** Formatos aceptados en "Agregue empresas". */
export const COMPANY_FILE_ACCEPT = '.csv,.xlsx,.txt,.pdf'
