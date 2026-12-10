import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from './AuthContext'
import { searchApi, toClientEmailId } from '../services/api'

const ActivityContext = createContext(null)

const MAX_POLL_DURATION_MS = 120 * 60 * 1000 // 120 minutos (2 horas)
const POLL_INTERVAL_MS = 15 * 1000 // 15 segundos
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

/**
 * Construye el mensaje claro de finalización para Exploratoria y Específica,
 * distinguiendo si se encontraron contactos válidos o si terminó sin coincidencias.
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
  if (hasPedidos && found < Number(pedidos)) {
    return `Búsqueda finalizada · Se encontraron ${found} de ${Number(pedidos)} contactos que cumplen con tus filtros (solo se descontaron ${found} créditos).`
  }
  return `Búsqueda completada · ${found} ${found === 1 ? 'contacto verificado' : 'contactos verificados'}`
}

/**
 * Parsea `estado_busqueda` con formato `completado:entregados:pedidos` (o `completado`)
 * y construye el mensaje transparente exacto solicitado.
 */
export function parseCompletionStatus(estadoStr = '') {
  const clean = String(estadoStr || '').trim().toLowerCase()
  if (!clean.startsWith('completado')) return null

  const match = clean.match(/^completado:(\d+):(\d+)/)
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

  const singleMatch = clean.match(/^completado:(\d+)/)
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
 * persistir búsquedas activas al recargar (F5) por usuario, permitir cancelación manual
 * y auto-sincronizar `mis-datos` cada 15s mientras haya actividad en curso.
 */
export function ActivityProvider({ children }) {
  const { usuario, updateUser } = useAuth()
  const userId = toClientEmailId(usuario?.id_cliente || usuario?.email)
  const initialUserEstado = String(usuario?.estado_busqueda || '').trim().toLowerCase()
  const isInitiallyCancelled =
    initialUserEstado === 'cancelado' || initialUserEstado === 'cancelada' || initialUserEstado === 'cancelled'

  const initialPersisted = useMemo(() => {
    if (!userId) return null
    if (isInitiallyCancelled) {
      writePersistedSearch(userId, null)
      return null
    }
    return readPersistedSearch(userId)
  }, [userId, isInitiallyCancelled])

  const [activities, setActivities] = useState(() => (initialPersisted ? [initialPersisted] : []))
  const refreshHandlerRef = useRef(null)
  const abortHandlerRef = useRef(null)
  const suppressedProcessingRef = useRef(null)
  const lastUserIdRef = useRef(userId)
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

  const registerAbortHandler = useCallback((fn) => {
    abortHandlerRef.current = typeof fn === 'function' ? fn : null
    return () => {
      if (abortHandlerRef.current === fn) {
        abortHandlerRef.current = null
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
    (type, { baselineCount = 0, baselineCredits = null, baselineIds = [], requestedMeta = null } = {}) => {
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
      setNotificationDismissed(false)

      const newActivity = {
        id,
        type: type === 'especifica' ? 'especifica' : 'exploratoria',
        status: 'running', // 'running' | 'completed' | 'error' | 'cancelled'
        startedAt,
        finishedAt: null,
        baselineCount,
        baselineIds: Array.isArray(baselineIds) ? baselineIds : [],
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
    [userId],
  )

  const completeActivity = useCallback(
    (id, { message = null, entregados = null, pedidos = null } = {}) => {
      const finalMessage = message || buildCompletionMessage({ entregados, pedidos })
      suppressedProcessingRef.current = null
      setNotificationDismissed(false)
      writePersistedSearch(userId, null)

      setProcessingState((prev) => ({
        ...prev,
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

      if (!id) return
      setActivities((prev) =>
        prev.map((a) =>
          a.id === id && a.status === 'running'
            ? {
                ...a,
                status: 'completed',
                finishedAt: Date.now(),
                registrosNuevos: entregados !== null && entregados !== undefined ? Number(entregados) : a.registrosNuevos,
                metaSolicitada: pedidos !== null && pedidos !== undefined ? Number(pedidos) : a.metaSolicitada,
                completionMessage: finalMessage,
                errorMessage: null,
                cancelledMessage: null,
              }
            : a,
        ),
      )
    },
    [userId],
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
          if ((id && a.id === id) || (!id && a.status === 'running')) {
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
   * - Aborta la petición HTTP activa si existe.
   * - Llama a POST /webhook/cancelar con { id_cliente } y espera { ok: true } para marcar `estado_busqueda = 'cancelado'` en Postgres.
   * - Limpia el estado local y de sesión, detiene el seguimiento activo, refresca datos/créditos y muestra aviso claro.
   */
  const cancelActiveSearch = useCallback(
    async ({ type = null, message = SEARCH_CANCELLED_MSG } = {}) => {
      setCancelling(true)
      const persisted = readPersistedSearch(userId)
      const activeType = type || persisted?.type || 'exploratoria'
      const cleanMsg = message || SEARCH_CANCELLED_MSG

      // 1. Abortar petición activa en curso y llamar al webhook POST /webhook/cancelar esperando { ok: true }
      suppressedProcessingRef.current = '__any_stale__'
      try {
        abortHandlerRef.current?.()
      } catch {
        // ignorar
      }

      const apiRes = userId ? await searchApi.cancelar(userId).catch(() => ({ ok: false })) : { ok: true }

      // 2. Limpiar respaldo local, actualizar estado_busqueda del usuario a 'cancelado' y limpiar estado activo en pantalla
      writePersistedSearch(userId, null)
      updateUser?.({ estado_busqueda: 'cancelado' })
      setNotificationDismissed(false)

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
   * Sincroniza `estado_busqueda` y `estado_registro` (tanto en ejecución normal como tras recargar con F5):
   * - Si `estado_busqueda === 'error'`, limpia respaldo local, apaga la carga y muestra alerta de error.
   * - Si `estado_busqueda === 'cancelado'`, limpia respaldo local, apaga la carga y muestra aviso de cancelación.
   * - Si `estado_busqueda` comienza con `procesando` o hay filas en `no_completado_aun` (y no está suprimido),
   *   mantiene visible el indicador de carga y reanuda el sondeo periódico para Exploratoria o Específica.
   * - Al pasar a `completado:...` y sin filas pendientes, limpia respaldo local, apaga carga y muestra el resultado.
   */
  const syncResultCounts = useCallback(
    ({
      exploratoriaCount = 0,
      especificaCount = 0,
      saldoCreditos = null,
      estadoBusqueda = null,
      hasIncompleteRecords = false,
    }) => {
      const currentNow = Date.now()
      const estadoStr = String(estadoBusqueda || '').trim().toLowerCase()
      const isErrorStatus = estadoStr === 'error' || estadoStr.startsWith('error:')
      const isCancelledStatus = estadoStr === 'cancelado' || estadoStr === 'cancelada' || estadoStr === 'cancelled'
      const metaMatch = estadoStr.match(/^procesando:(?:[a-z_]+:)?(\d+)/)
      const parsedMeta = metaMatch ? Number(metaMatch[1]) : null
      const rawIsProcessing = !isErrorStatus && !isCancelledStatus && estadoStr.startsWith('procesando')
      const rawIncomplete = !isErrorStatus && !isCancelledStatus && Boolean(hasIncompleteRecords)

      // Si acabamos de fallar o cancelar, no reactivar el spinner con un `procesando:...` obsoleto
      const suppressed = suppressedProcessingRef.current
      const isSuppressedStale =
        Boolean(suppressed) &&
        (rawIsProcessing || rawIncomplete) &&
        (suppressed === '__any_stale__' || suppressed === estadoStr)

      const isProcessingStatus = rawIsProcessing && !isSuppressedStale
      const incompleteRowsActive = rawIncomplete && !isSuppressedStale
      const keepActiveGreen = isProcessingStatus || incompleteRowsActive

      if (!rawIsProcessing && !rawIncomplete && (estadoStr.startsWith('completado') || isCancelledStatus)) {
        suppressedProcessingRef.current = null
      }

      const completionInfo =
        !keepActiveGreen && !isErrorStatus && !isCancelledStatus && !isSuppressedStale
          ? parseCompletionStatus(estadoStr)
          : null
      const errorMsg = isErrorStatus ? SEARCH_ERROR_ALERT_MSG : null
      const cancelledMsg = isCancelledStatus ? SEARCH_CANCELLED_MSG : null

      if (keepActiveGreen) {
        setNotificationDismissed(false)
      }

      if (isErrorStatus || isCancelledStatus || completionInfo?.isCompleted) {
        writePersistedSearch(userId, null)
        if (prevRunningRef.current) {
          setNotificationDismissed(false)
        }
      }

      const numericSaldo =
        saldoCreditos !== null && saldoCreditos !== undefined && Number.isFinite(Number(saldoCreditos))
          ? Number(saldoCreditos)
          : null

      const persisted = readPersistedSearch(userId)
      const inferredType = inferTypeFromEstado(estadoStr, persisted?.type || 'exploratoria')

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

        // Si había un respaldo local de ejecución en curso y el backend aún no marcó error/completado/cancelado, mantener carga durante el respaldo si fue reciente
        if (!estadoStr && !isErrorStatus && !isCancelledStatus && !completionInfo && persisted) {
          return prev
        }

        const effectiveCompletion = completionInfo ?? (isErrorStatus || isCancelledStatus ? null : prev.completionInfo)
        const effectiveError = isErrorStatus ? errorMsg : completionInfo || isCancelledStatus ? null : prev.errorMessage
        const shouldShowCancelledNotice =
          prev.isProcessing || Boolean(prev.cancelledMessage) || prevRunningRef.current || Boolean(persisted)
        const effectiveCancelled = isCancelledStatus
          ? shouldShowCancelledNotice
            ? cancelledMsg
            : null
          : completionInfo || isErrorStatus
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
            return {
              ...a,
              status: 'error',
              finishedAt: currentNow,
              errorMessage: SEARCH_ERROR_ALERT_MSG,
            }
          }

          if (isCancelledStatus) {
            changed = true
            return {
              ...a,
              status: 'cancelled',
              finishedAt: currentNow,
              cancelledMessage: SEARCH_CANCELLED_MSG,
            }
          }

          const count = a.type === 'exploratoria' ? exploratoriaCount : especificaCount
          const elapsed = currentNow - a.startedAt
          const rawNuevos = Math.max(0, count - a.baselineCount)
          const nextMeta = parsedMeta ?? a.metaSolicitada ?? null
          const registrosNuevos =
            keepActiveGreen && nextMeta && nextMeta > 0 ? Math.min(rawNuevos, nextMeta) : rawNuevos

          const creditsChanged =
            numericSaldo !== null &&
            a.baselineCredits !== null &&
            a.baselineCredits !== undefined &&
            Number(numericSaldo) !== Number(a.baselineCredits)
          const serverCompleted = Boolean(completionInfo?.isCompleted)

          // Solo cerramos la actividad cuando ya NO esté en procesando: ni queden filas en no_completado_aun
          if (!keepActiveGreen && (serverCompleted || creditsChanged || elapsed >= MAX_POLL_DURATION_MS)) {
            changed = true
            writePersistedSearch(userId, null)
            const entregadosFinal = completionInfo?.entregados ?? rawNuevos
            const pedidosFinal = completionInfo?.pedidos ?? nextMeta
            return {
              ...a,
              registrosNuevos: entregadosFinal,
              metaSolicitada: pedidosFinal,
              completionMessage: completionInfo?.message || buildCompletionMessage({ entregados: entregadosFinal, pedidos: pedidosFinal }),
              status: 'completed',
              finishedAt: currentNow,
            }
          }

          if (registrosNuevos !== a.registrosNuevos || nextMeta !== a.metaSolicitada) {
            changed = true
            const updatedAct = {
              ...a,
              registrosNuevos,
              metaSolicitada: nextMeta,
            }
            writePersistedSearch(userId, updatedAct)
            return updatedAct
          }

          return a
        })

        // Si el backend reporta procesando: o hay registros en no_completado_aun (ej. al recargar con F5) y no había actividad en curso, la creamos y persistimos automáticamente
        if (keepActiveGreen && !hasAnyRunning) {
          changed = true
          const id = `${inferredType}-${currentNow}-sync`
          const syncedActivity = {
            id,
            type: inferredType,
            status: 'running',
            startedAt: persisted?.startedAt || currentNow,
            finishedAt: null,
            baselineCount: inferredType === 'especifica' ? especificaCount : exploratoriaCount,
            baselineIds: persisted?.baselineIds || [],
            baselineCredits: numericSaldo,
            registrosNuevos: 0,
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
      }, 1500)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [hasRunning])

  // Auto-sincronización cada 15 segundos mientras exista una búsqueda activa o registros en no_completado_aun
  useEffect(() => {
    if (!hasRunning) return undefined
    const poller = setInterval(() => {
      if (refreshHandlerRef.current) {
        refreshHandlerRef.current()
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
      registerAbortHandler,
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
      registerAbortHandler,
      triggerRefresh,
    ],
  )

  return <ActivityContext.Provider value={value}>{children}</ActivityContext.Provider>
}

export function useActivity() {
  return useContext(ActivityContext)
}
