import * as XLSX from 'xlsx'
import { formatPlainValue } from './tableColumns.js'

/**
 * Normaliza cualquier texto para exportación en una sola línea:
 * elimina saltos de línea internos (\r, \n), tabulaciones y espacios duplicados
 * para que cada contacto ocupe estrictamente UNA sola fila.
 */
export function sanitizeExportValue(value, locale = 'es-CO') {
  if (value === null || value === undefined) return ''
  const formatted =
    typeof value === 'string'
      ? formatPlainValue(value, locale)
      : formatPlainValue(value, locale)
  return String(formatted ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** Normaliza el nombre de una clave (minúsculas, sin tildes, espacios/guiones → _). */
const normalizeKey = (k) =>
  String(k || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\s/-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .replace(/^_+|_+$/g, '')

/** Construye un mapa { claveNormalizada: valor } para búsqueda rápida y tolerante a variantes. */
export function buildNormalizedRowMap(row) {
  const map = new Map()
  if (!row || typeof row !== 'object') return map
  for (const [key, val] of Object.entries(row)) {
    if (val === undefined || val === null || String(val).trim() === '') continue
    const nk = normalizeKey(key)
    if (nk && !map.has(nk)) {
      map.set(nk, val)
    }
  }
  return map
}

function pickFromMap(map, candidates, locale) {
  for (const c of candidates) {
    const val = map.get(c)
    if (val !== undefined && val !== null) {
      const clean = sanitizeExportValue(val, locale)
      if (clean !== '') return clean
    }
  }
  return ''
}

function normalizeVerificationValue(raw) {
  const clean = String(raw || '').trim()
  if (!clean) return ''
  const lower = clean.toLowerCase()
  if (lower.includes('100') || lower === 'verificado' || lower === 'verified') return 'Verificado 100%'
  if (lower.includes('corporativo') || lower.includes('valido') || lower.includes('válido') || lower.includes('catch')) {
    return 'Válido (Corporativo)'
  }
  return clean
}

function pickCompanySocials(map, locale) {
  const direct = pickFromMap(
    map,
    ['redes_sociales_empresa', 'redes_sociales', 'social_links', 'company_socials', 'redes_empresa', 'redes'],
    locale,
  )
  if (direct) return direct

  const socialKeys = [
    ['linkedin_empresa', 'company_linkedin', 'organization_linkedin', 'linkedin_compania', 'company_linkedin_url'],
    ['facebook_url', 'facebook', 'facebook_empresa'],
    ['twitter_url', 'twitter', 'x_url', 'twitter_empresa'],
    ['instagram_url', 'instagram', 'instagram_empresa'],
  ]
  const found = []
  const seen = new Set()
  for (const group of socialKeys) {
    const val = pickFromMap(map, group, locale)
    if (val && !seen.has(val.toLowerCase())) {
      seen.add(val.toLowerCase())
      found.push(val)
    }
  }
  return found.join(' | ')
}

/**
 * Orden exacto y limpio de columnas para las tablas de resultados y exportaciones Excel/CSV
 * (Búsqueda Exploratoria y Búsqueda Específica).
 *
 * Oculta de interfaz y exportación (sin borrar de Postgres):
 * Industria, Estado correo, Año fundación, Tecnologías, Dirección completa, Financiamiento total y Celular.
 * Unifica `telefono_fijo` / `celular` en una única columna `Teléfono`.
 * Excluye de Excel/CSV las columnas visuales ("Noticias / Contexto (Próximamente)" y "Acciones").
 */
export const PROSPECT_EXPORT_COLUMNS = [
  {
    key: 'empresa',
    header: 'Empresa',
    headerEn: 'Company',
    kind: 'primary',
    minWch: 22,
    maxWch: 36,
    get: (m, l) => pickFromMap(m, ['empresa', 'nombre_empresa', 'company', 'company_name', 'organization', 'organizacion', 'razon_social'], l),
  },
  {
    key: 'sitio_web',
    header: 'Sitio web',
    headerEn: 'Website',
    kind: 'url',
    minWch: 22,
    maxWch: 34,
    get: (m, l) => pickFromMap(m, ['sitio_web', 'dominio_web', 'web', 'website', 'website_url', 'dominio', 'domain', 'url_empresa', 'url'], l),
  },
  {
    key: 'descripcion_empresa',
    header: 'Descripción empresa',
    headerEn: 'Company description',
    kind: 'longtext',
    minWch: 28,
    maxWch: 52,
    get: (m, l) =>
      pickFromMap(
        m,
        ['descripcion_empresa', 'descripcion', 'resumen_empresa', 'resumen_ia', 'resumen', 'description', 'short_description', 'seo_description', 'summary', 'company_description', 'acerca_de'],
        l,
      ),
  },
  {
    key: 'cargo',
    header: 'Cargo',
    headerEn: 'Role',
    kind: 'text',
    minWch: 22,
    maxWch: 36,
    get: (m, l) => pickFromMap(m, ['cargo', 'title', 'puesto', 'job_title', 'rol_contacto', 'position', 'headline'], l),
  },
  {
    key: 'email',
    header: 'Email',
    headerEn: 'Email',
    kind: 'email',
    minWch: 26,
    maxWch: 38,
    get: (m, l) => pickFromMap(m, ['email', 'correo', 'correo_electronico', 'email_corporativo', 'work_email'], l),
  },
  {
    key: 'verificacion',
    header: 'Verificación',
    headerEn: 'Verification',
    kind: 'verifier',
    minWch: 18,
    maxWch: 24,
    get: (m, l) =>
      normalizeVerificationValue(
        pickFromMap(m, ['verificador', 'verificacion', 'verification', 'verificacion_email', 'estado_verificacion'], l),
      ),
  },
  {
    key: 'linkedin',
    header: 'LinkedIn',
    headerEn: 'LinkedIn',
    kind: 'url',
    minWch: 26,
    maxWch: 42,
    get: (m, l) =>
      pickFromMap(m, ['linkedin_personal', 'linkedin_contacto', 'linkedin', 'linkedin_url', 'perfil_linkedin', 'person_linkedin', 'linkedin_persona'], l),
  },
  {
    key: 'tamano',
    header: 'Tamaño',
    headerEn: 'Size',
    kind: 'text',
    minWch: 14,
    maxWch: 22,
    get: (m, l) =>
      pickFromMap(
        m,
        ['tamano', 'tamano_empresa', 'empleados', 'num_empleados', 'numero_empleados', 'company_size', 'size', 'estimated_num_employees', 'headcount'],
        l,
      ),
  },
  {
    key: 'ubicacion',
    header: 'Ubicación',
    headerEn: 'Location',
    kind: 'text',
    minWch: 20,
    maxWch: 34,
    get: (m, l) => {
      const direct = pickFromMap(m, ['ubicacion', 'location', 'ciudad_pais'], l)
      if (direct) return direct
      const city = pickFromMap(m, ['ciudad', 'city'], l)
      const state = pickFromMap(m, ['estado_provincia', 'provincia', 'departamento', 'state'], l)
      const country = pickFromMap(m, ['pais', 'country'], l)
      return [city, state, country].filter(Boolean).join(', ')
    },
  },
  {
    key: 'nombre_contacto',
    header: 'Nombre contacto',
    headerEn: 'Contact name',
    kind: 'text',
    minWch: 22,
    maxWch: 32,
    get: (m, l) => pickFromMap(m, ['nombre_contacto', 'nombre_completo', 'nombre', 'name', 'contacto', 'full_name', 'persona'], l),
  },
  {
    key: 'telefono',
    header: 'Teléfono',
    headerEn: 'Phone',
    kind: 'phone',
    minWch: 18,
    maxWch: 26,
    get: (m, l) =>
      pickFromMap(
        m,
        [
          'telefono_fijo',
          'telefono_directo',
          'tel_directo',
          'direct_phone',
          'telefono',
          'phone',
          'telefono_contacto',
          'phone_number',
          'telefono_principal',
          'telefono_empresa',
          'celular',
          'movil',
          'mobile',
          'whatsapp',
          'telefono_empresa_celular',
          'company_phone',
          'corporate_phone',
          'telefono_corporativo',
          'telefono_secundario',
          'otro_telefono',
          'sanitized_phone',
        ],
        l,
      ),
  },
  {
    key: 'ingresos_anuales',
    header: 'Ingresos anuales',
    headerEn: 'Annual revenue',
    kind: 'text',
    minWch: 18,
    maxWch: 26,
    get: (m, l) => pickFromMap(m, ['ingresos_anuales', 'ingresos', 'annual_revenue', 'annual_revenue_printed', 'revenue', 'facturacion', 'facturacion_anual'], l),
  },
  {
    key: 'redes_sociales_empresa',
    header: 'Redes sociales empresa',
    headerEn: 'Company social media',
    kind: 'social_urls',
    minWch: 26,
    maxWch: 46,
    get: (m, l) => pickCompanySocials(m, l),
  },
  {
    key: 'palabras_clave',
    header: 'Palabras clave',
    headerEn: 'Keywords',
    kind: 'longtext',
    minWch: 24,
    maxWch: 46,
    get: (m, l) => pickFromMap(m, ['palabras_clave', 'palabras_claves', 'keywords', 'tags', 'etiquetas', 'servicios', 'especialidades'], l),
  },
  {
    key: 'fecha',
    header: 'Fecha',
    headerEn: 'Date',
    kind: 'text',
    minWch: 14,
    maxWch: 22,
    get: (m, l) => pickFromMap(m, ['fecha', 'fecha_creacion', 'created_at', 'fecha_registro', 'fecha_busqueda', 'timestamp'], l),
  },
]

/**
 * Construye encabezados y filas limpias (1 contacto = 1 fila) en el orden exacto requerido
 * para Búsqueda Exploratoria y Búsqueda Específica.
 */
export function buildProspectExportData(rows = [], locale = 'es-CO') {
  const headers = PROSPECT_EXPORT_COLUMNS.map((c) => c.header)
  const colWidths = PROSPECT_EXPORT_COLUMNS.map((c) => ({ minWch: c.minWch, maxWch: c.maxWch }))
  const data = rows.map((row) => {
    const map = buildNormalizedRowMap(row)
    return PROSPECT_EXPORT_COLUMNS.map((col) => col.get(map, locale))
  })
  return { headers, data, colWidths }
}

const escapeCsv = (v) => `"${sanitizeExportValue(v).replace(/"/g, '""')}"`

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * Exportación CSV limpia:
 * - Incluye BOM UTF-8 (\uFEFF) para respetar tildes y ñ en Excel / Google Sheets.
 * - Elimina saltos de línea internos para que cada contacto ocupe estrictamente 1 fila.
 * - Encierra todos los valores entre comillas dobles escapadas.
 */
export function downloadCSV(filename, headers, rows) {
  const safeName = filename.endsWith('.csv') ? filename : `${filename}.csv`
  const headerLine = headers.map(escapeCsv).join(',')
  const bodyLines = rows.map((r) => headers.map((_, idx) => escapeCsv(r[idx] ?? '')).join(','))
  const csv = [headerLine, ...bodyLines].join('\r\n')
  triggerDownload(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' }), safeName)
}

/**
 * Exportación a libro Excel real (.xlsx) con SheetJS:
 * - Cada contacto ocupa estrictamente 1 fila limpia (sin saltos de línea internos).
 * - Anchos de columna ajustados automáticamente y filtro automático en encabezados.
 */
export function downloadExcel(filename, headers, rows, sheetName = 'PROSPEKTA', colHints = null) {
  const safeName = filename.replace(/\.xls$/i, '.xlsx').endsWith('.xlsx')
    ? filename.replace(/\.xls$/i, '.xlsx')
    : `${filename}.xlsx`

  const cleanHeaders = headers.map((h) => sanitizeExportValue(h))
  const cleanRows = rows.map((r) => cleanHeaders.map((_, idx) => sanitizeExportValue(r[idx] ?? '')))

  const aoa = [cleanHeaders, ...cleanRows]
  const ws = XLSX.utils.aoa_to_sheet(aoa)

  // Ajuste automático de anchos de columna para lectura limpia y alineada
  ws['!cols'] = cleanHeaders.map((header, idx) => {
    const hint = Array.isArray(colHints) ? colHints[idx] : null
    const minW = hint?.minWch ?? 14
    const maxW = hint?.maxWch ?? 46
    let longest = header.length
    for (let r = 0; r < cleanRows.length; r += 1) {
      const len = cleanRows[r][idx]?.length ?? 0
      if (len > longest) longest = len
      if (longest >= maxW) break
    }
    return { wch: Math.max(minW, Math.min(maxW, longest + 3)) }
  })

  // Altura uniforme en encabezados y filas (1 fila por contacto)
  ws['!rows'] = [{ hpt: 24 }, ...cleanRows.map(() => ({ hpt: 20 }))]

  // Autofiltro en la fila de encabezados
  if (cleanHeaders.length > 0) {
    const lastCol = XLSX.utils.encode_col(cleanHeaders.length - 1)
    const lastRow = Math.max(1, aoa.length)
    ws['!autofilter'] = { ref: `A1:${lastCol}${lastRow}` }
  }

  const wb = XLSX.utils.book_new()
  const safeSheet = String(sheetName || 'PROSPEKTA').slice(0, 31)
  XLSX.utils.book_append_sheet(wb, ws, safeSheet)

  const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' })
  triggerDownload(
    new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    safeName,
  )
}

/** Plantilla de ejemplo para "Agregue empresas". */
export function downloadCompanyTemplate(lang = 'es') {
  const headers = lang === 'en' ? ['company', 'website', 'country'] : ['empresa', 'sitio_web', 'pais']
  downloadCSV(lang === 'en' ? 'prospekta_company_template.csv' : 'prospekta_plantilla_empresas.csv', headers, [
    ['Uniroca S.A.', 'uniroca.com', 'Colombia'],
    ['Clínica Las Américas Auna', 'lasamericas.com.co', 'Colombia'],
    ['Softtek México', 'https://www.softtek.com', 'México'],
    ['Grupo Logístico TCC', 'tcc.com.co', 'Colombia'],
  ])
}
