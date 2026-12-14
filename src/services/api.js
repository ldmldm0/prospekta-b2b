import { WEBHOOKS, WEBHOOK_TIMEOUT_MS } from '../config/webhooks'
import { normalizeCompanyRow } from '../features/search/utils/companyParser'

/* ── URLs fijas de producción en n8n ───────────────────────── */
export const LOGIN_URL = 'https://b2b-n8n.c4adol.easypanel.host/webhook/auth-login'
export const MIS_DATOS_URL = 'https://b2b-n8n.c4adol.easypanel.host/webhook/mis-datos'
export const EXPLORATORIA_URL = 'https://b2b-n8n.c4adol.easypanel.host/webhook/exploratoria'
export const ESPECIFICA_URL = 'https://b2b-n8n.c4adol.easypanel.host/webhook/especifica'
export const GESTION_EMPRESAS_URL = 'https://b2b-n8n.c4adol.easypanel.host/webhook/gestion-empresas'

/** Mensajes comerciales amigables y rotativos ante demoras o fallos en las búsquedas (sin tecnicismos). */
export const FRIENDLY_SEARCH_ERRORS = {
  es: [
    'Tuvimos un breve inconveniente al procesar tu solicitud. Espera unos segundos y vuelve a intentarlo.',
    'No pudimos validar los parámetros enviados. Revisa los datos e inténtalo nuevamente.',
  ],
  en: [
    'We had a brief hiccup while processing your request. Please wait a few seconds and try again.',
    'We could not validate the submitted parameters. Please review your inputs and try again.',
  ],
}

let lastErrorIdx = -1

/** Devuelve aleatoriamente (sin repetir el inmediatamente anterior) uno de los 3 mensajes comerciales amigables. */
export function getFriendlySearchError(lang = 'es') {
  const list = FRIENDLY_SEARCH_ERRORS[lang] || FRIENDLY_SEARCH_ERRORS.es
  let idx = Math.floor(Math.random() * list.length)
  if (list.length > 1 && idx === lastErrorIdx) {
    idx = (idx + 1) % list.length
  }
  lastErrorIdx = idx
  return list[idx]
}

const TECHNICAL_ERROR_RE =
  /(webhook|failed to fetch|networkerror|fetch|http|status\s*\d{3}|error\s*[45]\d{2}|\b[45]\d{2}\b|n8n|workflow|unexpected token|json|abort|timeout|econn|enotfound|sql|postgres|syntaxerror|typeerror|cors)/i

/** Filtra cualquier mensaje técnico para que jamás se muestre jerga de red/webhooks/HTTP al usuario. */
export function sanitizeErrorMessage(rawMessage, fallback = '') {
  const fallbackMsg = fallback || getFriendlySearchError('es')
  if (!rawMessage || typeof rawMessage !== 'string') return fallbackMsg
  const clean = rawMessage.trim()
  if (!clean || TECHNICAL_ERROR_RE.test(clean)) return fallbackMsg
  return clean
}

/** Normaliza siempre id_cliente como el correo electrónico en minúsculas del usuario. */
export const toClientEmailId = (val) =>
  String(val && typeof val === 'object' ? val.email || val.id_cliente || '' : val ?? '')
    .trim()
    .toLowerCase()

/** Error con mensaje comercial limpio para mostrar en pantalla. */
export class ApiError extends Error {
  constructor(message, { status, data, code } = {}) {
    super(sanitizeErrorMessage(message))
    this.name = 'ApiError'
    this.status = status
    this.data = data
    this.code = code
  }
}

/** n8n a veces responde [ {...} ]: devolvemos el primer elemento. */
const unwrap = (data) => (Array.isArray(data) && data.length === 1 && data[0] && typeof data[0] === 'object' ? data[0] : data)

const serverMessage = (d) => (d && typeof d === 'object' ? d.mensaje || d.message || d.error || d.msg : '') || ''

/** Notifica a la sesión activa para renovar automáticamente los 30 minutos tras cada acción exitosa. */
function touchActiveSession() {
  try {
    window.dispatchEvent(new CustomEvent('prospekta:session-touch'))
  } catch {
    // ignorar
  }
}

/** Obtiene la ruta puente same-origin `/api/n8n/<endpoint>` para respaldar peticiones cuando el navegador bloquea dominios cruzados en iframes. */
function toSameOriginBridgeUrl(directUrl) {
  const match = String(directUrl || '').match(/\/webhook\/([^/?#]+)/i)
  return match ? `/api/n8n/${match[1]}` : null
}

/**
 * Ejecuta POST JSON directo contra la URL de n8n; si el navegador bloquea la conexión cruzada
 * (ej. iframe sandboxed / adblocker / CORS en preview), reintenta automáticamente por el puente same-origin `/api/n8n/<endpoint>`.
 */
export async function postToN8n(directUrl, payload, { signal } = {}) {
  const body = JSON.stringify(payload ?? {})
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' }
  try {
    return await fetch(directUrl, {
      method: 'POST',
      headers,
      body,
      ...(signal ? { signal } : {}),
    })
  } catch (directErr) {
    if (directErr?.name === 'AbortError') throw directErr
    const bridgeUrl = toSameOriginBridgeUrl(directUrl)
    if (!bridgeUrl) throw directErr
    const bridgeRes = await fetch(bridgeUrl, {
      method: 'POST',
      headers,
      body,
      ...(signal ? { signal } : {}),
    })
    const ct = bridgeRes.headers.get('content-type') || ''
    if (ct.includes('text/html')) throw directErr
    return bridgeRes
  }
}

const SEARCH_INTERRUPTED_ERRORS = {
  es: 'Hubo un problema al ejecutar la búsqueda o se interrumpió la conexión. Por favor, inténtalo nuevamente.',
  en: 'There was a problem running the search or the connection was interrupted. Please try again.',
}

/**
 * POST JSON sin cortes artificiales de pocos segundos para búsquedas largas (Exploratoria / Específica).
 * - Envuelve la petición en try/catch y valida tanto el estado HTTP como el cuerpo JSON devuelto por el webhook.
 * - Ante error HTTP, corte de red, interrupción del proxy (502/504) o payload de error (`ok: false`, `error`,
 *   `status: "error"`, `estado_busqueda: "error"`), lanza `ApiError` para que la UI detenga la carga
 *   y notifique de inmediato al usuario.
 */
async function callSearchEndpoint(directUrl, payload, lang = 'es', { signal } = {}) {
  const interruptedMsg = SEARCH_INTERRUPTED_ERRORS[lang] || SEARCH_INTERRUPTED_ERRORS.es
  try {
    const res = await postToN8n(directUrl, payload ?? {}, { signal })
    const text = await res.text()
    let data = {}
    if (text) {
      try {
        data = unwrap(JSON.parse(text))
      } catch {
        data = {}
      }
    }

    const rawEstado = String(data?.estado_busqueda ?? data?.estado ?? data?.status ?? '')
      .trim()
      .toLowerCase()
    const hasPayloadError =
      Boolean(data && typeof data === 'object') &&
      (data.ok === false ||
        data.success === false ||
        rawEstado === 'error' ||
        rawEstado.startsWith('error:') ||
        Boolean(data.error))

    if (!res.ok || hasPayloadError) {
      const exactServerMsg =
        (data && typeof data === 'object' ? data.error || data.mensaje || data.message : '') || ''
      const cleanMsg = sanitizeErrorMessage(exactServerMsg, interruptedMsg)
      const isInterrupted = res.status === 502 || res.status === 503 || res.status === 504 || res.status === 408
      throw new ApiError(cleanMsg, {
        status: res.status,
        data,
        code: isInterrupted ? 'interrupted' : 'webhook_error',
      })
    }

    touchActiveSession()
    return data
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) {
      throw new ApiError('Búsqueda cancelada por el usuario.', {
        status: 0,
        code: 'cancelled',
      })
    }
    if (err instanceof ApiError) throw err
    throw new ApiError(interruptedMsg, {
      status: 0,
      code: 'interrupted',
    })
  }
}

/**
 * POST JSON a un endpoint de producción.
 * - Nunca expone referencias técnicas como "Webhook", "Failed to fetch" o códigos HTTP.
 * - Renueva automáticamente el temporizador de 30 minutos de sesión en cada operación exitosa.
 */
export async function callWebhook(name, body, { timeout = WEBHOOK_TIMEOUT_MS, friendlyFallback } = {}) {
  const url = WEBHOOKS[name] || name
  const controller = new AbortController()
  const timer = timeout ? setTimeout(() => controller.abort(), timeout) : null
  const fallback = friendlyFallback || getFriendlySearchError('es')

  try {
    const res = await postToN8n(url, body ?? {}, { signal: timer ? controller.signal : undefined })
    const text = await res.text()
    let data = {}
    if (text) {
      try {
        data = unwrap(JSON.parse(text))
      } catch {
        data = {}
      }
    }
    if (!res.ok) {
      throw new ApiError(sanitizeErrorMessage(serverMessage(data), fallback), { status: res.status, data })
    }
    if (data && data.ok === false) {
      throw new ApiError(sanitizeErrorMessage(serverMessage(data), fallback), { status: res.status, data })
    }
    touchActiveSession()
    return data
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new ApiError(getFriendlySearchError('es'), { code: 'timeout' })
    }
    if (err instanceof ApiError) throw err
    throw new ApiError(fallback, { code: 'network' })
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/* ── Normalización ─────────────────────────────────────────── */

const toArray = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' && Array.isArray(v.data) ? v.data : [])
const toNumber = (v) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const isHidden = (row) => {
  if (!row || typeof row !== 'object') return false
  if ([row.oculto, row.eliminado].some((v) => v === true || v === 1 || v === 'true' || v === '1')) return true
  if ([row.visible, row.visible_en_dashboard, row.visible_dashboard].some((v) => v === false || v === 0 || v === 'false' || v === '0')) return true
  return false
}

/**
 * Usuario de sesión normalizado:
 * `id_cliente` es SIEMPRE el correo electrónico en minúsculas del usuario autenticado (`user.email.toLowerCase()`).
 */
export function normalizeUser(u = {}) {
  const email = String(u.email ?? u.correo ?? '').trim().toLowerCase()
  const fallbackId = String(u.id_cliente ?? u.id ?? '').trim().toLowerCase()
  const canonicalEmailId = email || fallbackId
  return {
    id_cliente: canonicalEmailId || null,
    email: canonicalEmailId,
    nombre: u.nombre ?? '',
    empresa: u.empresa ?? '',
    rol: String(u.rol ?? 'cliente').toLowerCase(),
    saldo_creditos: toNumber(u.saldo_creditos),
    estado: u.estado ?? 'activo',
    estado_busqueda: u.estado_busqueda ?? null,
    ejecucion_activa_id: u.ejecucion_activa_id ?? null,
  }
}

const hasValidId = (r) => r && typeof r === 'object' && r.id !== null && r.id !== undefined && String(r.id).trim() !== ''

/**
 * Respuesta de mis-datos →
 * { perfil, saldo_creditos, estado_busqueda, ejecucion_activa_id, has_ejecucion_activa_field, historial_exploratorio, resultados_lista, empresas_cliente }.
 */
export function normalizeClientData(d = {}) {
  const perfil = d.usuario || d.perfil || d.cliente || {}
  const saldo = d.saldo_creditos ?? perfil.saldo_creditos
  const estadoBusqueda =
    d.estado_busqueda ??
    perfil.estado_busqueda ??
    d.prospekta_usuarios?.estado_busqueda ??
    null

  const hasEjecucionActivaField =
    Object.prototype.hasOwnProperty.call(d || {}, 'ejecucion_activa_id') ||
    Object.prototype.hasOwnProperty.call(perfil || {}, 'ejecucion_activa_id') ||
    Object.prototype.hasOwnProperty.call(d?.prospekta_usuarios || {}, 'ejecucion_activa_id')

  const rawEjecucionActivaId =
    d.ejecucion_activa_id !== undefined
      ? d.ejecucion_activa_id
      : perfil.ejecucion_activa_id !== undefined
        ? perfil.ejecucion_activa_id
        : d.prospekta_usuarios?.ejecucion_activa_id !== undefined
          ? d.prospekta_usuarios.ejecucion_activa_id
          : null

  const ejecucionActivaId =
    rawEjecucionActivaId === null || rawEjecucionActivaId === undefined || String(rawEjecucionActivaId).trim() === ''
      ? null
      : String(rawEjecucionActivaId).trim()

  const rawEmpresas = toArray(
    d.empresas ?? d.empresas_cliente ?? d.prospekta_empresas_cliente ?? d.mis_empresas ?? d.empresas_cargadas,
  )
  return {
    perfil,
    saldo_creditos: saldo === undefined || saldo === null ? null : toNumber(saldo),
    estado_busqueda: estadoBusqueda,
    ejecucion_activa_id: ejecucionActivaId,
    has_ejecucion_activa_field: hasEjecucionActivaField,
    historial_exploratorio: toArray(d.historial_exploratorio).filter((r) => !isHidden(r)),
    resultados_lista: toArray(d.resultados_lista).filter((r) => !isHidden(r)),
    empresas_cliente: rawEmpresas.filter((r) => hasValidId(r) && !isHidden(r)).map((r, i) => normalizeCompanyRow(r, i)),
  }
}

/** Normaliza la respuesta de GESTION_EMPRESAS_URL → lista de empresas desde data.empresas (ignorando elementos sin id). */
export function normalizeEmpresasResponse(d = {}) {
  const raw = Array.isArray(d)
    ? d
    : toArray(d.empresas ?? d.empresas_cliente ?? d.prospekta_empresas_cliente ?? d.data)
  return raw.filter((r) => hasValidId(r) && !isHidden(r)).map((r, i) => normalizeCompanyRow(r, i))
}

/**
 * Respuesta de admin-gestion (listar_todo) →
 * {
 *   usuarios,
 *   leads,
 *   boveda_exploratoria,
 *   boveda_especifica,
 *   total_prospekta_exploratoria,
 *   total_prospekta_especifica,
 *   acumulado_bodega_exploratoria,
 *   acumulado_bodega_especifica,
 *   total_exploratoria,
 *   total_especifica
 * }.
 */
export function normalizeAdminData(d = {}) {
  const boveda_exploratoria = toArray(
    d.boveda_exploratoria ?? d.historial_exploratorio ?? d.prospekta_historial_exploratorio ?? d.exploratoria,
  )
  const boveda_especifica = toArray(
    d.boveda_especifica ?? d.resultados_lista ?? d.prospekta_resultados_lista ?? d.especifica,
  )
  const metricas = d.metricas || d.stats || {}
  const rawUsers = toArray(d.usuarios ?? d.prospekta_usuarios)

  const isBodegaGeneralRow = (r) => {
    const cid = String(r?.id_cliente ?? r?.cliente_id ?? r?.email_cliente ?? '').trim().toLowerCase()
    return cid === 'boveda_general' || cid === 'bodega_general'
  }

  const expClientRows = boveda_exploratoria.filter((r) => {
    const cid = String(r?.id_cliente ?? r?.cliente_id ?? '').trim().toLowerCase()
    return Boolean(cid) && !isBodegaGeneralRow(r)
  })
  const expBodegaRows = boveda_exploratoria.filter(isBodegaGeneralRow)

  const espClientRows = boveda_especifica.filter((r) => {
    const cid = String(r?.id_cliente ?? r?.cliente_id ?? '').trim().toLowerCase()
    return Boolean(cid) && !isBodegaGeneralRow(r)
  })
  const espBodegaRows = boveda_especifica.filter(isBodegaGeneralRow)

  const total_prospekta_exploratoria =
    d.total_prospekta_exploratoria ??
    metricas.total_prospekta_exploratoria ??
    d.prospectos_clientes_exploratoria ??
    metricas.prospectos_clientes_exploratoria ??
    (expClientRows.length || (expBodegaRows.length ? 0 : (d.total_exploratoria ?? metricas.total_exploratoria ?? boveda_exploratoria.length)))

  const total_prospekta_especifica =
    d.total_prospekta_especifica ??
    metricas.total_prospekta_especifica ??
    d.prospectos_clientes_especifica ??
    metricas.prospectos_clientes_especifica ??
    (espClientRows.length || (espBodegaRows.length ? 0 : (d.total_especifica ?? metricas.total_especifica ?? boveda_especifica.length)))

  const acumulado_bodega_exploratoria =
    d.acumulado_bodega_exploratoria ??
    metricas.acumulado_bodega_exploratoria ??
    d.total_bodega_exploratoria ??
    metricas.total_bodega_exploratoria ??
    d.boveda_general_exploratoria ??
    metricas.boveda_general_exploratoria ??
    (expBodegaRows.length || boveda_exploratoria.length)

  const acumulado_bodega_especifica =
    d.acumulado_bodega_especifica ??
    metricas.acumulado_bodega_especifica ??
    d.total_bodega_especifica ??
    metricas.total_bodega_especifica ??
    d.boveda_general_especifica ??
    metricas.boveda_general_especifica ??
    (espBodegaRows.length || boveda_especifica.length)

  const rawLeads = toArray(d.leads ?? d.prospekta_contacto_leads ?? d.contacto_leads)
  const seenLeads = new Set()
  const deduplicatedLeads = rawLeads.filter((l) => {
    if (!l || typeof l !== 'object') return false
    const email = String(l.email ?? l.correo ?? '').trim().toLowerCase()
    const nombre = String(l.nombre ?? l.name ?? '').trim().toLowerCase()
    const empresa = String(l.empresa ?? l.company ?? '').trim().toLowerCase()
    const paquete = String(l.paquete_interes ?? l.plan ?? '').trim().toLowerCase()
    const mensaje = String(l.mensaje ?? '').trim().toLowerCase()
    // Clave por contenido + minuto de creación para colapsar filas idénticas disparadas en el mismo envío
    const rawDate = String(l.fecha_creacion ?? l.created_at ?? l.fecha ?? '').trim().slice(0, 16)
    const sig = `${email}|${nombre}|${empresa}|${paquete}|${mensaje}|${rawDate}`
    if (seenLeads.has(sig)) return false
    seenLeads.add(sig)
    return true
  })

  return {
    usuarios: rawUsers.map((u) => {
      const email = String(u.email ?? u.correo ?? u.id_cliente ?? '').trim().toLowerCase()
      return {
        ...u,
        email: email || u.email || '',
        id_cliente: email || String(u.id_cliente ?? u.id ?? '').trim().toLowerCase(),
      }
    }),
    leads: deduplicatedLeads,
    boveda_exploratoria,
    boveda_especifica,
    total_prospekta_exploratoria: Number(total_prospekta_exploratoria) || 0,
    total_prospekta_especifica: Number(total_prospekta_especifica) || 0,
    acumulado_bodega_exploratoria: Number(acumulado_bodega_exploratoria) || 0,
    acumulado_bodega_especifica: Number(acumulado_bodega_especifica) || 0,
    total_exploratoria:
      d.total_exploratoria ?? metricas.total_exploratoria ?? metricas.prospectos_exploratoria ?? boveda_exploratoria.length,
    total_especifica:
      d.total_especifica ?? metricas.total_especifica ?? metricas.prospectos_especifica ?? boveda_especifica.length,
  }
}

/* ── Endpoints ─────────────────────────────────────────────── */

export const authApi = {
  /** POST https://b2b-n8n.c4adol.easypanel.host/webhook/auth-login { email, password } */
  async login(email, password) {
    const cleanEmail = String(email ?? '').trim().toLowerCase()
    const res = await postToN8n(LOGIN_URL, {
      email: cleanEmail,
      password: String(password ?? ''),
    })

    const text = await res.text()
    let data = {}
    if (text) {
      try {
        data = unwrap(JSON.parse(text))
      } catch {
        throw new Error(`Respuesta inválida del servidor (HTTP ${res.status}): ${text.slice(0, 180)}`)
      }
    }

    if (data && data.ok === false) {
      throw new Error(data.mensaje || data.message || data.error || 'Credenciales incorrectas.')
    }
    if (!res.ok) {
      throw new Error(data?.mensaje || data?.message || data?.error || `Error HTTP ${res.status}`)
    }

    touchActiveSession()
    return data
  },
}

export const clientApi = {
  /** POST MIS_DATOS_URL { id_cliente: user.email.toLowerCase(), email: user.email.toLowerCase() } */
  misDatos: async (id_cliente) => {
    const cleanId = toClientEmailId(id_cliente)
    return normalizeClientData(await callWebhook(MIS_DATOS_URL, { id_cliente: cleanId, email: cleanId }))
  },

  /** POST GESTION_EMPRESAS_URL { accion: "listar", id_cliente: user.email.toLowerCase() } */
  listarEmpresas: async (id_cliente) => {
    const cleanId = toClientEmailId(id_cliente)
    const data = await callWebhook(GESTION_EMPRESAS_URL, {
      accion: 'listar',
      id_cliente: cleanId,
    })
    return normalizeEmpresasResponse(data)
  },

  /**
   * POST GESTION_EMPRESAS_URL { accion: "agregar", id_cliente: user.email.toLowerCase(), nombre_empresa, sitio_web, sector, pais }
   */
  agregarEmpresa: async (id_cliente, c = {}) => {
    const cleanId = toClientEmailId(id_cliente)
    return callWebhook(GESTION_EMPRESAS_URL, {
      accion: 'agregar',
      id_cliente: cleanId,
      nombre_empresa: String(c.nombre_empresa ?? c.nombre ?? '').trim(),
      sitio_web: String(c.sitio_web ?? c.dominio_web ?? '').trim(),
      sector: String(c.sector ?? c.industria ?? '').trim(),
      pais: String(c.pais ?? '').trim(),
    })
  },

  /** Agrega una o varias empresas válidas enviando accion: "agregar" a GESTION_EMPRESAS_URL. */
  guardarEmpresas: async (id_cliente, empresas = []) => {
    const cleanId = toClientEmailId(id_cliente)
    let lastRes = null
    for (const c of empresas) {
      const nombre = String(c?.nombre_empresa ?? c?.nombre ?? '').trim()
      const web = String(c?.sitio_web ?? c?.dominio_web ?? '').trim()
      if (!nombre && !web) continue
      lastRes = await clientApi.agregarEmpresa(cleanId, c)
    }
    return lastRes
  },

  /**
   * POST GESTION_EMPRESAS_URL { accion: "eliminar", id: <id numérico>, id_cliente: user.email.toLowerCase() }
   */
  eliminarEmpresas: async (id_cliente, items = []) => {
    const cleanId = toClientEmailId(id_cliente)
    let lastRes = null
    for (const c of items) {
      if (c?.id === null || c?.id === undefined || String(c.id).trim() === '') continue
      const parsedId = Number(c.id)
      const numericId = Number.isFinite(parsedId) ? parsedId : c.id
      lastRes = await callWebhook(GESTION_EMPRESAS_URL, {
        accion: 'eliminar',
        id: numericId,
        id_cliente: cleanId,
      })
    }
    return lastRes
  },
}

export const searchApi = {
  /** POST EXPLORATORIA_URL sin timeout corto artificial (acepta `signal` solo para cancelación manual). */
  exploratoria: (payload, { signal } = {}) =>
    callSearchEndpoint(
      EXPLORATORIA_URL,
      { ...payload, id_cliente: toClientEmailId(payload?.id_cliente || payload?.email) },
      payload?.idioma || 'es',
      { signal },
    ),
  /** POST ESPECIFICA_URL sin timeout corto artificial (acepta `signal` solo para cancelación manual). */
  especifica: (payload, { signal } = {}) =>
    callSearchEndpoint(
      ESPECIFICA_URL,
      { ...payload, id_cliente: toClientEmailId(payload?.id_cliente || payload?.email) },
      payload?.idioma || 'es',
      { signal },
    ),
  /** Envía POST /webhook/cancelar con { id_cliente } para marcar estado_busqueda = 'cancelado' en Postgres y espera { ok: true }. */
  cancelar: async (id_cliente) => {
    const cleanId = toClientEmailId(id_cliente)
    if (!cleanId) return { ok: false }
    const cancelUrl = WEBHOOKS.CANCELAR_BUSQUEDA_WEBHOOK
    const payload = { id_cliente: cleanId }
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 15000)
      try {
        const res = await postToN8n(cancelUrl, payload, { signal: controller.signal })
        const text = await res.text()
        let data = {}
        if (text) {
          try {
            data = unwrap(JSON.parse(text))
          } catch {
            data = {}
          }
        }
        const ok = Boolean(res.ok && data?.ok !== false)
        return { ok, data }
      } finally {
        clearTimeout(timer)
      }
    } catch {
      return { ok: false }
    }
  },
}

export const resultsApi = {
  /**
   * Soft delete de filas del dashboard con id_cliente = email.toLowerCase().
   */
  ocultar: async (id_cliente, tabla, ids) => {
    const cleanId = toClientEmailId(id_cliente)
    const cleanIds = Array.isArray(ids) ? ids : [ids]
    const payload = {
      id_cliente: cleanId,
      email: cleanId,
      tabla,
      ids: cleanIds,
      id_registro: cleanIds.length === 1 ? cleanIds[0] : cleanIds,
    }
    try {
      return await callWebhook('OCULTAR_RESULTADOS_WEBHOOK', payload)
    } catch {
      return callWebhook('OCULTAR_REGISTRO_WEBHOOK', payload)
    }
  },
}

export const CORREO_WEBHOOK_URL = 'https://b2b-n8n.c4adol.easypanel.host/webhook/correo'

const EMAIL_VALID_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
let cachedActiveAdminEmails = []

/**
 * Extrae los correos únicos en minúsculas de usuarios activos cuyo rol sea Administrador (`admin` / `Administrador`).
 */
export function extractActiveAdminEmails(source) {
  if (!source) return []
  const result = []
  const seen = new Set()
  const addEmail = (raw) => {
    const clean = String(raw ?? '').trim().toLowerCase()
    if (clean && EMAIL_VALID_RE.test(clean) && !seen.has(clean)) {
      seen.add(clean)
      result.push(clean)
    }
  }

  if (Array.isArray(source?.admins)) {
    for (const item of source.admins) {
      if (typeof item === 'string') addEmail(item)
      else if (item && typeof item === 'object') addEmail(item.email ?? item.correo ?? item.id_cliente)
    }
  }

  const usersList = Array.isArray(source)
    ? source
    : toArray(source?.usuarios ?? source?.prospekta_usuarios ?? source?.data)

  for (const u of usersList) {
    if (!u || typeof u !== 'object') continue
    const estado = String(u.estado ?? 'activo').trim().toLowerCase()
    if (estado === 'suspendido' || estado === 'inactivo' || estado === 'inactive' || estado === 'disabled') {
      continue
    }
    const rol = String(u.rol ?? u.role ?? '').trim().toLowerCase()
    if (rol === 'admin' || rol === 'administrador') {
      addEmail(u.email ?? u.correo ?? u.id_cliente)
    }
  }

  return result
}

async function queryAdminWebhookForEmails(accionPayload) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 7000)
  try {
    const res = await postToN8n(WEBHOOKS.ADMIN_WEBHOOK, accionPayload, { signal: controller.signal })
    if (!res.ok) return []
    const text = await res.text()
    if (!text) return []
    const parsed = unwrap(JSON.parse(text))
    return extractActiveAdminEmails(parsed)
  } catch {
    return []
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Consulta en la base de datos todos los usuarios activos con rol Administrador (`admin` / `Administrador`)
 * y devuelve sus correos electrónicos en un arreglo deduplicado.
 */
export async function fetchActiveAdminEmails(contactoResponse = null) {
  const fromContacto = extractActiveAdminEmails(contactoResponse)
  if (fromContacto.length > 0) {
    cachedActiveAdminEmails = fromContacto
    return fromContacto
  }

  const fromListarTodo = await queryAdminWebhookForEmails({ accion: 'listar_todo', id_admin: '' })
  if (fromListarTodo.length > 0) {
    cachedActiveAdminEmails = fromListarTodo
    return fromListarTodo
  }

  const fromListarAdmins = await queryAdminWebhookForEmails({ accion: 'listar_admins', id_admin: '' })
  if (fromListarAdmins.length > 0) {
    cachedActiveAdminEmails = fromListarAdmins
    return fromListarAdmins
  }

  return [...cachedActiveAdminEmails]
}

const resolvePublicLogoUrl = () => {
  try {
    if (typeof window !== 'undefined' && window.location?.origin && /^https?:\/\//i.test(window.location.origin)) {
      return `${window.location.origin}/logo-prospekta-b2b.png`
    }
  } catch {
    // ignorar
  }
  return 'https://prospektab2b.com/logo-prospekta-b2b.png'
}

export const emailApi = {
  /** Dispara POST JSON a https://b2b-n8n.c4adol.easypanel.host/webhook/correo sin bloquear la UI si tarda o falla. */
  send(payload) {
    const target = WEBHOOKS.CORREO_WEBHOOK || CORREO_WEBHOOK_URL
    return postToN8n(target, { logo_url: resolvePublicLogoUrl(), ...(payload ?? {}) }).catch(() => {
      // No interrumpir la confirmación visual si el servicio de correo demora o falla
    })
  },

  notifyNuevoLead({ nombre_completo, empresa, email, telefono, plan, mensaje, admins = [] }) {
    return emailApi.send({
      evento: 'nuevo_lead',
      nombre_completo: String(nombre_completo ?? '').trim(),
      empresa: String(empresa ?? '').trim(),
      email: String(email ?? '').trim().toLowerCase(),
      telefono: String(telefono ?? '').trim(),
      plan: String(plan ?? '').trim(),
      mensaje: String(mensaje ?? '').trim(),
      admins: Array.isArray(admins) ? admins : [],
    })
  },

  notifyCuentaCreada({ nombre_completo, empresa, email, saldo_creditos, rol }) {
    return emailApi.send({
      evento: 'cuenta_creada',
      nombre_completo: String(nombre_completo ?? '').trim(),
      empresa: String(empresa ?? '').trim(),
      email: String(email ?? '').trim().toLowerCase(),
      saldo_creditos: Number(saldo_creditos) || 0,
      rol: String(rol ?? 'cliente').trim().toLowerCase(),
    })
  },

  notifySaldoRecargado({ nombre_completo, empresa, email, creditos_agregados, saldo_total }) {
    return emailApi.send({
      evento: 'saldo_recargado',
      nombre_completo: String(nombre_completo ?? '').trim(),
      empresa: String(empresa ?? '').trim(),
      email: String(email ?? '').trim().toLowerCase(),
      creditos_agregados: Number(creditos_agregados) || 0,
      saldo_total: Number(saldo_total) || 0,
    })
  },
}

export const adminApi = {
  /** POST admin-gestion { accion, id_admin, ...payload } */
  run: (accion, id_admin, payload = {}) => {
    const cleanAdmin = toClientEmailId(id_admin)
    return callWebhook('ADMIN_WEBHOOK', {
      accion,
      id_admin: cleanAdmin,
      ...payload,
      ...(payload.id_cliente !== undefined ? { id_cliente: toClientEmailId(payload.id_cliente) } : {}),
    })
  },
  listarTodo: async (id_admin) => {
    const normalized = normalizeAdminData(await adminApi.run('listar_todo', id_admin))
    const activeAdmins = extractActiveAdminEmails(normalized)
    if (activeAdmins.length > 0) cachedActiveAdminEmails = activeAdmins
    return normalized
  },
  consultarBoveda: async (id_admin, token_licencia) =>
    normalizeAdminData(await adminApi.run('consultar_boveda', id_admin, { token_licencia, master_token: token_licencia })),
}

let activeLeadPromise = null
let lastLeadSignature = ''
let lastLeadTimestamp = 0

export const leadsApi = {
  /**
   * 1) POST contacto-leads { nombre, empresa, email, telefono, paquete_interes, mensaje } para guardar en BD (/admin).
   * 2) Consulta dinámicamente en BD los correos de todos los usuarios activos con rol Administrador (`admin` / `Administrador`)
   *    y envía POST https://b2b-n8n.c4adol.easypanel.host/webhook/correo con
   *    { evento: "nuevo_lead", nombre_completo, empresa, email, telefono, plan, mensaje, admins }.
   * Protegido contra envíos múltiples o simultáneos para que jamás se inserten 2 o 3 filas duplicadas.
   */
  submitContact: async ({ nombre, empresa, email, telefono, paquete_interes, mensaje }) => {
    const cleanEmail = String(email || '').trim().toLowerCase()
    const payload = {
      nombre: String(nombre || '').trim(),
      empresa: String(empresa || '').trim(),
      email: cleanEmail,
      telefono: String(telefono || '').trim(),
      paquete_interes: String(paquete_interes || '').trim(),
      mensaje: String(mensaje || '').trim(),
    }
    const sig = `${payload.email}|${payload.nombre}|${payload.empresa}|${payload.paquete_interes}|${payload.mensaje}`
    const now = Date.now()

    if (activeLeadPromise) {
      return activeLeadPromise
    }
    if (sig === lastLeadSignature && now - lastLeadTimestamp < 8000) {
      return { ok: true, deduplicated: true }
    }

    // Dispara la consulta de administradores activos y la notificación al webhook de correo en segundo plano
    const notifyCorreoWebhook = (contactoRes) => {
      fetchActiveAdminEmails(contactoRes)
        .then((admins) =>
          emailApi.notifyNuevoLead({
            nombre_completo: payload.nombre,
            empresa: payload.empresa,
            email: payload.email,
            telefono: payload.telefono,
            plan: payload.paquete_interes,
            mensaje: payload.mensaje,
            admins,
          }),
        )
        .catch(() => {
          // No bloquear ni interrumpir la experiencia si el webhook de correo tarda o falla
        })
    }

    activeLeadPromise = callWebhook('CONTACTO_WEBHOOK', payload)
      .then((res) => {
        lastLeadSignature = sig
        lastLeadTimestamp = Date.now()
        notifyCorreoWebhook(res)
        return res
      })
      .finally(() => {
        activeLeadPromise = null
      })

    return activeLeadPromise
  },
}
