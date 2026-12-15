import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from './AuthContext'
import { searchApi, toClientEmailId } from '../services/api'

import { parseExecTimestamp } from '../utils/executionTracker'

const ActivityContext = createContext(null)

const MAX_POLL_DURATION_MS = 120 * 60 * 1000 // 120 minutos (2 horas)
const POLL_INTERVAL_MS = 15 * 1000 // 15 segundos contra /webhook/mis-datos
const RECENT_COMPLETION_GUARD_MS = 10 * 1000 // Evita que un poll rezagado con procesando:... reactive el 50%
const PRE_START_GRACE_MS = 4500 // Margen breve inicial mientras n8n escribe procesando:... en Postgres
const ACTIVE_SEARCH_STORAGE_PREFIX = 'prospekta.active_search.'

const activeSearchKey = (userId) => {
  const clean = toClientEmailId(userId)
  return clean ? `${ACTIVE_SEARCH_STORAGE_PREFIX}${clean}` : null
}

function readPersistedSearch(userId) {
  const key = activeSearchKey(userId)
  if (!key) return null
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || parsed.status !== 'running') return null
    const age = Date.now() - Number(parsed.startedAt || 0)
    if (!Number.isFinite(age) || age < 0 || age >= MAX_POLL_DURATION_MS) {
      localStorage.removeItem(key)
      return null
    }
    return parsed
  } catch {
    return null
  }
}

function writePersistedSearch(userId, record) {
  const key = activeSearchKey(userId)
  if (!key) return
  try {
    if (!record) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, JSON.stringify(record))
    }
  } catch {
    // Entornos sin localStorage
  }
}

function inferTypeFromEstado(estadoStr = '', fallbackType = 'exploratoria') {
  const lower = String(estadoStr || '').trim().toLowerCase()
  if (lower.includes('especific') || lower.includes(':esp') || lower.includes('_esp')) return 'especifica'
  if (lower.includes('explorat') || lower.includes(':exp') || lower.includes('_exp')) return 'exploratoria'
  return fallbackType === 'especifica' ? 'especifica' : 'exploratoria'
}

function resolveExecNewCount(activityItem, execInfo, ejecucionActivaId = null) {
  const execId = execInfo?.latestExecId ? String(execInfo.latestExecId).trim() : ''
  const execCount = Number(execInfo?.latestExecCount || 0)
  if (!execId || !Number.isFinite(execCount) || execCount <= 0) return 0

  const activeId = ejecucionActivaId ? String(ejecucionActivaId).trim() : ''
  if (activeId && execId === activeId) {
    return execCount
  }

  const baselineExecId = activityItem?.baselineLatestExecId
    ? String(activityItem.baselineLatestExecId).trim()
    : null

  if (baselineExecId) {
    return execId !== baselineExecId ? execCount : 0
  }

  // Si la búsqueda se inició con la tabla vacía o sin id_ejecucion previo, cualquier id_ejecucion nuevo cuenta
  if (!String(activityItem?.id || '').endsWith('-sync')) {
    return execCount
  }

  // Para actividades rehidratadas tras F5 sin baseline previa, solo contar si el timestamp de la ejecución es reciente
  const execTs = parseExecTimestamp(execId)
  const refStart = Number(activityItem?.startedAt || 0)
  if (execTs > 0 && refStart > 0 && execTs >= refStart - 10 * 60 * 1000) {
    return execCount
  }
  return 0
}

/**
 * Construye el mensaje claro de finalización para Exploratoria y Específica,
 * distinguiendo si se encontraron contactos válidos (> 0) o si terminó sin coincidencias (0).
 */
export function buildCompletionMessage({ entregados = null, pedidos = null } = {}) {
  const hasEntregados = entregados !== null && entregados !== undefined && Number.isFinite(Number(entregados))
  const hasPedidos = pedidos !== null && pedidos !== undefined && Number.isFinite(Number(pedidos)) && Number(pedidos) > 0
  if (!hasEntregados) {
    return 'Búsqueda finalizada'
  }
  const found = Math.max(0, Number(entregados))
  if (found === 0) {
    return 'Búsqueda finalizada · No se encontraron coincidencias válidas con los filtros seleccionados (no se descontaron créditos).'
  }
  const verb = found === 1 ? 'Se encontró' : 'Se encontraron'
  const label = found === 1 ? 'prospecto verificado' : 'prospectos verificados'
  if (hasPedidos && found < Number(pedidos)) {
    return `Búsqueda finalizada · ${verb} ${found} ${label} (de ${Number(pedidos)} solicitados · solo se descontaron ${found} ${found === 1 ? 'crédito' : 'créditos'})`
  }
  return `Búsqueda finalizada · ${verb} ${found} ${label}`
}

/**
 * Parsea `estado_busqueda` con formato `completado:entregados:pedidos` (o `completado` / `completed`)
 * y construye el mensaje transparente exacto solicitado.
 */
export function parseCompletionStatus(estadoStr = '') {
  const clean = String(estadoStr || '').trim().toLowerCase()
  if (!clean.startsWith('completado') && !clean.startsWith('completed')) return null

  const match = clean.match(/^(?:completado|completed):(\d+):(\d+)/)
  if (match) {
    const entregados = Number(match[1])
    const pedidos = Number(match[2])
    return {
      isCompleted: true,
      entregados,
      pedidos,
      message: buildCompletionMessage({ entregados, pedidos }),
    }
  }

  const singleMatch = clean.match(/^(?:completado|completed):(\d+)/)
  if (singleMatch) {
    const entregados = Number(singleMatch[1])
    return {
      isCompleted: true,
      entregados,
      pedidos: entregados,
      message: buildCompletionMessage({ entregados, pedidos: entregados }),
    }
  }

  return {
    isCompleted: true,
    entregados: null,
    pedidos: null,
    message: 'Búsqueda finalizada',
  }
}

export const SEARCH_ERROR_ALERT_MSG =
  'Hubo un problema al ejecutar la búsqueda. Por favor, inténtalo nuevamente.'

export const SEARCH_CANCELLED_MSG =
  'Búsqueda cancelada por el usuario. Puedes ajustar tus filtros e intentarlo nuevamente.'

/**
 * Contexto global para rastrear ejecuciones en vivo (Búsqueda Exploratoria / Específica),
 * persistir búsquedas activas al recargar (F5) por usuario, permitir cancelación inmediata
 * y consultar `/webhook/mis-datos` cada 15s mientras haya actividad en curso.
 */
export function ActivityProvider({ children }) {
  const { usuario, updateUser } = useAuth()
  const userId = toClientEmailId(usuario?.id_cliente || usuario?.email)
  const initialUserEstado = String(usuario?.estado_busqueda || '').trim().toLowerCase()
  const isInitiallyTerminal =
    initialUserEstado === 'cancelado' ||
    initialUserEstado === 'cancelada' ||
    initialUserEstado === 'cancelled' ||
    initialUserEstado.startsWith('completado') ||
    initialUserEstado.startsWith('completed') ||
    initialUserEstado === 'error' ||
    initialUserEstado.startsWith('error:')

  const initialPersisted = useMemo(() => {
    if (!userId) return null
    if (isInitiallyTerminal) {
      writePersistedSearch(userId, null)
      return null
    }
    return readPersistedSearch(userId)
  }, [userId, isInitiallyTerminal])

  const [activities, setActivities] = useState(() => (initialPersisted ? [initialPersisted] : []))
  const activitiesRef = useRef(activities)
  const refreshHandlerRef = useRef(null)
  const statusPollHandlerRef = useRef(null)
  const abortHandlerRef = useRef(null)
  const externalFinishHandlerRef = useRef(null)
  const suppressedProcessingRef = useRef(null)
  const recentCompleteAtRef = useRef(0)
  const lastEstadoBeforeStartRef = useRef(null)
  const lastUserIdRef = useRef(userId)

  useEffect(() => {
    activitiesRef.current = activities
  }, [activities])
  const [manualRefreshing, setManualRefreshing] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [notificationDismissed, setNotificationDismissed] = useState(false)
  const [resultsFilterCommand, setResultsFilterCommand] = useState(null)
  const prevRunningRef = useRef(Boolean(initialPersisted))

  const [processingState, setProcessingState] = useState(() =>
    initialPersisted
      ? {
          estadoBusqueda: initialPersisted.estadoBusqueda || null,
          isProcessing: true,
          hasIncompleteRecords: false,
          processingMeta: initialPersisted.metaSolicitada ?? null,
          completionInfo: null,
          errorMessage: null,
          cancelledMessage: null,
        }
      : {
          estadoBusqueda: null,
          isProcessing: false,
          hasIncompleteRecords: false,
          processingMeta: null,
          completionInfo: null,
          errorMessage: null,
          cancelledMessage: null,
        },
  )

  // Al cambiar de usuario en la misma sesión, rehidrata cualquier búsqueda activa de ese usuario
  useEffect(() => {
    if (lastUserIdRef.current === userId) return
    lastUserIdRef.current = userId
    suppressedProcessingRef.current = null

    if (!userId) {
      setActivities([])
      setProcessingState({
        estadoBusqueda: null,
        isProcessing: false,
        hasIncompleteRecords: false,
        processingMeta: null,
        completionInfo: null,
        errorMessage: null,
        cancelledMessage: null,
      })
      return
    }

    const persisted = readPersistedSearch(userId)
    if (persisted) {
      setActivities([persisted])
      setProcessingState({
        estadoBusqueda: persisted.estadoBusqueda || null,
        isProcessing: true,
        hasIncompleteRecords: false,
        processingMeta: persisted.metaSolicitada ?? null,
        completionInfo: null,
        errorMessage: null,
        cancelledMessage: null,
      })
    } else {
      setActivities([])
      setProcessingState({
        estadoBusqueda: null,
        isProcessing: false,
        hasIncompleteRecords: false,
        processingMeta: null,
        completionInfo: null,
        errorMessage: null,
        cancelledMessage: null,
      })
    }
  }, [userId])

  const registerRefreshHandler = useCallback((fn) => {
    refreshHandlerRef.current = typeof fn === 'function' ? fn : null
    return () => {
      if (refreshHandlerRef.current === fn) {
        refreshHandlerRef.current = null
      }
    }
  }, [])

  const registerStatusPollHandler = useCallback((fn) => {
    statusPollHandlerRef.current = typeof fn === 'function' ? fn : null
    return () => {
      if (statusPollHandlerRef.current === fn) {
        statusPollHandlerRef.current = null
      }
    }
  }, [])

  const registerAbortHandler = useCallback((fn) => {
    abortHandlerRef.current = typeof fn === 'function' ? fn : null
    return () => {
      if (abortHandlerRef.current === fn) {
        abortHandlerRef.current = null
      }
    }
  }, [])

  const registerExternalFinishHandler = useCallback((fn) => {
    externalFinishHandlerRef.current = typeof fn === 'function' ? fn : null
    return () => {
      if (externalFinishHandlerRef.current === fn) {
        externalFinishHandlerRef.current = null
      }
    }
  }, [])

  const triggerRefresh = useCallback(async () => {
    if (!refreshHandlerRef.current) return null
    setManualRefreshing(true)
    try {
      return await refreshHandlerRef.current()
    } finally {
      setManualRefreshing(false)
    }
  }, [])

  const clearError = useCallback(() => {
    setProcessingState((prev) =>
      prev.errorMessage || prev.cancelledMessage
        ? { ...prev, errorMessage: null, cancelledMessage: null }
        : prev,
    )
  }, [])

  const dismissNotification = useCallback(() => {
    setNotificationDismissed(true)
  }, [])

  const openLiveResults = useCallback(({ tab = null, dateFilter = null } = {}) => {
    setResultsFilterCommand({
      tab: tab === 'especifica' || tab === 'exploratoria' ? tab : null,
      dateFilter: dateFilter || null,
      seq: Date.now(),
    })
  }, [])

  const startActivity = useCallback(
    (
      type,
      {
        baselineCount = 0,
        baselineCredits = null,
        baselineIds = [],
        baselineLatestExecId = null,
        requestedMeta = null,
      } = {},
    ) => {
      const id = `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      const startedAt = Date.now()
      const numCredits =
        baselineCredits !== null && baselineCredits !== undefined && Number.isFinite(Number(baselineCredits))
          ? Number(baselineCredits)
          : null
      const numMeta =
        requestedMeta !== null && requestedMeta !== undefined && Number(requestedMeta) > 0
          ? Number(requestedMeta)
          : null

      // Al iniciar una búsqueda nueva, limpiamos cualquier error/cancelación previa o estado suprimido
      suppressedProcessingRef.current = null
      recentCompleteAtRef.current = 0
      lastEstadoBeforeStartRef.current = String(usuario?.estado_busqueda || '').trim().toLowerCase() || null
      setNotificationDismissed(false)

      const newActivity = {
        id,
        type: type === 'especifica' ? 'especifica' : 'exploratoria',
        status: 'running', // 'running' | 'completed' | 'error' | 'cancelled'
        startedAt,
        finishedAt: null,
        seenBackendActive: false,
        baselineCount,
        baselineIds: Array.isArray(baselineIds) ? baselineIds : [],
        baselineLatestExecId: baselineLatestExecId ? String(baselineLatestExecId).trim() : null,
        baselineCredits: numCredits,
        registrosNuevos: 0,
        metaSolicitada: numMeta,
        completionMessage: null,
        errorMessage: null,
        cancelledMessage: null,
      }

      writePersistedSearch(userId, newActivity)

      setActivities((prev) => [newActivity, ...prev.slice(0, 7)])

      setProcessingState((prev) => ({
        ...prev,
        isProcessing: true,
        processingMeta: type === 'exploratoria' ? (numMeta ?? prev.processingMeta ?? null) : null,
        completionInfo: null,
        errorMessage: null,
        cancelledMessage: null,
      }))
      return id
    },
    [userId, usuario?.estado_busqueda],
  )

  const completeActivity = useCallback(
    (id, { message = null, entregados = null, pedidos = null } = {}) => {
      const finalMessage = message || buildCompletionMessage({ entregados, pedidos })
      recentCompleteAtRef.current = Date.now()
      suppressedProcessingRef.current = '__completed_just_now__'
      setNotificationDismissed(false)
      writePersistedSearch(userId, null)
      updateUser?.({
        estado_busqueda:
          entregados !== null && entregados !== undefined && pedidos !== null && pedidos !== undefined
            ? `completado:${Number(entregados)}:${Number(pedidos)}`
            : 'completado',
        ejecucion_activa_id: null,
      })

      setProcessingState((prev) => ({
        ...prev,
        estadoBusqueda:
          entregados !== null && entregados !== undefined && pedidos !== null && pedidos !== undefined
            ? `completado:${Number(entregados)}:${Number(pedidos)}`
            : 'completado',
        isProcessing: false,
        hasIncompleteRecords: false,
        processingMeta: null,
        errorMessage: null,
        cancelledMessage: null,
        completionInfo: {
          isCompleted: true,
          entregados: entregados !== null && entregados !== undefined ? Number(entregados) : null,
          pedidos: pedidos !== null && pedidos !== undefined ? Number(pedidos) : null,
          message: finalMessage,
        },
      }))

      setActivities((prev) => {
        let matched = false
        const updated = prev.map((a) => {
          if (a.status === 'running' || (id && a.id === id)) {
            matched = true
            return {
              ...a,
              status: 'completed',
              finishedAt: Date.now(),
              registrosNuevos: entregados !== null && entregados !== undefined ? Number(entregados) : a.registrosNuevos,
              metaSolicitada: pedidos !== null && pedidos !== undefined ? Number(pedidos) : a.metaSolicitada,
              completionMessage: finalMessage,
              errorMessage: null,
              cancelledMessage: null,
            }
          }
          return a
        })
        return matched ? updated : prev
      })
    },
    [userId, updateUser],
  )

  const failActivity = useCallback(
    (id, errorMessage, { suppressStaleEstado = null, type = 'exploratoria' } = {}) => {
      const cleanMsg = errorMessage || SEARCH_ERROR_ALERT_MSG
      // Evita que un estado `procesando:...` obsoleto en BD tras un corte reactive el spinner inmediatamente
      suppressedProcessingRef.current = suppressStaleEstado ? String(suppressStaleEstado).trim().toLowerCase() : '__any_stale__'
      setNotificationDismissed(false)
      writePersistedSearch(userId, null)

      setProcessingState((prev) => ({
        ...prev,
        isProcessing: false,
        hasIncompleteRecords: false,
        processingMeta: null,
        completionInfo: null,
        cancelledMessage: null,
        errorMessage: cleanMsg,
      }))

      setActivities((prev) => {
        let matched = false
        const updated = prev.map((a) => {
          if ((id && a.id === id) || a.status === 'running') {
            matched = true
            return {
              ...a,
              status: 'error',
              finishedAt: Date.now(),
              errorMessage: cleanMsg,
            }
          }
          return a
        })
        if (matched) return updated
        return [
          {
            id: id || `${type}-${Date.now()}-err`,
            type: type === 'especifica' ? 'especifica' : 'exploratoria',
            status: 'error',
            startedAt: Date.now(),
            finishedAt: Date.now(),
            baselineCount: 0,
            baselineIds: [],
            baselineCredits: null,
            registrosNuevos: 0,
            metaSolicitada: null,
            completionMessage: null,
            errorMessage: cleanMsg,
            cancelledMessage: null,
          },
          ...updated.slice(0, 7),
        ]
      })
    },
    [userId],
  )

  /**
   * Cancela manualmente una búsqueda en curso (Exploratoria o Específica):
   * 1. Limpia el estado en pantalla de INMEDIATO (aborta petición, apaga barra 50%, oculta banner y borra localStorage).
   * 2. Llama a POST /webhook/cancelar con { id_cliente } para marcar `estado_busqueda = 'cancelado'` en Postgres.
   * 3. Refresca datos y créditos desde /webhook/mis-datos.
   */
  const cancelActiveSearch = useCallback(
    async ({ type = null, message = SEARCH_CANCELLED_MSG } = {}) => {
      setCancelling(true)
      const persisted = readPersistedSearch(userId)
      const activeType = type || persisted?.type || 'exploratoria'
      const cleanMsg = message || SEARCH_CANCELLED_MSG

      // 1. Limpiar el estado en pantalla de INMEDIATO antes de esperar la red
      suppressedProcessingRef.current = '__any_stale__'
      recentCompleteAtRef.current = Date.now()
      writePersistedSearch(userId, null)
      updateUser?.({ estado_busqueda: 'cancelado', ejecucion_activa_id: null })
      setNotificationDismissed(false)

      try {
        abortHandlerRef.current?.()
      } catch {
        // ignorar
      }

      setProcessingState((prev) => ({
        ...prev,
        estadoBusqueda: 'cancelado',
        isProcessing: false,
        hasIncompleteRecords: false,
        processingMeta: null,
        completionInfo: null,
        errorMessage: null,
        cancelledMessage: cleanMsg,
      }))

      setActivities((prev) => {
        let matched = false
        const updated = prev.map((a) => {
          if (a.status === 'running') {
            matched = true
            return {
              ...a,
              status: 'cancelled',
              finishedAt: Date.now(),
              cancelledMessage: cleanMsg,
            }
          }
          return a
        })
        if (matched) return updated
        return [
          {
            id: `${activeType}-${Date.now()}-cancelled`,
            type: activeType === 'especifica' ? 'especifica' : 'exploratoria',
            status: 'cancelled',
            startedAt: Date.now(),
            finishedAt: Date.now(),
            baselineCount: 0,
            baselineIds: [],
            baselineCredits: null,
            registrosNuevos: 0,
            metaSolicitada: null,
            completionMessage: null,
            errorMessage: null,
            cancelledMessage: cleanMsg,
          },
          ...updated.slice(0, 7),
        ]
      })

      // 2. Persistir cancelación real en Postgres vía POST /webhook/cancelar esperando { ok: true }
      const apiRes = userId ? await searchApi.cancelar(userId).catch(() => ({ ok: false })) : { ok: true }

      // 3. Refrescar datos y créditos desde /webhook/mis-datos
      if (refreshHandlerRef.current) {
        await Promise.resolve(refreshHandlerRef.current()).catch(() => null)
      }

      setCancelling(false)
      return { cancelled: true, ok: Boolean(apiRes?.ok), message: cleanMsg }
    },
    [userId, updateUser],
  )

  /**
   * Ante cualquier error, corte de red, 502/504 o interrupción (tanto en Exploratoria como en Específica):
   * detiene inmediatamente el estado de carga y registra el mensaje claro para pantalla y notificaciones.
   */
  const handleSearchError = useCallback(
    (id, err, { suppressStaleEstado = null, type = 'exploratoria' } = {}) => {
      const exactServerMsg =
        err?.data?.error ||
        err?.data?.mensaje ||
        err?.data?.message ||
        err?.message ||
        SEARCH_ERROR_ALERT_MSG

      failActivity(id, exactServerMsg, { suppressStaleEstado, type })
      return { keepPolling: false, message: exactServerMsg }
    },
    [failActivity],
  )

  /**
   * Sincroniza `estado_busqueda`, `ejecucion_activa_id` y `estado_registro` (tanto en ejecución normal como tras F5):
   * - Si `estado_busqueda` empieza con `completado` / `completed` (ej. `completado:0:10`, `completado:10:10`),
   *   libera INMEDIATAMENTE la carga y cierra cualquier búsqueda activa (aunque `entregados` sea 0 o queden filas viejas).
   * - Si `ejecucion_activa_id` es `null` (y ya no está en `procesando`), detiene la barra del 50%, oculta el banner y finaliza.
   * - Si `estado_busqueda === 'error'` o `'cancelado'`, detiene la carga y muestra el estado correspondiente.
   */
  const syncResultCounts = useCallback(
    ({
      exploratoriaCount = 0,
      especificaCount = 0,
      exploratoriaExecInfo = null,
      especificaExecInfo = null,
      saldoCreditos = null,
      estadoBusqueda = null,
      ejecucionActivaId = null,
      hasEjecucionActivaField = false,
      hasIncompleteRecords = false,
    }) => {
      const currentNow = Date.now()
      const estadoStr = String(estadoBusqueda || '').trim().toLowerCase()
      const isErrorStatus = estadoStr === 'error' || estadoStr.startsWith('error:')
      const isCancelledStatus = estadoStr === 'cancelado' || estadoStr === 'cancelada' || estadoStr === 'cancelled'
      const isCompletedEstado = estadoStr.startsWith('completado') || estadoStr.startsWith('completed')
      const metaMatch = estadoStr.match(/^procesando:(?:[a-z_]+:)?(\d+)/)
      const parsedMeta = metaMatch ? Number(metaMatch[1]) : null
      const hasActiveExecutionId = Boolean(ejecucionActivaId)
      const executionClearedInDb = Boolean(hasEjecucionActivaField) && !hasActiveExecutionId

      const rawIsProcessing =
        !isErrorStatus && !isCancelledStatus && !isCompletedEstado && (estadoStr.startsWith('procesando') || hasActiveExecutionId)
      // Solo considerar filas `no_completado_aun` si prospekta_usuarios NO marcó ya completado/cancelado/error ni liberó ejecucion_activa_id
      const rawIncomplete =
        !isErrorStatus &&
        !isCancelledStatus &&
        !isCompletedEstado &&
        !executionClearedInDb &&
        Boolean(hasIncompleteRecords)

      // Si acabamos de completar, fallar o cancelar, no reactivar el spinner con un `procesando:...` rezagado
      const suppressed = suppressedProcessingRef.current
      const withinRecentCompleteGuard =
        recentCompleteAtRef.current > 0 && currentNow - recentCompleteAtRef.current < RECENT_COMPLETION_GUARD_MS
      const isSuppressedStale =
        (rawIsProcessing || rawIncomplete) &&
        ((Boolean(suppressed) &&
          (suppressed === '__any_stale__' || suppressed === estadoStr || (suppressed === '__completed_just_now__' && withinRecentCompleteGuard))) ||
          withinRecentCompleteGuard)

      const isProcessingStatus = rawIsProcessing && !isSuppressedStale
      const incompleteRowsActive = rawIncomplete && !isSuppressedStale
      const keepActiveGreen = isProcessingStatus || incompleteRowsActive

      if (!rawIsProcessing && !rawIncomplete && (isCompletedEstado || isCancelledStatus || executionClearedInDb)) {
        if (suppressedProcessingRef.current !== '__completed_just_now__' || !withinRecentCompleteGuard) {
          suppressedProcessingRef.current = null
        }
      }

      const parsedCompletion =
        !keepActiveGreen && !isErrorStatus && !isCancelledStatus && !isSuppressedStale
          ? parseCompletionStatus(estadoStr)
          : null
      const errorMsg = isErrorStatus ? SEARCH_ERROR_ALERT_MSG : null
      const cancelledMsg = isCancelledStatus ? SEARCH_CANCELLED_MSG : null

      if (keepActiveGreen) {
        setNotificationDismissed(false)
      }

      const numericSaldo =
        saldoCreditos !== null && saldoCreditos !== undefined && Number.isFinite(Number(saldoCreditos))
          ? Number(saldoCreditos)
          : null

      const persisted = readPersistedSearch(userId)
      const inferredType = inferTypeFromEstado(estadoStr, persisted?.type || 'exploratoria')

      // Evaluar si alguna actividad local recién iniciada aún está en margen pre-start con el estado viejo previo
      const isSameAsPreStartEstado =
        Boolean(lastEstadoBeforeStartRef.current) && estadoStr === lastEstadoBeforeStartRef.current

      // Evaluar de forma síncrona si alguna búsqueda activa acaba de finalizar en BD (evita batching diferido en React 18+)
      const currentRunningList = (activitiesRef.current || []).filter((a) => a.status === 'running')
      let finishedByPollPayload = null
      if (!keepActiveGreen && !isErrorStatus && !isCancelledStatus && currentRunningList.length > 0) {
        const activeTarget = currentRunningList[0]
        const count = activeTarget.type === 'exploratoria' ? exploratoriaCount : especificaCount
        const execInfo = activeTarget.type === 'exploratoria' ? exploratoriaExecInfo : especificaExecInfo
        const elapsed = currentNow - activeTarget.startedAt
        const diffNuevos = Math.max(0, count - activeTarget.baselineCount)
        const execNewCount = resolveExecNewCount(activeTarget, execInfo, ejecucionActivaId)
        const nextMeta = parsedMeta ?? activeTarget.metaSolicitada ?? null
        const nextSeenBackendActive = Boolean(
          activeTarget.seenBackendActive || isProcessingStatus || hasActiveExecutionId,
        )
        const pastPreStartGrace =
          nextSeenBackendActive ||
          elapsed >= PRE_START_GRACE_MS ||
          String(activeTarget.id || '').endsWith('-sync') ||
          !isSameAsPreStartEstado
        const creditsChanged =
          numericSaldo !== null &&
          activeTarget.baselineCredits !== null &&
          activeTarget.baselineCredits !== undefined &&
          Number(numericSaldo) !== Number(activeTarget.baselineCredits)
        const dbSaysCompleted = Boolean(parsedCompletion?.isCompleted) && pastPreStartGrace
        const dbClearedExecution =
          executionClearedInDb &&
          !isProcessingStatus &&
          (nextSeenBackendActive || elapsed >= PRE_START_GRACE_MS || String(activeTarget.id || '').endsWith('-sync'))

        if (dbSaysCompleted || dbClearedExecution || creditsChanged || elapsed >= MAX_POLL_DURATION_MS) {
          const parsedEntregados =
            parsedCompletion?.entregados !== null && parsedCompletion?.entregados !== undefined
              ? Number(parsedCompletion.entregados)
              : null
          const entregadosFinal = Math.max(parsedEntregados ?? 0, execNewCount, diffNuevos)
          const pedidosFinal = parsedCompletion?.pedidos ?? nextMeta
          const finalMessage = buildCompletionMessage({ entregados: entregadosFinal, pedidos: pedidosFinal })
          finishedByPollPayload = {
            type: activeTarget.type,
            entregados: entregadosFinal,
            pedidos: pedidosFinal,
            message: finalMessage,
          }
        }
      }

      setActivities((prev) => {
        let changed = false
        let hasAnyRunning = false

        const next = prev.map((a) => {
          if (a.status === 'running') {
            hasAnyRunning = true
          }
          if (a.status !== 'running') return a

          if (isErrorStatus) {
            changed = true
            writePersistedSearch(userId, null)
            return {
              ...a,
              status: 'error',
              finishedAt: currentNow,
              errorMessage: SEARCH_ERROR_ALERT_MSG,
            }
          }

          if (isCancelledStatus) {
            changed = true
            writePersistedSearch(userId, null)
            return {
              ...a,
              status: 'cancelled',
              finishedAt: currentNow,
              cancelledMessage: SEARCH_CANCELLED_MSG,
            }
          }

          const count = a.type === 'exploratoria' ? exploratoriaCount : especificaCount
          const execInfo = a.type === 'exploratoria' ? exploratoriaExecInfo : especificaExecInfo
          const elapsed = currentNow - a.startedAt
          const diffNuevos = Math.max(0, count - a.baselineCount)
          const execNewCount = resolveExecNewCount(a, execInfo, ejecucionActivaId)
          const rawNuevos = Math.max(execNewCount, diffNuevos)
          const nextMeta = parsedMeta ?? a.metaSolicitada ?? null
          const registrosNuevos =
            keepActiveGreen && nextMeta && nextMeta > 0 ? Math.min(rawNuevos, nextMeta) : rawNuevos

          const nextSeenBackendActive = Boolean(a.seenBackendActive || isProcessingStatus || hasActiveExecutionId)
          const pastPreStartGrace =
            nextSeenBackendActive ||
            elapsed >= PRE_START_GRACE_MS ||
            String(a.id || '').endsWith('-sync') ||
            !isSameAsPreStartEstado

          const creditsChanged =
            numericSaldo !== null &&
            a.baselineCredits !== null &&
            a.baselineCredits !== undefined &&
            Number(numericSaldo) !== Number(a.baselineCredits)

          const dbSaysCompleted = Boolean(parsedCompletion?.isCompleted) && pastPreStartGrace
          const dbClearedExecution =
            executionClearedInDb &&
            !isProcessingStatus &&
            (nextSeenBackendActive || elapsed >= PRE_START_GRACE_MS || String(a.id || '').endsWith('-sync'))

          if (!keepActiveGreen && (dbSaysCompleted || dbClearedExecution || creditsChanged || elapsed >= MAX_POLL_DURATION_MS)) {
            changed = true
            writePersistedSearch(userId, null)
            const parsedEntregados =
              parsedCompletion?.entregados !== null && parsedCompletion?.entregados !== undefined
                ? Number(parsedCompletion.entregados)
                : null
            const entregadosFinal = Math.max(parsedEntregados ?? 0, execNewCount, diffNuevos)
            const pedidosFinal = parsedCompletion?.pedidos ?? nextMeta
            const finalMessage = buildCompletionMessage({ entregados: entregadosFinal, pedidos: pedidosFinal })

            return {
              ...a,
              seenBackendActive: nextSeenBackendActive,
              registrosNuevos: entregadosFinal,
              metaSolicitada: pedidosFinal,
              completionMessage: finalMessage,
              status: 'completed',
              finishedAt: currentNow,
            }
          }

          if (
            registrosNuevos !== a.registrosNuevos ||
            nextMeta !== a.metaSolicitada ||
            nextSeenBackendActive !== Boolean(a.seenBackendActive)
          ) {
            changed = true
            const updatedAct = {
              ...a,
              seenBackendActive: nextSeenBackendActive,
              registrosNuevos,
              metaSolicitada: nextMeta,
            }
            writePersistedSearch(userId, updatedAct)
            return updatedAct
          }

          return a
        })

        // Si el backend reporta procesando: o ejecucion_activa_id activa (ej. tras F5) y no había actividad en curso, la creamos
        if (keepActiveGreen && !hasAnyRunning) {
          changed = true
          const id = `${inferredType}-${currentNow}-sync`
          const inferredExecInfo = inferredType === 'especifica' ? especificaExecInfo : exploratoriaExecInfo
          const matchesActiveExec =
            Boolean(ejecucionActivaId) &&
            Boolean(inferredExecInfo?.latestExecId) &&
            String(inferredExecInfo.latestExecId).trim() === String(ejecucionActivaId).trim()
          const syncedActivity = {
            id,
            type: inferredType,
            status: 'running',
            startedAt: persisted?.startedAt || currentNow,
            finishedAt: null,
            seenBackendActive: true,
            baselineCount: inferredType === 'especifica' ? especificaCount : exploratoriaCount,
            baselineIds: persisted?.baselineIds || [],
            baselineLatestExecId: matchesActiveExec
              ? null
              : persisted?.baselineLatestExecId || inferredExecInfo?.latestExecId || null,
            baselineCredits: numericSaldo,
            registrosNuevos: matchesActiveExec ? Number(inferredExecInfo?.latestExecCount || 0) : 0,
            metaSolicitada: parsedMeta ?? persisted?.metaSolicitada ?? null,
            completionMessage: null,
            errorMessage: null,
            cancelledMessage: null,
            estadoBusqueda: estadoStr || null,
          }
          writePersistedSearch(userId, syncedActivity)
          return [syncedActivity, ...next.slice(0, 7)]
        }

        return changed ? next : prev
      })

      const effectiveDbCompletion = finishedByPollPayload
        ? {
            isCompleted: true,
            entregados: finishedByPollPayload.entregados,
            pedidos: finishedByPollPayload.pedidos,
            message: finishedByPollPayload.message,
          }
        : parsedCompletion

      if (isErrorStatus || isCancelledStatus || effectiveDbCompletion?.isCompleted || executionClearedInDb) {
        if (!keepActiveGreen && (!isSameAsPreStartEstado || !persisted || Boolean(finishedByPollPayload))) {
          writePersistedSearch(userId, null)
        }
        if (prevRunningRef.current && (isErrorStatus || isCancelledStatus || effectiveDbCompletion?.isCompleted)) {
          setNotificationDismissed(false)
        }
      }

      setProcessingState((prev) => {
        if (isSuppressedStale) {
          return prev
        }

        if (keepActiveGreen) {
          const nextMeta = parsedMeta ?? prev.processingMeta ?? persisted?.metaSolicitada ?? null
          if (
            prev.estadoBusqueda === (estadoStr || null) &&
            prev.isProcessing === true &&
            prev.hasIncompleteRecords === incompleteRowsActive &&
            prev.processingMeta === nextMeta &&
            prev.completionInfo === null &&
            prev.errorMessage === null &&
            prev.cancelledMessage === null
          ) {
            return prev
          }
          return {
            estadoBusqueda: estadoStr || null,
            isProcessing: true,
            hasIncompleteRecords: incompleteRowsActive,
            processingMeta: nextMeta,
            completionInfo: null,
            errorMessage: null,
            cancelledMessage: null,
          }
        }

        // Si había una búsqueda recién iniciada (< PRE_START_GRACE_MS) y todavía no ha sido marcada como completada por poll, mantener la carga brevemente
        if (
          !isErrorStatus &&
          !isCancelledStatus &&
          !finishedByPollPayload &&
          persisted &&
          currentNow - Number(persisted.startedAt || 0) < PRE_START_GRACE_MS &&
          (!estadoStr || isSameAsPreStartEstado)
        ) {
          return prev
        }

        let effectiveCompletion =
          effectiveDbCompletion ?? (isErrorStatus || isCancelledStatus ? null : prev.completionInfo)

        // Si ya tenemos un conteo real > 0 de la finalización reciente, no degradarlo con un `completado` sin número o 0
        if (
          !isErrorStatus &&
          !isCancelledStatus &&
          effectiveCompletion?.isCompleted &&
          prev.completionInfo?.isCompleted &&
          Number(prev.completionInfo?.entregados ?? -1) > Number(effectiveCompletion?.entregados ?? -1) &&
          withinRecentCompleteGuard
        ) {
          effectiveCompletion = prev.completionInfo
        }

        const effectiveError = isErrorStatus ? errorMsg : effectiveDbCompletion || isCancelledStatus ? null : prev.errorMessage
        const shouldShowCancelledNotice =
          prev.isProcessing || Boolean(prev.cancelledMessage) || prevRunningRef.current || Boolean(persisted)
        const effectiveCancelled = isCancelledStatus
          ? shouldShowCancelledNotice
            ? cancelledMsg
            : null
          : effectiveDbCompletion || isErrorStatus
            ? null
            : prev.cancelledMessage
        const prevMsg = prev.completionInfo?.message ?? null
        const nextMsg = effectiveCompletion?.message ?? null

        if (
          prev.estadoBusqueda === (estadoStr || null) &&
          prev.isProcessing === false &&
          prev.hasIncompleteRecords === false &&
          prev.processingMeta === null &&
          prevMsg === nextMsg &&
          prev.completionInfo?.entregados === (effectiveCompletion?.entregados ?? null) &&
          prev.completionInfo?.pedidos === (effectiveCompletion?.pedidos ?? null) &&
          prev.errorMessage === effectiveError &&
          prev.cancelledMessage === effectiveCancelled
        ) {
          return prev
        }
        return {
          estadoBusqueda: estadoStr || null,
          isProcessing: false,
          hasIncompleteRecords: false,
          processingMeta: null,
          completionInfo: effectiveCompletion,
          errorMessage: effectiveError,
          cancelledMessage: effectiveCancelled,
        }
      })

      // Notifica inmediatamente a SearchWorkspace si la BD terminó la búsqueda mientras el webhook seguía abierto
      if (finishedByPollPayload && externalFinishHandlerRef.current) {
        const payloadToDeliver = finishedByPollPayload
        queueMicrotask(() => {
          externalFinishHandlerRef.current?.(payloadToDeliver)
        })
      }
    },
    [userId],
  )

  const activeActivities = useMemo(() => activities.filter((a) => a.status === 'running'), [activities])
  const hasRunning = activeActivities.length > 0 || processingState.isProcessing

  const runningExploratoria = useMemo(
    () => activeActivities.find((a) => a.type === 'exploratoria') || null,
    [activeActivities],
  )
  const runningEspecifica = useMemo(
    () => activeActivities.find((a) => a.type === 'especifica') || null,
    [activeActivities],
  )

  const reservationMeta = useMemo(() => {
    if (processingState.isProcessing && processingState.processingMeta > 0) {
      return processingState.processingMeta
    }
    if (processingState.isProcessing && runningExploratoria?.metaSolicitada > 0) {
      return runningExploratoria.metaSolicitada
    }
    return null
  }, [processingState.isProcessing, processingState.processingMeta, runningExploratoria])

  /**
   * Devuelve siempre `saldo_creditos` directamente desde la base de datos sin hacer restas manuales en el navegador.
   */
  const getVisualCredits = useCallback((rawCredits) => {
    const dbCredits = Number(rawCredits ?? 0)
    return Number.isFinite(dbCredits) ? dbCredits : 0
  }, [])

  const completionInfo = processingState.completionInfo
  const completionMessage =
    completionInfo?.message ||
    (!hasRunning && !processingState.errorMessage && !processingState.cancelledMessage
      ? activities.find((a) => a.status === 'completed' && a.completionMessage)?.completionMessage || null
      : null)

  const errorMessage =
    processingState.errorMessage ||
    (!hasRunning && !processingState.cancelledMessage && !completionInfo
      ? activities.find((a) => a.status === 'error' && a.errorMessage)?.errorMessage || null
      : null)

  const cancelledMessage =
    processingState.cancelledMessage ||
    (!hasRunning && !errorMessage && !completionInfo && activities[0]?.status === 'cancelled'
      ? activities[0]?.cancelledMessage || SEARCH_CANCELLED_MSG
      : null)

  // Al pasar de búsqueda en curso -> finalizada/error/cancelada, refresca resultados y créditos automáticamente
  useEffect(() => {
    const wasRunning = prevRunningRef.current
    prevRunningRef.current = hasRunning
    if (wasRunning && !hasRunning) {
      const timer = setTimeout(() => {
        if (refreshHandlerRef.current) {
          refreshHandlerRef.current()
        }
      }, 1000)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [hasRunning])

  // Polling cada 15 segundos contra `/webhook/mis-datos` mientras exista una búsqueda en curso
  useEffect(() => {
    if (!hasRunning) return undefined
    const poller = setInterval(() => {
      const pollFn = statusPollHandlerRef.current || refreshHandlerRef.current
      if (pollFn) {
        pollFn()
      }
      const current = Date.now()
      setActivities((prev) => {
        let changed = false
        const next = prev.map((a) => {
          if (a.status === 'running' && current - a.startedAt >= MAX_POLL_DURATION_MS) {
            changed = true
            writePersistedSearch(userId, null)
            return { ...a, status: 'completed', finishedAt: current }
          }
          return a
        })
        return changed ? next : prev
      })
    }, POLL_INTERVAL_MS)
    return () => clearInterval(poller)
  }, [hasRunning, userId])

  const value = useMemo(
    () => ({
      activities,
      activeActivities,
      hasRunning,
      cancelling,
      manualRefreshing,
      notificationDismissed,
      resultsFilterCommand,
      isProcessing: processingState.isProcessing,
      hasIncompleteRecords: processingState.hasIncompleteRecords,
      estadoBusqueda: processingState.estadoBusqueda,
      completionInfo,
      completionMessage,
      errorMessage,
      cancelledMessage,
      reservationMeta,
      runningExploratoria,
      runningEspecifica,
      getVisualCredits,
      startActivity,
      completeActivity,
      failActivity,
      cancelActiveSearch,
      handleSearchError,
      clearError,
      dismissNotification,
      openLiveResults,
      syncResultCounts,
      registerRefreshHandler,
      registerStatusPollHandler,
      registerAbortHandler,
      registerExternalFinishHandler,
      triggerRefresh,
    }),
    [
      activities,
      activeActivities,
      hasRunning,
      cancelling,
      manualRefreshing,
      notificationDismissed,
      resultsFilterCommand,
      processingState.isProcessing,
      processingState.hasIncompleteRecords,
      processingState.estadoBusqueda,
      completionInfo,
      completionMessage,
      errorMessage,
      cancelledMessage,
      reservationMeta,
      runningExploratoria,
      runningEspecifica,
      getVisualCredits,
      startActivity,
      completeActivity,
      failActivity,
      cancelActiveSearch,
      handleSearchError,
      clearError,
      dismissNotification,
      openLiveResults,
      syncResultCounts,
      registerRefreshHandler,
      registerStatusPollHandler,
      registerAbortHandler,
      registerExternalFinishHandler,
      triggerRefresh,
    ],
  )

  return <ActivityContext.Provider value={value}>{children}</ActivityContext.Provider>
}

export function useActivity() {
  return useContext(ActivityContext)
}
