import { AlertTriangle, ArrowDown, CheckCircle2, Coins, Filter, Info, Loader2, RefreshCw, RotateCcw, Sparkles, XCircle } from 'lucide-react'
import { usePreferences } from '../../context/PreferencesContext'

/** Barra de progreso y aviso de procesamiento en tiempo real mientras corre la búsqueda. step: 0..3 */
export default function ExecutionProgress({
  step,
  running = false,
  liveActivity = null,
  completionMessage = null,
  completedFoundCount = null,
  errorMessage = null,
  cancelledMessage = null,
  cancelling = false,
  showSyncNotice = false,
  onRefresh,
  onRetry,
  onCancel,
  onInspectResults,
}) {
  const { t } = usePreferences()
  const steps = t('search.progress')
  const safeStep = step === null || step === undefined ? 0 : step
  const hasError = !running && Boolean(errorMessage)
  const isCancelled = !running && !hasError && Boolean(cancelledMessage)
  const done = !running && !hasError && !isCancelled && (safeStep >= steps.length - 1 || Boolean(completionMessage))
  const zeroMatches = done && completedFoundCount === 0
  const rawNuevos = liveActivity?.registrosNuevos ?? 0
  const meta = liveActivity?.metaSolicitada
  const hasLiveMeta = Boolean(meta && meta > 0)
  const nuevos = hasLiveMeta ? Math.min(rawNuevos, meta) : rawNuevos
  const pct = hasLiveMeta && !done ? Math.min(99, Math.round((nuevos / meta) * 100)) : Math.round(((safeStep + 1) / steps.length) * 100)

  const liveCountBadge =
    nuevos > 0
      ? `${nuevos} ${nuevos === 1 ? 'prospecto encontrado' : 'prospectos encontrados'}...`
      : hasLiveMeta
        ? `0 de ${meta} prospectos encontrados...`
        : null

  const finalDoneText = completionMessage || liveActivity?.completionMessage || 'Búsqueda finalizada'

  if (hasError) {
    return (
      <div
        id="search-error-alert"
        className="mt-6 flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-red-500/35 bg-red-500/10 p-4 sm:p-5 animate-pop"
        role="alert"
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-500" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-red-600 dark:text-red-300">
              No se pudo completar la búsqueda
            </p>
            <p className="mt-1 text-xs leading-relaxed text-red-600/90 dark:text-red-200/90">
              {errorMessage}
            </p>
          </div>
        </div>
        {onRetry && (
          <button
            type="button"
            id="search-retry-btn"
            onClick={() => onRetry()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/15 px-3 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-500/25 dark:text-red-200 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Intentar nuevamente
          </button>
        )}
      </div>
    )
  }

  if (isCancelled) {
    return (
      <div
        id="search-cancelled-alert"
        className="mt-6 flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 sm:p-5 animate-pop"
        role="status"
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-amber-700 dark:text-amber-300">
              Búsqueda cancelada
            </p>
            <p className="mt-1 text-xs leading-relaxed text-amber-700/90 dark:text-amber-200/90">
              {cancelledMessage}
            </p>
          </div>
        </div>
        {onRetry && (
          <button
            type="button"
            id="search-retry-cancelled-btn"
            onClick={() => onRetry()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-700 transition hover:bg-amber-500/25 dark:text-amber-200 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Buscar nuevamente
          </button>
        )}
      </div>
    )
  }

  return (
    <div
      className={`mt-6 rounded-2xl border p-4 sm:p-5 animate-pop ${
        zeroMatches ? 'border-amber-500/30 bg-amber-500/10' : 'border-electric/30 bg-electric-50'
      }`}
      role="status"
      aria-live="polite"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3 text-xs">
        <span className="flex flex-wrap items-center gap-2 font-semibold text-ink">
          {done ? (
            <>
              {zeroMatches ? (
                <Info className="h-4 w-4 shrink-0 text-amber-500" />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
              )}
              <span>{finalDoneText}</span>
            </>
          ) : (
            <>
              <span className="relative flex h-2.5 w-2.5 shrink-0">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-80" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
              </span>
              <span>
                Búsqueda en curso
                {liveActivity?.type === 'especifica'
                  ? ' (Específica)'
                  : liveActivity?.type === 'exploratoria'
                    ? ' (Exploratoria)'
                    : ''}{' '}
                · Verificando prospectos...
              </span>
              {liveCountBadge && (
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-600 dark:text-emerald-300">
                  {liveCountBadge}
                </span>
              )}
            </>
          )}
        </span>
        <div className="flex items-center gap-2.5">
          {!done && onCancel && (
            <button
              type="button"
              id="progress-cancel-search-btn"
              onClick={() => onCancel()}
              disabled={cancelling}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 py-1 text-[11px] font-semibold text-red-600 transition hover:bg-red-500/20 disabled:opacity-50 dark:text-red-300 cursor-pointer"
            >
              {cancelling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
              {cancelling ? 'Cancelando…' : 'Cancelar'}
            </button>
          )}
          <span className="font-mono text-muted">{done ? '100%' : `${pct}%`}</span>
        </div>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-line">
        <div
          className={`h-full rounded-full transition-all duration-500 ${
            zeroMatches ? 'bg-amber-500/75' : 'bg-gradient-to-r from-electric to-navy-700'
          }`}
          style={{ width: `${done ? 100 : pct}%` }}
        />
      </div>
      {hasLiveMeta && !done && (
        <p
          id="progress-credit-reservation"
          className="mt-2.5 flex items-center gap-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300"
        >
          <Coins className="h-3.5 w-3.5 shrink-0 text-amber-500" />
          <span>Reservando hasta {meta} créditos — solo se descuentan los entregados al finalizar</span>
        </p>
      )}
      {!done && (
        <div className="mt-3.5 space-y-2.5 rounded-xl border border-electric/20 bg-surface/85 px-3.5 py-3 text-xs leading-relaxed text-ink-soft">
          <div className="flex items-start gap-2.5">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 animate-pulse text-electric" />
            <p>{t('search.processingBanner')}</p>
          </div>
          {(onInspectResults || onRefresh) && (
            <div className="flex flex-wrap items-center gap-2 pl-6">
              {onInspectResults && (
                <>
                  <button
                    type="button"
                    id="progress-view-live-list-btn"
                    onClick={() => onInspectResults({ dateFilter: null })}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-electric/30 bg-electric/10 px-2.5 py-1 text-[11px] font-semibold text-electric transition hover:bg-electric/20 cursor-pointer"
                  >
                    <ArrowDown className="h-3 w-3" />
                    Ver lista en vivo
                  </button>
                  <button
                    type="button"
                    id="progress-filter-recent-btn"
                    onClick={() => onInspectResults({ dateFilter: 'ejecucion_reciente' })}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-mist/70 px-2.5 py-1 text-[11px] font-semibold text-ink transition hover:border-electric hover:text-electric cursor-pointer"
                  >
                    <Filter className="h-3 w-3 text-electric" />
                    Ejecución reciente
                  </button>
                  <button
                    type="button"
                    id="progress-filter-today-btn"
                    onClick={() => onInspectResults({ dateFilter: 'hoy' })}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-mist/70 px-2.5 py-1 text-[11px] font-semibold text-ink transition hover:border-electric hover:text-electric cursor-pointer"
                  >
                    <Filter className="h-3 w-3 text-electric" />
                    Solo hoy
                  </button>
                </>
              )}
              {onRefresh && (
                <button
                  type="button"
                  id="progress-refresh-live-btn"
                  onClick={() => onRefresh()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-muted transition hover:border-electric hover:text-electric cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" />
                  Actualizar ahora
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {done && showSyncNotice && (
        <div
          id="search-sync-notice"
          className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-line bg-surface/80 px-3.5 py-2.5 text-xs text-muted"
        >
          <span className="flex items-start gap-2 leading-relaxed">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-electric" />
            <span>{t('search.syncPendingBanner')}</span>
          </span>
          {onRefresh && (
            <button
              type="button"
              onClick={() => onRefresh()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-mist/60 px-2.5 py-1 text-[11px] font-semibold text-electric transition hover:border-electric hover:bg-electric-50 cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" />
              {t('dash.refresh')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
