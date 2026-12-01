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
function buildNormalizedRowMap(row) {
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

/**
 * Orden exacto de columnas para exportaciones de Búsqueda Exploratoria y Búsqueda Específica.
 * Excluye columnas visuales de interfaz ("Noticias / Contexto", "Acciones", IDs internos).
 */
export const PROSPECT_EXPORT_COLUMNS = [
  {
    header: 'Empresa',
    minWch: 22,
    maxWch: 36,
    get: (m, l) => pickFromMap(m, ['empresa', 'nombre_empresa', 'company', 'company_name', 'organization', 'organizacion', 'razon_social'], l),
  },
  {
    header: 'Sitio Web',
    minWch: 22,
    maxWch: 34,
    get: (m, l) => pickFromMap(m, ['sitio_web', 'dominio_web', 'web', 'website', 'website_url', 'dominio', 'domain', 'url_empresa', 'url'], l),
  },
  {
    header: 'Nombre Contacto',
    minWch: 22,
    maxWch: 32,
    get: (m, l) => pickFromMap(m, ['nombre_contacto', 'nombre_completo', 'nombre', 'name', 'contacto', 'full_name', 'persona'], l),
  },
  {
    header: 'Cargo',
    minWch: 22,
    maxWch: 36,
    get: (m, l) => pickFromMap(m, ['cargo', 'title', 'puesto', 'job_title', 'rol_contacto', 'position', 'headline'], l),
  },
  {
    header: 'Email',
    minWch: 26,
    maxWch: 38,
    get: (m, l) => pickFromMap(m, ['email', 'correo', 'correo_electronico', 'email_corporativo', 'work_email'], l),
  },
  {
    header: 'Verificación',
    minWch: 16,
    maxWch: 24,
    get: (m, l) => pickFromMap(m, ['verificador', 'verificacion', 'estado_email', 'email_status', 'verification', 'verificacion_email'], l),
  },
  {
    header: 'LinkedIn Personal',
    minWch: 26,
    maxWch: 42,
    get: (m, l) =>
      pickFromMap(m, ['linkedin_personal', 'linkedin_contacto', 'linkedin', 'linkedin_url', 'perfil_linkedin', 'person_linkedin', 'linkedin_persona'], l),
  },
  {
    header: 'LinkedIn Empresa',
    minWch: 26,
    maxWch: 42,
    get: (m, l) =>
      pickFromMap(m, ['linkedin_empresa', 'company_linkedin', 'organization_linkedin', 'linkedin_compania', 'company_linkedin_url'], l),
  },
  {
    header: 'Industria',
    minWch: 20,
    maxWch: 34,
    get: (m, l) => pickFromMap(m, ['industria', 'sector', 'industry', 'rubro', 'vertical'], l),
  },
  {
    header: 'Tamaño Empresa',
    minWch: 16,
    maxWch: 24,
    get: (m, l) =>
      pickFromMap(
        m,
        ['tamano_empresa', 'tamano', 'empleados', 'num_empleados', 'numero_empleados', 'company_size', 'size', 'estimated_num_employees', 'headcount'],
        l,
      ),
  },
  {
    header: 'Ubicación',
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
    header: 'Dirección',
    minWch: 22,
    maxWch: 40,
    get: (m, l) => pickFromMap(m, ['direccion', 'direccion_empresa', 'address', 'street_address', 'raw_address', 'sede', 'domicilio'], l),
  },
  {
    header: 'Teléfono Directo',
    minWch: 18,
    maxWch: 26,
    get: (m, l) =>
      pickFromMap(m, ['telefono_directo', 'tel_directo', 'direct_phone', 'telefono', 'phone', 'telefono_contacto', 'phone_number', 'telefono_principal'], l),
  },
  {
    header: 'Teléfono Empresa / Celular',
    minWch: 22,
    maxWch: 28,
    get: (m, l) =>
      pickFromMap(
        m,
        [
          'telefono_empresa_celular',
          'telefono_empresa',
          'celular',
          'movil',
          'whatsapp',
          'mobile',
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
    header: 'Descripción Empresa',
    minWch: 28,
    maxWch: 50,
    get: (m, l) =>
      pickFromMap(
        m,
        ['descripcion_empresa', 'descripcion', 'resumen_empresa', 'resumen_ia', 'resumen', 'description', 'short_description', 'seo_description', 'summary', 'company_description', 'acerca_de'],
        l,
      ),
  },
  {
    header: 'Palabras Clave',
    minWch: 24,
    maxWch: 46,
    get: (m, l) => pickFromMap(m, ['palabras_clave', 'palabras_claves', 'keywords', 'tags', 'etiquetas', 'servicios', 'especialidades'], l),
  },
  {
    header: 'Tecnologías',
    minWch: 22,
    maxWch: 44,
    get: (m, l) => pickFromMap(m, ['tecnologias', 'tecnologia', 'technologies', 'tech_stack', 'stack_tecnologico', 'herramientas'], l),
  },
  {
    header: 'Año Fundación',
    minWch: 14,
    maxWch: 18,
    get: (m, l) => pickFromMap(m, ['anio_fundacion', 'ano_fundacion', 'founded_year', 'fundacion', 'year_founded', 'fecha_fundacion'], l),
  },
  {
    header: 'Ingresos Anuales',
    minWch: 18,
    maxWch: 26,
    get: (m, l) => pickFromMap(m, ['ingresos_anuales', 'ingresos', 'annual_revenue', 'annual_revenue_printed', 'revenue', 'facturacion', 'facturacion_anual'], l),
  },
  {
    header: 'Financiamiento Total',
    minWch: 18,
    maxWch: 26,
    get: (m, l) =>
      pickFromMap(m, ['financiamiento_total', 'financiamiento', 'total_funding', 'total_funding_printed', 'funding', 'inversion_total', 'capital_levantado'], l),
  },
  {
    header: 'Fecha',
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
