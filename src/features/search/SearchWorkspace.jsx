import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, Coins, Compass, Globe2, Loader2, Rocket, Target, XCircle } from 'lucide-react'
import { createDefaultEspecifica, createDefaultExploratoria, MAX_SEARCH_SELECTIONS } from '../../config/searchOptions'
import { buildCompletionMessage, parseCompletionStatus, SEARCH_CANCELLED_MSG, SEARCH_ERROR_ALERT_MSG, useActivity } from '../../context/ActivityContext'
import { useAuth } from '../../context/AuthContext'
import { usePreferences } from '../../context/PreferencesContext'
import { useToast } from '../../components/ui/Toast'
import StatCard from '../../components/ui/StatCard'
import { getLatestExecutionInfo } from '../../utils/executionTracker'
import { getRowId } from '../../utils/tableColumns'
import ExploratoriaForm from './ExploratoriaForm'
import EspecificaForm from './EspecificaForm'
import ExecutionProgress from './ExecutionProgress'
import ResultsPanel from './ResultsPanel'
import { buildEspecificaPayload, buildExploratoriaPayload, runSearch } from './searchRunner'

const MODE_ICONS = { exploratoria: Globe2, especifica: Target }

const isCompanyProcessed = (c) => {
  const st = String(c?.estado || '').trim().toLowerCase()
  return st === 'procesada' || st === 'procesado' || st === 'processed'
}

/** Cuenta cuántos registros nuevos aparecieron respecto a los IDs/conteo previos a la búsqueda. */
function countNewResultRows(freshList = [], baselineIds = [], baselineCount = 0) {
  if (!Array.isArray(freshList)) return 0
  if (baselineIds.length > 0) {
    const baseSet = new Set(baselineIds.map(String))
    let added = 0
    for (const row of freshList) {
      const rid = getRowId(row)
      if (rid === null || rid === undefined || !baseSet.has(String(rid))) {
        added += 1
      }
    }
    return added
  }
  return Math.max(0, freshList.length - baselineCount)
}

/** Extrae un conteo explícito de contactos entregados desde la respuesta directa del webhook si viene informado. */
function extractResponseFoundCount(res) {
  if (!res || typeof res !== 'object') return null
  const directNums = [res.entregados, res.encontrados, res.total_encontrados, res.total_contactos, res.contactos_encontrados, res.total]
  for (const n of directNums) {
    if (n !== undefined && n !== null && Number.isFinite(Number(n))) {
      return Math.max(0, Number(n))
    }
  }
  const arrays = [res.resultados_lista, res.historial_exploratorio, res.resultados, res.prospectos, res.contactos, res.data]
  for (const arr of arrays) {
    if (Array.isArray(arr)) return arr.length
  }
  return null
}

/**
 * Buscador B2B con estados 100% independientes entre Búsqueda Exploratoria y Búsqueda Específica.
 * Al finalizar cualquier búsqueda (exitosa, sin coincidencias, cancelada o con error/corte), valida respuesta,
 * `estado_busqueda` y `resultados_lista` / `historial_exploratorio` para actualizar créditos, tablas y avisos.
 */
export default function SearchWorkspace({
  historialExploratorio = [],
  resultadosLista = [],
  empresasCliente = [],
  savingCompanies = false,
  addCompanies,
  deleteCompanies,
  markCompaniesProcessed,
  refreshData,
  removeRows,
}) {
  const activity = useActivity()
  const { usuario, updateUser } = useAuth()
  const { t, lang, locale } = usePreferences()
  const toast = useToast()

  const [mode, setMode] = useState(() => (activity?.runningEspecifica ? 'especifica' : 'exploratoria'))

  // Estados 100% separados para cada tipo de búsqueda
  const [exploratoria, setExploratoria] = useState(createDefaultExploratoria)
  const [runningExp, setRunningExp] = useState(false)
  const [stepExp, setStepExp] = useState(null)

  const [especifica, setEspecifica] = useState(createDefaultEspecifica)
  const [filesEsp, setFilesEsp] = useState([])
  const [includeProcessedEsp, setIncludeProcessedEsp] = useState(false)
  const [selectedCompanyKeys, setSelectedCompanyKeys] = useState(() => new Set())
  const [processedNotice, setProcessedNotice] = useState('')
  const [runningEsp, setRunningEsp] = useState(false)
  const [stepEsp, setStepEsp] = useState(null)

  const [resultsTab, setResultsTab] = useState(() => (activity?.runningEspecifica ? 'especifica' : 'exploratoria'))
  const [resultsDateFilters, setResultsDateFilters] = useState({ exploratoria: 'todos', especifica: 'todos' })
  const [followUpSyncing, setFollowUpSyncing] = useState(false)
  const followUpTimers = useRef([])
  const abortControllerRef = useRef(null)
  const externallyFinishedRef = useRef(false)
  const lastFilterSeqRef = useRef(0)

  const handleInspectLiveResults = useCallback(
    ({ tab = null, dateFilter = null } = {}) => {
      const targetTab =
        tab === 'especifica' || tab === 'exploratoria'
          ? tab
          : activity?.runningEspecifica
            ? 'especifica'
            : activity?.runningExploratoria
              ? 'exploratoria'
              : mode
      setResultsTab(targetTab)
      if (dateFilter) {
        setResultsDateFilters((prev) => ({ ...prev, [targetTab]: dateFilter }))
      }
      refreshData?.()
      setTimeout(() => {
        document.getElementById('results-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, 80)
    },
    [activity?.runningEspecifica, activity?.runningExploratoria, mode, refreshData],
  )

  useEffect(() => {
    const cmd = activity?.resultsFilterCommand
    if (!cmd || !cmd.seq || cmd.seq === lastFilterSeqRef.current) return
    lastFilterSeqRef.current = cmd.seq
    const targetTab =
      cmd.tab === 'especifica' || cmd.tab === 'exploratoria'
        ? cmd.tab
        : activity?.runningEspecifica
          ? 'especifica'
          : activity?.runningExploratoria
            ? 'exploratoria'
            : resultsTab
    setResultsTab(targetTab)
    if (cmd.dateFilter) {
      setResultsDateFilters((prev) => ({ ...prev, [targetTab]: cmd.dateFilter }))
    }
    refreshData?.()
    setTimeout(() => {
      document.getElementById('results-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 100)
  }, [activity?.resultsFilterCommand, activity?.runningEspecifica, activity?.runningExploratoria, resultsTab, refreshData])

  useEffect(
    () => () => {
      followUpTimers.current.forEach(clearTimeout)
      abortControllerRef.current?.abort()
    },
    [],
  )

  const registerAbortHandler = activity?.registerAbortHandler
  const registerExternalFinishHandler = activity?.registerExternalFinishHandler

  useEffect(() => {
    if (!registerAbortHandler) return undefined
    return registerAbortHandler(() => {
      externallyFinishedRef.current = false
      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
        abortControllerRef.current = null
      }
      setRunningExp(false)
      setRunningEsp(false)
      setStepExp(null)
      setStepEsp(null)
    })
  }, [registerAbortHandler])

  // Si el polling cada 15s a /webhook/mis-datos detecta completado:* o ejecucion_activa_id === null,
  // libera de inmediato el estado local, lleva la barra al 100% y muestra el aviso final.
  useEffect(() => {
    if (!registerExternalFinishHandler) return undefined
    return registerExternalFinishHandler(({ type, message, entregados }) => {
      externallyFinishedRef.current = true
      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
        abortControllerRef.current = null
      }
      setRunningExp(false)
      setRunningEsp(false)
      if (type === 'especifica') {
        setStepEsp(3)
        setResultsTab('especifica')
        setTimeout(() => setStepEsp(null), 2600)
      } else {
        setStepExp(3)
        setResultsTab('exploratoria')
        setTimeout(() => setStepExp(null), 2600)
      }
      if (message) {
        toast(message, entregados > 0 ? 'success' : 'info')
      }
    })
  }, [registerExternalFinishHandler, toast])

  const scheduleFollowUpRefresh = () => {
    followUpTimers.current.forEach(clearTimeout)
    setFollowUpSyncing(true)
    followUpTimers.current = [
      setTimeout(() => refreshData(), 4000),
      setTimeout(() => refreshData(), 15000),
      setTimeout(() => {
        refreshData()
        setFollowUpSyncing(false)
      }, 35000),
    ]
  }

  const syncImmediateCredits = (res) => {
    const nextCredits = res?.saldo_creditos ?? res?.creditsRemaining ?? res?.usuario?.saldo_creditos
    if (nextCredits !== undefined && nextCredits !== null && Number.isFinite(Number(nextCredits))) {
      updateUser({ saldo_creditos: Number(nextCredits) })
    }
  }

  /**
   * Flujo unificado de finalización: detiene carga, lleva la barra al 100%, calcula el conteo real
   * (revisando `completado:X:Y`, `res.entregados` y los registros de la `id_ejecucion` más reciente),
   * actualiza resultados y saldo de créditos.
   */
  const finalizeSearchSuccess = ({
    searchMode,
    activityId,
    res,
    freshData,
    baselineIds,
    baselineCount,
    baselineLatestExecId = null,
    requestedMeta,
    companiesSent = [],
    setStepFn,
  }) => {
    const rawEstado = String(freshData?.estado_busqueda ?? res?.estado_busqueda ?? '').trim().toLowerCase()
    const parsedCompletion = parseCompletionStatus(rawEstado)
    const freshList =
      searchMode === 'exploratoria' ? freshData?.historial_exploratorio : freshData?.resultados_lista
    const newlyAddedCount = countNewResultRows(freshList, baselineIds, baselineCount)
    const resCount = extractResponseFoundCount(res)
    const preferredExecId = res?.id_ejecucion || res?.ejecucion_id || freshData?.ejecucion_activa_id || null
    const latestExecInfo = getLatestExecutionInfo(freshList, { preferredExecId })
    const latestExecNewCount =
      latestExecInfo.latestExecId &&
      (latestExecInfo.latestExecId !== (baselineLatestExecId || null) ||
        (Boolean(preferredExecId) && latestExecInfo.latestExecId === String(preferredExecId).trim()))
        ? latestExecInfo.latestExecCount
        : 0

    const candidateCounts = [
      parsedCompletion?.entregados,
      resCount,
      latestExecNewCount > 0 ? latestExecNewCount : null,
      newlyAddedCount > 0 ? newlyAddedCount : null,
    ].filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v)))

    const entregados = candidateCounts.length > 0 ? Math.max(...candidateCounts.map(Number)) : 0
    const pedidos = parsedCompletion?.pedidos ?? requestedMeta ?? null
    const completionMsg = buildCompletionMessage({ entregados, pedidos })

    if (searchMode === 'especifica' && companiesSent.length > 0) {
      markCompaniesProcessed?.(companiesSent)
    }

    setStepFn(3)
    setResultsTab(searchMode)
    activity?.completeActivity(activityId, {
      message: completionMsg,
      entregados,
      pedidos,
    })

    if (entregados > 0) {
      scheduleFollowUpRefresh()
      toast(completionMsg, 'success')
      setTimeout(() => document.getElementById('results-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 350)
    } else {
      toast(completionMsg, 'info')
    }
  }

  /**
   * Ejecución unificada con try/catch y validación de respuesta, `estado_busqueda` y resultados
   * tanto para Búsqueda Exploratoria como para Búsqueda Específica.
   */
  const executeSearch = async (searchMode) => {
    if (runningExp || runningEsp || activity?.hasRunning || activity?.isProcessing) {
      toast(`${t('search.activeSearchLock')}. ${t('search.activeSearchLockHint')}`, 'info')
      return
    }
    const isExploratory = searchMode === 'exploratoria'
    setProcessedNotice('')

    const activeForm = isExploratory ? exploratoria : especifica
    const areasCount = Array.isArray(activeForm?.areas) ? activeForm.areas.length : 0
    const levelsCount = Array.isArray(activeForm?.niveles) ? activeForm.niveles.length : 0
    if (areasCount + levelsCount > MAX_SEARCH_SELECTIONS) {
      toast(t('search.selectionsLimitReached'), 'info')
      return
    }

    let companiesToSearch = []
    if (!isExploratory) {
      if (!empresasCliente.length && !filesEsp.length) {
        toast(t('search.toast.noCompanies'), 'error')
        return
      }
      const selectedCompanies =
        selectedCompanyKeys.size > 0 ? empresasCliente.filter((c) => selectedCompanyKeys.has(c.key)) : []
      const basePool = selectedCompanies.length > 0 ? selectedCompanies : empresasCliente

      if (includeProcessedEsp) {
        companiesToSearch = basePool
      } else {
        companiesToSearch = basePool.filter((c) => !isCompanyProcessed(c))
        if (companiesToSearch.length === 0 && !filesEsp.length) {
          const msg =
            selectedCompanies.length > 0
              ? 'Las empresas seleccionadas ya fueron procesadas. Marca la casilla "Incluir empresas ya procesadas" si deseas volver a buscarlas.'
              : 'Todas las empresas cargadas ya están en estado "Procesado". Marca la casilla "Incluir empresas ya procesadas" si deseas volver a buscarlas.'
          setProcessedNotice(msg)
          toast(msg, 'info')
          return
        }
      }
    }

    if ((usuario?.saldo_creditos ?? 0) <= 0) {
      toast(t('search.toast.noCredits'), 'error')
      return
    }

    const setRunning = isExploratory ? setRunningExp : setRunningEsp
    const setStep = isExploratory ? setStepExp : setStepEsp
    const baselineList = Array.isArray(isExploratory ? historialExploratorio : resultadosLista)
      ? isExploratory
        ? historialExploratorio
        : resultadosLista
      : []
    const baselineCount = baselineList.length
    const baselineIds = baselineList
      .map((r) => getRowId(r))
      .filter((id) => id !== null && id !== undefined)
      .map(String)
    const baselineLatestExecId = getLatestExecutionInfo(baselineList).latestExecId

    const requestedNum = isExploratory ? Number(exploratoria?.cantidad) : null
    const requestedMeta =
      isExploratory && Number.isFinite(requestedNum) && requestedNum > 0 && requestedNum < 9999
        ? requestedNum
        : null

    const controller = new AbortController()
    abortControllerRef.current = controller
    externallyFinishedRef.current = false
    let keepBackgroundPolling = false

    setRunning(true)
    const activityId = activity?.startActivity(searchMode, {
      baselineCount,
      baselineIds,
      baselineLatestExecId,
      baselineCredits: usuario?.saldo_creditos,
      requestedMeta,
    })

    try {
      const payload = isExploratory
        ? buildExploratoriaPayload({ usuario, lang, exploratoria })
        : buildEspecificaPayload({
            usuario,
            lang,
            especifica,
            companies: companiesToSearch,
            files: filesEsp,
            includeProcessed: includeProcessedEsp,
          })

      const res = await runSearch(searchMode, payload, {
        onStep: setStep,
        signal: controller.signal,
      })

      if (controller.signal.aborted || externallyFinishedRef.current) return

      syncImmediateCredits(res)

      const resStatus = String(res?.status ?? res?.estado ?? '').trim().toLowerCase()
      const resEstadoBusqueda = String(res?.estado_busqueda ?? '').trim().toLowerCase()
      const resHasExplicitEntregados =
        res?.entregados !== undefined && res?.entregados !== null && Number.isFinite(Number(res.entregados))
      const isDirectCompleted =
        res?.ok === true &&
        (resStatus === 'completed' ||
          resStatus === 'completado' ||
          resEstadoBusqueda.startsWith('completado') ||
          resEstadoBusqueda.startsWith('completed') ||
          resHasExplicitEntregados)

      // Apenas responde el webhook, consultamos /webhook/mis-datos para obtener estado_busqueda, créditos y la id_ejecucion más reciente
      const refreshPromise = refreshData().catch(() => null)
      const freshData = isDirectCompleted
        ? await Promise.race([refreshPromise, new Promise((resolve) => setTimeout(() => resolve(null), 6000))])
        : await refreshPromise
      if (controller.signal.aborted || externallyFinishedRef.current) return

      const dbEstado = String(freshData?.estado_busqueda ?? res?.estado_busqueda ?? '')
        .trim()
        .toLowerCase()
      const dbStillProcessing = dbEstado.startsWith('procesando') || Boolean(freshData?.ejecucion_activa_id)
      const dbIsCompleted =
        dbEstado.startsWith('completado') ||
        dbEstado.startsWith('completed') ||
        (Boolean(freshData?.has_ejecucion_activa_field) && !freshData?.ejecucion_activa_id && !dbEstado.startsWith('procesando'))

      if (dbEstado === 'cancelado' || dbEstado === 'cancelada' || dbEstado === 'cancelled') {
        return
      }
      if (!isDirectCompleted && (dbEstado === 'error' || dbEstado.startsWith('error:'))) {
        throw new Error(SEARCH_ERROR_ALERT_MSG)
      }

      // Si el webhook respondió de forma asíncrona pero Postgres aún está en `procesando` (o ejecucion_activa_id activo),
      // mantenemos el polling cada 15s a /webhook/mis-datos para actualizar la tabla y el conteo en vivo hasta el cierre real.
      if (!isDirectCompleted && dbStillProcessing && !dbIsCompleted) {
        keepBackgroundPolling = true
        return
      }

      setRunning(false)
      finalizeSearchSuccess({
        searchMode,
        activityId,
        res,
        freshData,
        baselineIds,
        baselineCount,
        baselineLatestExecId,
        requestedMeta,
        companiesSent: companiesToSearch,
        setStepFn: setStep,
      })
    } catch (err) {
      if (externallyFinishedRef.current) {
        return
      }
      setStep(null)
      if (err?.code === 'cancelled' || controller.signal.aborted) {
        return
      }
      // Validar estado real en BD (estado_busqueda, ejecucion_activa_id y resultados) antes de reportar error
      const freshData = await refreshData().catch(() => null)
      if (externallyFinishedRef.current) {
        return
      }
      const dbEstado = String(freshData?.estado_busqueda ?? '').trim().toLowerCase()
      const dbClearedExecution =
        Boolean(freshData?.has_ejecucion_activa_field) &&
        !freshData?.ejecucion_activa_id &&
        !dbEstado.startsWith('procesando')

      if (dbEstado === 'cancelado' || dbEstado === 'cancelada' || dbEstado === 'cancelled') {
        return
      }

      if (dbEstado.startsWith('completado') || dbEstado.startsWith('completed') || dbClearedExecution) {
        setRunning(false)
        finalizeSearchSuccess({
          searchMode,
          activityId,
          res: null,
          freshData,
          baselineIds,
          baselineCount,
          baselineLatestExecId,
          requestedMeta,
          companiesSent: companiesToSearch,
          setStepFn: setStep,
        })
      } else {
        const outcome = activity?.handleSearchError?.(activityId, err, {
          suppressStaleEstado: dbEstado || null,
          type: searchMode,
        })
        const visibleMsg = outcome?.message || err?.message || SEARCH_ERROR_ALERT_MSG
        toast(visibleMsg, 'error')
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null
      }
      setRunning(false)
      if (!keepBackgroundPolling) {
        setTimeout(() => setStep(null), 2600)
      }
    }
  }

  const startExploratoria = () => executeSearch('exploratoria')
  const startEspecifica = () => executeSearch('especifica')

  const handleCancelSearch = useCallback(async () => {
    const activeType = activity?.runningEspecifica
      ? 'especifica'
      : activity?.runningExploratoria
        ? 'exploratoria'
        : mode
    const res = await activity?.cancelActiveSearch?.({ type: activeType })
    toast(res?.message || SEARCH_CANCELLED_MSG, 'info')
  }, [activity, mode, toast])

  const isExp = mode === 'exploratoria'
  const hasActiveSpecific = Boolean(activity?.activeActivities?.some((a) => a.type === 'especifica'))
  const hasActiveExploratoria = Boolean(activity?.activeActivities?.some((a) => a.type === 'exploratoria'))
  const bgRunningExp = hasActiveExploratoria || (Boolean(activity?.isProcessing) && !hasActiveSpecific)
  const bgRunningEsp = hasActiveSpecific
  const isRunningExp = runningExp || bgRunningExp
  const isRunningEsp = runningEsp || bgRunningEsp
  const anyRunning = isRunningExp || isRunningEsp
  const step = isExp ? (stepExp ?? (bgRunningExp ? 1 : null)) : (stepEsp ?? (bgRunningEsp ? 1 : null))
  const CtaIcon = anyRunning ? Loader2 : Rocket

  /**
   * Tope visual en tiempo real en la tabla durante el polling activo (`procesando:N`):
   * Si por algún motivo llegan más de N registros nuevos en la ejecución actual,
   * muestra como máximo N filas nuevas en pantalla para que el usuario nunca vea números inconsistentes.
   */
  const cappedHistorialExploratorio = useMemo(() => {
    const rawList = Array.isArray(historialExploratorio) ? historialExploratorio : []
    const isProcessingExp = Boolean(activity?.isProcessing)
    const expAct = activity?.runningExploratoria
    const limitN = activity?.reservationMeta ?? expAct?.metaSolicitada ?? null

    if (!isProcessingExp || !limitN || limitN <= 0) {
      return rawList
    }

    const baselineCount = expAct?.baselineCount ?? rawList.length
    const maxTotalAllowed = baselineCount + limitN
    if (rawList.length <= maxTotalAllowed) {
      return rawList
    }

    const baseIdSet = new Set((expAct?.baselineIds || []).map(String))
    if (baseIdSet.size > 0) {
      let newShown = 0
      const result = []
      for (const row of rawList) {
        const rid = getRowId(row)
        const isExisting = rid !== null && rid !== undefined && baseIdSet.has(String(rid))
        if (isExisting) {
          result.push(row)
        } else if (newShown < limitN) {
          newShown += 1
          result.push(row)
        }
      }
      return result
    }

    // Respaldo si las filas no traen ID único: limitar el exceso a exactamente baselineCount + N
    const excess = rawList.length - maxTotalAllowed
    return rawList.slice(excess)
  }, [historialExploratorio, activity?.isProcessing, activity?.runningExploratoria, activity?.reservationMeta])

  const exploratoriaCount = cappedHistorialExploratorio.length
  const especificaCount = Array.isArray(resultadosLista) ? resultadosLista.length : 0

  // Saldo visible directamente desde `saldo_creditos` de la base de datos sin restas manuales en el navegador
  const displayCredits = Number(usuario?.saldo_creditos ?? 0)
  const reservedMeta = activity?.isProcessing ? activity?.reservationMeta : null
  const creditsHint =
    reservedMeta && reservedMeta > 0
      ? `Reservando hasta ${reservedMeta} créditos — solo se descuentan los entregados al finalizar`
      : t('dash.statCreditsHint')

  const completionMessage = !anyRunning ? activity?.completionMessage || null : null
  const errorMessage = !anyRunning ? activity?.errorMessage || null : null
  const cancelledMessage = !anyRunning ? activity?.cancelledMessage || null : null

  const showSyncNotice = useMemo(() => {
    if (anyRunning || errorMessage || cancelledMessage) return false
    const isCompleted = Boolean(completionMessage || activity?.completionInfo?.isCompleted)
    if (!isCompleted) return false
    if (followUpSyncing || activity?.hasIncompleteRecords) return true

    const expectedDelivered = Number(activity?.completionInfo?.entregados ?? 0)
    if (!Number.isFinite(expectedDelivered) || expectedDelivered <= 0) return false

    const activeList = resultsTab === 'especifica' ? resultadosLista : cappedHistorialExploratorio
    if (!Array.isArray(activeList) || activeList.length < expectedDelivered) return true

    // Comprobar si la ejecución más reciente (id_ejecucion) aún tiene menos filas que `entregados`
    let bestExecId = null
    let bestTs = -1
    const execCounts = new Map()
    for (const r of activeList) {
      const eid = String(r?.id_ejecucion ?? r?.ejecucion_id ?? r?.execution_id ?? '').trim()
      if (!eid) continue
      execCounts.set(eid, (execCounts.get(eid) || 0) + 1)
      const m = eid.match(/exec_(?:esp_)?(\d{10,16})/i) || eid.match(/(\d{10,16})/)
      const ts = m ? Number(m[1]) : 0
      if (ts >= bestTs) {
        bestTs = ts
        bestExecId = eid
      }
    }
    if (bestExecId) {
      const latestExecCount = execCounts.get(bestExecId) || 0
      if (latestExecCount > 0 && latestExecCount < expectedDelivered) return true
    }
    return false
  }, [
    anyRunning,
    errorMessage,
    cancelledMessage,
    completionMessage,
    activity?.completionInfo?.isCompleted,
    activity?.completionInfo?.entregados,
    activity?.hasIncompleteRecords,
    followUpSyncing,
    resultsTab,
    resultadosLista,
    cappedHistorialExploratorio,
  ])

  return (
    <div className="space-y-6">
      {/* Tarjetas superiores con conteos reales independientes y saldo directo de BD */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 animate-fade-up">
        <StatCard
          tone="navy"
          icon={Coins}
          label={t('dash.statCredits')}
          value={displayCredits.toLocaleString(locale)}
          hint={creditsHint}
        />
        <StatCard
          icon={Compass}
          label={t('dash.statExploratory')}
          value={exploratoriaCount.toLocaleString(locale)}
          hint={t('dash.statExploratoryHint')}
        />
        <StatCard
          icon={Target}
          label={t('dash.statSpecific')}
          value={especificaCount.toLocaleString(locale)}
          hint={t('dash.statSpecificHint')}
        />
      </div>

      <section className="card p-5 sm:p-8 animate-pop">
        {/* 1. Tipo de búsqueda */}
        <p className="eyebrow">{t('search.step1')}</p>
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          {['exploratoria', 'especifica'].map((id) => {
            const Icon = MODE_ICONS[id]
            const on = mode === id
            return (
              <button
                key={id}
                id={`mode-${id}`}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setMode(id)
                  setProcessedNotice('')
                }}
                className={`flex items-start gap-3.5 rounded-2xl border p-4 text-left transition cursor-pointer ${
                  on ? 'border-electric bg-electric-50 ring-4 ring-electric/10' : 'border-line bg-surface hover:border-electric/30'
                }`}
              >
                <span className={`mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl ${on ? 'bg-electric text-white' : 'bg-mist text-ink'}`}>
                  <Icon className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-ink">{t(`search.modes.${id}.title`)}</span>
                  <span className="mt-1 block text-xs leading-relaxed text-muted">{t(`search.modes.${id}.desc`)}</span>
                </span>
                {on && <Check className="h-4.5 w-4.5 shrink-0 text-electric" />}
              </button>
            )
          })}
        </div>

        {/* 2. Formularios independientes */}
        <div className="mt-8 border-t border-line pt-8">
          {isExp ? (
            <div key="form-exploratoria" className="animate-pop">
              <ExploratoriaForm value={exploratoria} onChange={setExploratoria} />
            </div>
          ) : (
            <div key="form-especifica" className="animate-pop">
              <EspecificaForm
                value={especifica}
                onChange={setEspecifica}
                companies={empresasCliente}
                files={filesEsp}
                onFiles={setFilesEsp}
                onAddCompanies={addCompanies}
                onDeleteCompanies={deleteCompanies}
                savingCompanies={savingCompanies}
                selectedCompanyKeys={selectedCompanyKeys}
                onSelectedCompanyKeysChange={(updater) => {
                  setSelectedCompanyKeys(updater)
                  setProcessedNotice('')
                }}
              />
            </div>
          )}
        </div>

        {/* 3. Acción */}
        <div className="mt-8 flex flex-col gap-3 border-t border-line pt-6 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          {!isExp ? (
            <label
              htmlFor="include-processed-companies"
              className="inline-flex items-center gap-2.5 rounded-xl border border-line bg-mist/60 px-3.5 py-2.5 text-xs font-medium text-ink transition hover:border-electric/40 cursor-pointer select-none"
            >
              <input
                id="include-processed-companies"
                type="checkbox"
                checked={includeProcessedEsp}
                onChange={(e) => {
                  setIncludeProcessedEsp(e.target.checked)
                  if (e.target.checked) setProcessedNotice('')
                }}
                disabled={anyRunning}
                className="h-4 w-4 rounded border-line accent-electric cursor-pointer"
              />
              <span>Incluir empresas ya procesadas</span>
            </label>
          ) : (
            <div />
          )}

          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            {anyRunning && (
              <button
                type="button"
                id="cancel-search-btn"
                onClick={handleCancelSearch}
                disabled={activity?.cancelling}
                className="btn w-full border border-red-500/35 bg-red-500/10 py-3.5 text-sm font-semibold text-red-600 hover:bg-red-500/20 disabled:opacity-50 dark:text-red-300 sm:w-auto sm:px-5"
              >
                {activity?.cancelling ? <Loader2 className="h-4 w-4 animate-spin" /> : <XCircle className="h-4 w-4" />}
                {activity?.cancelling ? 'Cancelando…' : 'Cancelar búsqueda'}
              </button>
            )}

            <button
              type="button"
              id="start-search"
              onClick={isExp ? startExploratoria : startEspecifica}
              disabled={anyRunning}
              title={anyRunning ? t('search.activeSearchLock') : undefined}
              className="btn btn-accent w-full py-4 text-[15px] disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto sm:px-8"
            >
              <CtaIcon className={`h-5 w-5 ${anyRunning ? 'animate-spin' : ''}`} />
              {anyRunning ? t('search.activeSearchLock') : t(`search.modes.${mode}.cta`)}
            </button>
          </div>
        </div>

        {anyRunning && (
          <div
            id="active-search-lock-notice"
            className="mt-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-800 dark:text-emerald-200 animate-pop"
            role="status"
          >
            <span className="flex items-center gap-2 font-semibold">
              <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500" />
              <span>{t('search.activeSearchLock')}</span>
            </span>
            <span className="text-[11px] opacity-90">{t('search.activeSearchLockHint')}</span>
          </div>
        )}

        {processedNotice && !isExp && !includeProcessedEsp && (
          <div
            id="processed-companies-warning"
            className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-700 dark:text-amber-300 animate-pop"
            role="status"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            <span>{processedNotice}</span>
          </div>
        )}

        {(anyRunning || step !== null || Boolean(completionMessage) || Boolean(errorMessage) || Boolean(cancelledMessage)) && (
          <ExecutionProgress
            step={step ?? (completionMessage ? 3 : null)}
            running={anyRunning}
            liveActivity={activity?.activeActivities?.find((a) => a.type === mode) || activity?.activeActivities?.[0] || null}
            completionMessage={completionMessage}
            completedFoundCount={activity?.completionInfo?.entregados ?? null}
            errorMessage={errorMessage}
            cancelledMessage={cancelledMessage}
            cancelling={activity?.cancelling}
            showSyncNotice={showSyncNotice}
            onRefresh={refreshData}
            onRetry={isExp ? startExploratoria : startEspecifica}
            onCancel={handleCancelSearch}
            onInspectResults={handleInspectLiveResults}
          />
        )}
      </section>

      <ResultsPanel
        historialExploratorio={cappedHistorialExploratorio}
        resultadosLista={resultadosLista}
        tab={resultsTab}
        onTab={setResultsTab}
        dateFilter={resultsDateFilters[resultsTab] || 'todos'}
        onDateFilterChange={(val) =>
          setResultsDateFilters((prev) => ({
            ...prev,
            [resultsTab]: val,
          }))
        }
        isLiveRunning={resultsTab === 'especifica' ? isRunningEsp : isRunningExp}
        removeRows={removeRows}
        showSyncNotice={showSyncNotice}
        onRefresh={refreshData}
      />
    </div>
  )
}
