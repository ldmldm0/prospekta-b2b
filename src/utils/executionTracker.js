/**
 * Utilidades para identificar la `id_ejecucion` más reciente en los resultados devueltos
 * por `/webhook/mis-datos` y contar con precisión los prospectos que van entrando en vivo.
 */

const EXEC_ID_KEYS = ['id_ejecucion', 'ejecucion_id', 'execution_id']
const DATE_KEYS = ['fecha_creacion', 'created_at', 'fecha', 'fecha_registro', 'timestamp']

export function getRowExecId(row) {
  if (!row || typeof row !== 'object') return ''
  for (const key of EXEC_ID_KEYS) {
    const val = row[key]
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim()
    }
  }
  const foundKey = Object.keys(row).find((rk) => EXEC_ID_KEYS.includes(rk.toLowerCase()))
  return foundKey && row[foundKey] != null ? String(row[foundKey]).trim() : ''
}

export function parseExecTimestamp(execId) {
  if (!execId) return 0
  const m = String(execId).match(/exec_(?:esp_)?(\d{10,16})/i) || String(execId).match(/(\d{10,16})/)
  if (!m) return 0
  const num = Number(m[1])
  if (!Number.isFinite(num)) return 0
  return num < 1e12 ? num * 1000 : num
}

function parseRowTimestamp(row) {
  if (!row || typeof row !== 'object') return 0
  for (const key of DATE_KEYS) {
    const val = row[key]
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      const ts = new Date(val).getTime()
      if (!Number.isNaN(ts)) return ts
    }
  }
  return 0
}

/**
 * Identifica la `id_ejecucion` más reciente (o la `preferredExecId` si ya tiene registros)
 * y devuelve cuántos registros pertenecen a esa ejecución.
 */
export function getLatestExecutionInfo(rows = [], { preferredExecId = null } = {}) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { latestExecId: null, latestExecCount: 0 }
  }

  const execMeta = new Map()
  rows.forEach((row, idx) => {
    const eid = getRowExecId(row)
    if (!eid) return
    const existing = execMeta.get(eid)
    const rowTs = Math.max(parseExecTimestamp(eid), parseRowTimestamp(row))
    if (existing) {
      existing.count += 1
      if (rowTs > existing.ts) existing.ts = rowTs
      if (idx > existing.lastIdx) existing.lastIdx = idx
    } else {
      execMeta.set(eid, { count: 1, ts: rowTs, firstIdx: idx, lastIdx: idx })
    }
  })

  if (execMeta.size === 0) {
    return { latestExecId: null, latestExecCount: 0 }
  }

  const cleanPreferred = preferredExecId ? String(preferredExecId).trim() : ''
  if (cleanPreferred && execMeta.has(cleanPreferred)) {
    return {
      latestExecId: cleanPreferred,
      latestExecCount: execMeta.get(cleanPreferred).count,
    }
  }

  let bestId = null
  let bestTs = -1
  let bestFirstIdx = Number.POSITIVE_INFINITY
  for (const [eid, info] of execMeta.entries()) {
    if (info.ts > bestTs || (info.ts === bestTs && info.firstIdx < bestFirstIdx)) {
      bestTs = info.ts
      bestFirstIdx = info.firstIdx
      bestId = eid
    }
  }

  return {
    latestExecId: bestId,
    latestExecCount: bestId ? execMeta.get(bestId).count : 0,
  }
}
