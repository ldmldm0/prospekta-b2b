import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

const ActivityContext = createContext(null)

const MAX_POLL_DURATION_MS = 120 * 60 * 1000 // 120 minutos (2 horas)
const POLL_INTERVAL_MS = 15 * 1000 // 15 segundos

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

/**
 * Contexto global para rastrear ejecuciones en vivo (Búsqueda Exploratoria / Específica)
 * y auto-sincronizar `mis-datos` + `gestion-empresas` cada 15s (hasta 2 horas) mientras haya actividad.
 */
export function ActivityProvider({ children }) {
  const [activities, setActivities] = useState([])
  const refreshHandlerRef = useRef(null)
  const suppressedProcessingRef = useRef(null)
  const [manualRefreshing, setManualRefreshing] = useState(false)

  const registerRefreshHandler = useCallback((fn) => {
    refreshHandlerRef.current = typeof fn === 'function' ? fn : null
    return () => {
      if (refreshHandlerRef.current === fn) {
        refreshHandlerRef.current = null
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

  const [processingState, setProcessingState] = useState({
    estadoBusqueda: null,
    isProcessing: false,
    hasIncompleteRecords: false,
    processingMeta: null,
    completionInfo: null,
    errorMessage: null,
  })

  const clearError = useCallback(() => {
    setProcessingState((prev) => (prev.errorMessage ? { ...prev, errorMessage: null } : prev))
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

      // Al iniciar una búsqueda nueva, limpiamos cualquier error previo o estado suprimido
      suppressedProcessingRef.current = null

      setActivities((prev) => [
        {
          id,
          type, // 'exploratoria' | 'especifica'
          status: 'running', // 'running' | 'completed' | 'error'
          startedAt,
          finishedAt: null,
          baselineCount,
          baselineIds: Array.isArray(baselineIds) ? baselineIds : [],
          baselineCredits: numCredits,
          registrosNuevos: 0,
          metaSolicitada: numMeta,
          completionMessage: null,
          errorMessage: null,
        },
        ...prev.slice(0, 7),
      ])

      setProcessingState((prev) => ({
        ...prev,
        isProcessing: true,
        processingMeta: type === 'exploratoria' ? (numMeta ?? prev.processingMeta ?? null) : null,
        completionInfo: null,
        errorMessage: null,
      }))
      return id
    },
    [],
  )

  const completeActivity = useCallback((id, { message = null, entregados = null, pedidos = null } = {}) => {
    const finalMessage = message || buildCompletionMessage({ entregados, pedidos })
    suppressedProcessingRef.current = null

    setProcessingState((prev) => ({
      ...prev,
      isProcessing: false,
      hasIncompleteRecords: false,
      processingMeta: null,
      errorMessage: null,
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
            }
          : a,
      ),
    )
  }, [])

  const failActivity = useCallback((id, errorMessage, { suppressStaleEstado = null, type = 'exploratoria' } = {}) => {
    const cleanMsg = errorMessage || SEARCH_ERROR_ALERT_MSG
    // Evita que un estado `procesando:...` obsoleto en BD tras un corte reactive el spinner inmediatamente
    suppressedProcessingRef.current = suppressStaleEstado ? String(suppressStaleEstado).trim().toLowerCase() : '__any_stale__'

    setProcessingState((prev) => ({
      ...prev,
      isProcessing: false,
      hasIncompleteRecords: false,
      processingMeta: null,
      completionInfo: null,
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
          type,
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
        },
        ...updated.slice(0, 7),
      ]
    })
  }, [])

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
   * Sincroniza `estado_busqueda` y `estado_registro`:
   * - Si `estado_busqueda === 'error'`, apaga el indicador y muestra la alerta clara de error.
   * - Mientras `estado_busqueda` comience con `procesando:` o existan registros del usuario con `estado_registro === 'no_completado_aun'`
   *   (y no corresponda a un corte/error recién detectado), mantiene encendido el punto verde animado.
   * - En cuanto `estado_busqueda` cambie a `completado:...` y no queden filas del usuario en `no_completado_aun`,
   *   apaga el punto verde al instante y muestra el mensaje exacto (con contactos encontrados o sin coincidencias).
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
      const metaMatch = estadoStr.match(/^procesando:(\d+)/)
      const parsedMeta = metaMatch ? Number(metaMatch[1]) : null
      const rawIsProcessing = !isErrorStatus && estadoStr.startsWith('procesando')
      const rawIncomplete = !isErrorStatus && Boolean(hasIncompleteRecords)

      // Si acabamos de fallar por corte/interrupción, no reactivar el spinner con el mismo `procesando:...` obsoleto
      const suppressed = suppressedProcessingRef.current
      const isSuppressedStale =
        Boolean(suppressed) &&
        (rawIsProcessing || rawIncomplete) &&
        (suppressed === '__any_stale__' || suppressed === estadoStr)

      const isProcessingStatus = rawIsProcessing && !isSuppressedStale
      const incompleteRowsActive = rawIncomplete && !isSuppressedStale
      const keepActiveGreen = isProcessingStatus || incompleteRowsActive

      if (!rawIsProcessing && !rawIncomplete && estadoStr.startsWith('completado')) {
        suppressedProcessingRef.current = null
      }

      const completionInfo = !keepActiveGreen && !isErrorStatus && !isSuppressedStale ? parseCompletionStatus(estadoStr) : null
      const errorMsg = isErrorStatus ? SEARCH_ERROR_ALERT_MSG : null

      const numericSaldo =
        saldoCreditos !== null && saldoCreditos !== undefined && Number.isFinite(Number(saldoCreditos))
          ? Number(saldoCreditos)
          : null

      setProcessingState((prev) => {
        if (isSuppressedStale) {
          return prev
        }

        if (keepActiveGreen) {
          const nextMeta = parsedMeta ?? prev.processingMeta ?? null
          if (
            prev.estadoBusqueda === (estadoStr || null) &&
            prev.isProcessing === true &&
            prev.hasIncompleteRecords === incompleteRowsActive &&
            prev.processingMeta === nextMeta &&
            prev.completionInfo === null &&
            prev.errorMessage === null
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
          }
        }

        const effectiveCompletion = completionInfo ?? (isErrorStatus ? null : prev.completionInfo)
        const effectiveError = isErrorStatus ? errorMsg : completionInfo ? null : prev.errorMessage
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
          prev.errorMessage === effectiveError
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
            return {
              ...a,
              registrosNuevos,
              metaSolicitada: nextMeta,
            }
          }

          return a
        })

        // Si el backend reporta procesando: o hay registros en no_completado_aun (ej. al recargar la página con F5) y no había actividad en curso, la creamos automáticamente
        if (keepActiveGreen && !hasAnyRunning) {
          changed = true
          const id = `exploratoria-${currentNow}-sync`
          return [
            {
              id,
              type: 'exploratoria',
              status: 'running',
              startedAt: currentNow,
              finishedAt: null,
              baselineCount: exploratoriaCount,
              baselineIds: [],
              baselineCredits: numericSaldo,
              registrosNuevos: 0,
              metaSolicitada: parsedMeta,
              completionMessage: null,
              errorMessage: null,
            },
            ...next.slice(0, 7),
          ]
        }

        return changed ? next : prev
      })
    },
    [],
  )

  const activeActivities = useMemo(() => activities.filter((a) => a.status === 'running'), [activities])
  const hasRunning = activeActivities.length > 0 || processingState.isProcessing

  const runningExploratoria = useMemo(
    () => activeActivities.find((a) => a.type === 'exploratoria') || null,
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
    activities.find((a) => a.status === 'completed' && a.completionMessage)?.completionMessage ||
    null

  const errorMessage =
    processingState.errorMessage ||
    (!hasRunning ? activities.find((a) => a.status === 'error' && a.errorMessage)?.errorMessage || null : null)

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
            return { ...a, status: 'completed', finishedAt: current }
          }
          return a
        })
        return changed ? next : prev
      })
    }, POLL_INTERVAL_MS)
    return () => clearInterval(poller)
  }, [hasRunning])

  const value = useMemo(
    () => ({
      activities,
      activeActivities,
      hasRunning,
      manualRefreshing,
      isProcessing: processingState.isProcessing,
      hasIncompleteRecords: processingState.hasIncompleteRecords,
      estadoBusqueda: processingState.estadoBusqueda,
      completionInfo,
      completionMessage,
      errorMessage,
      reservationMeta,
      runningExploratoria,
      getVisualCredits,
      startActivity,
      completeActivity,
      failActivity,
      handleSearchError,
      clearError,
      syncResultCounts,
      registerRefreshHandler,
      triggerRefresh,
    }),
    [
      activities,
      activeActivities,
      hasRunning,
      manualRefreshing,
      processingState.isProcessing,
      processingState.hasIncompleteRecords,
      processingState.estadoBusqueda,
      completionInfo,
      completionMessage,
      errorMessage,
      reservationMeta,
      runningExploratoria,
      getVisualCredits,
      startActivity,
      completeActivity,
      failActivity,
      handleSearchError,
      clearError,
      syncResultCounts,
      registerRefreshHandler,
      triggerRefresh,
    ],
  )

  return <ActivityContext.Provider value={value}>{children}</ActivityContext.Provider>
}

export function useActivity() {
  return useContext(ActivityContext)
}
