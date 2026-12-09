import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Coins, Compass, Globe2, Loader2, Rocket, Target } from 'lucide-react'
import { createDefaultEspecifica, createDefaultExploratoria } from '../../config/searchOptions'
import { buildCompletionMessage, parseCompletionStatus, SEARCH_ERROR_ALERT_MSG, useActivity } from '../../context/ActivityContext'
import { useAuth } from '../../context/AuthContext'
import { usePreferences } from '../../context/PreferencesContext'
import { useToast } from '../../components/ui/Toast'
import StatCard from '../../components/ui/StatCard'
import { getRowId } from '../../utils/tableColumns'
import ExploratoriaForm from './ExploratoriaForm'
import EspecificaForm from './EspecificaForm'
import ExecutionProgress from './ExecutionProgress'
import ResultsPanel from './ResultsPanel'
import { buildEspecificaPayload, buildExploratoriaPayload, runSearch } from './searchRunner'

const MODE_ICONS = { exploratoria: Globe2, especifica: Target }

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
 * Al finalizar cualquier búsqueda (exitosa, sin coincidencias o con error/corte), valida respuesta,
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

  const [mode, setMode] = useState('exploratoria')

  // Estados 100% separados para cada tipo de búsqueda
  const [exploratoria, setExploratoria] = useState(createDefaultExploratoria)
  const [runningExp, setRunningExp] = useState(false)
  const [stepExp, setStepExp] = useState(null)

  const [especifica, setEspecifica] = useState(createDefaultEspecifica)
  const [filesEsp, setFilesEsp] = useState([])
  const [runningEsp, setRunningEsp] = useState(false)
  const [stepEsp, setStepEsp] = useState(null)

  const [resultsTab, setResultsTab] = useState('exploratoria')
  const [followUpSyncing, setFollowUpSyncing] = useState(false)
  const followUpTimers = useRef([])

  useEffect(
    () => () => {
      followUpTimers.current.forEach(clearTimeout)
    },
    [],
  )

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
   * Flujo unificado de finalización: detiene carga, muestra mensaje claro (contactos encontrados o
   * sin coincidencias válidas), actualiza resultados y saldo de créditos.
   */
  const finalizeSearchSuccess = ({
    searchMode,
    activityId,
    res,
    freshData,
    baselineIds,
    baselineCount,
    requestedMeta,
    setStepFn,
  }) => {
    const rawEstado = String(freshData?.estado_busqueda ?? res?.estado_busqueda ?? '').trim().toLowerCase()
    const parsedCompletion = parseCompletionStatus(rawEstado)
    const freshList =
      searchMode === 'exploratoria' ? freshData?.historial_exploratorio : freshData?.resultados_lista
    const newlyAddedCount = countNewResultRows(freshList, baselineIds, baselineCount)
    const resCount = extractResponseFoundCount(res)

    const entregados =
      parsedCompletion?.entregados !== null && parsedCompletion?.entregados !== undefined
        ? parsedCompletion.entregados
        : resCount !== null
          ? resCount
          : newlyAddedCount
    const pedidos = parsedCompletion?.pedidos ?? requestedMeta ?? null
    const completionMsg = parsedCompletion?.message || buildCompletionMessage({ entregados, pedidos })

    if (searchMode === 'especifica') {
      markCompaniesProcessed?.(empresasCliente)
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
    const isExploratory = searchMode === 'exploratoria'

    if (!isExploratory && !empresasCliente.length && !filesEsp.length) {
      toast(t('search.toast.noCompanies'), 'error')
      return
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

    const requestedNum = isExploratory ? Number(exploratoria?.cantidad) : null
    const requestedMeta =
      isExploratory && Number.isFinite(requestedNum) && requestedNum > 0 && requestedNum < 9999
        ? requestedNum
        : null

    setRunning(true)
    const activityId = activity?.startActivity(searchMode, {
      baselineCount,
      baselineIds,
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
            companies: empresasCliente,
            files: filesEsp,
          })

      const res = await runSearch(searchMode, payload, { onStep: setStep })
      syncImmediateCredits(res)

      const freshData = await refreshData().catch(() => null)
      const dbEstado = String(freshData?.estado_busqueda ?? res?.estado_busqueda ?? '')
        .trim()
        .toLowerCase()

      if (dbEstado === 'error' || dbEstado.startsWith('error:')) {
        throw new Error(SEARCH_ERROR_ALERT_MSG)
      }

      finalizeSearchSuccess({
        searchMode,
        activityId,
        res,
        freshData,
        baselineIds,
        baselineCount,
        requestedMeta,
        setStepFn: setStep,
      })
    } catch (err) {
      setStep(null)
      // Validar estado real en BD (estado_busqueda y resultados_lista / historial_exploratorio) antes de reportar error
      const freshData = await refreshData().catch(() => null)
      const dbEstado = String(freshData?.estado_busqueda ?? '').trim().toLowerCase()

      if (dbEstado.startsWith('completado')) {
        finalizeSearchSuccess({
          searchMode,
          activityId,
          res: null,
          freshData,
          baselineIds,
          baselineCount,
          requestedMeta,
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
      setRunning(false)
      setTimeout(() => setStep(null), 2600)
    }
  }

  const startExploratoria = () => executeSearch('exploratoria')
  const startEspecifica = () => executeSearch('especifica')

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

  const showSyncNotice = useMemo(() => {
    if (anyRunning || errorMessage) return false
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
                onClick={() => setMode(id)}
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
              />
            </div>
          )}
        </div>

        {/* 3. Acción */}
        <div className="mt-8 flex flex-col gap-3 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-end">
          <button
            type="button"
            id="start-search"
            onClick={isExp ? startExploratoria : startEspecifica}
            disabled={anyRunning}
            className="btn btn-accent w-full py-4 text-[15px] sm:w-auto sm:px-8"
          >
            <CtaIcon className={`h-5 w-5 ${anyRunning ? 'animate-spin' : ''}`} />
            {t(`search.modes.${mode}.cta`)}
          </button>
        </div>

        {(anyRunning || step !== null || Boolean(completionMessage) || Boolean(errorMessage)) && (
          <ExecutionProgress
            step={step ?? (completionMessage ? 3 : null)}
            running={anyRunning}
            liveActivity={activity?.activeActivities?.find((a) => a.type === mode) || activity?.activeActivities?.[0] || null}
            completionMessage={completionMessage}
            completedFoundCount={activity?.completionInfo?.entregados ?? null}
            errorMessage={errorMessage}
            showSyncNotice={showSyncNotice}
            onRefresh={refreshData}
            onRetry={isExp ? startExploratoria : startEspecifica}
          />
        )}
      </section>

      <ResultsPanel
        historialExploratorio={cappedHistorialExploratorio}
        resultadosLista={resultadosLista}
        tab={resultsTab}
        onTab={setResultsTab}
        removeRows={removeRows}
        showSyncNotice={showSyncNotice}
        onRefresh={refreshData}
      />
    </div>
  )
}
