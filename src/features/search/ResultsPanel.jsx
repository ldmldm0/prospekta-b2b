import { useState } from 'react'
import { Compass, Info, RefreshCw, Target } from 'lucide-react'
import DataTable from '../../components/ui/DataTable'
import { useAuth } from '../../context/AuthContext'
import { usePreferences } from '../../context/PreferencesContext'
import { useToast } from '../../components/ui/Toast'
import { resultsApi } from '../../services/api'

const TAB_TO_TABLE = {
  exploratoria: 'historial_exploratorio',
  especifica: 'resultados_lista',
}

/**
 * Resultados en dos pestañas independientes (Exploratoria / Específica),
 * cada una con buscador interno, exportación CSV/Excel y eliminación (soft delete).
 */
export default function ResultsPanel({
  historialExploratorio = [],
  resultadosLista = [],
  tab,
  onTab,
  dateFilter = 'todos',
  onDateFilterChange,
  isLiveRunning = false,
  removeRows,
  showSyncNotice = false,
  onRefresh,
}) {
  const { usuario } = useAuth()
  const { t, lang, locale } = usePreferences()
  const toast = useToast()
  const [filterStats, setFilterStats] = useState({ filtered: 0, total: 0, active: false })

  const rowsByTab = {
    exploratoria: historialExploratorio,
    especifica: resultadosLista,
  }
  const rows = rowsByTab[tab] || []
  const tabla = TAB_TO_TABLE[tab]

  const tabs = [
    { id: 'exploratoria', label: t('search.results.tabExploratoria'), icon: Compass },
    { id: 'especifica', label: t('search.results.tabEspecifica'), icon: Target },
  ]

  const handleDelete = async (ids) => {
    try {
      await resultsApi.ocultar(usuario.id_cliente, tabla, ids)
      removeRows(tabla, ids)
      toast(t('search.toast.deleted', { n: ids.length }))
    } catch (err) {
      toast(err.message || t('search.toast.deleteError'), 'error')
      throw err
    }
  }

  const isFilteredView = filterStats.active && filterStats.total === rows.length
  const badgeText = isFilteredView
    ? lang === 'en'
      ? `${filterStats.filtered.toLocaleString(locale)} of ${rows.length.toLocaleString(locale)} records`
      : `${filterStats.filtered.toLocaleString(locale)} de ${rows.length.toLocaleString(locale)} registros`
    : t('search.results.count', { n: rows.length.toLocaleString(locale) })

  return (
    <section id="results-panel" className="card overflow-hidden scroll-mt-32">
      {/* Pestañas */}
      <div className="flex gap-1 overflow-x-auto border-b border-line bg-mist/50 p-1.5" role="tablist">
        {tabs.map(({ id, label, icon: Icon }) => {
          const on = tab === id
          return (
            <button
              key={id}
              id={`results-tab-${id}`}
              role="tab"
              aria-selected={on}
              type="button"
              onClick={() => onTab(id)}
              className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition cursor-pointer sm:px-4 ${
                on ? 'bg-surface text-ink shadow-card' : 'text-muted hover:text-ink'
              }`}
            >
              <Icon className={`h-4 w-4 ${on ? 'text-electric' : ''}`} />
              <span className="whitespace-nowrap">{label}</span>
              <span className={`rounded-full px-2 py-0.5 font-mono text-[10px] ${on ? 'bg-electric text-white' : 'bg-line/60 text-muted'}`}>
                {rowsByTab[id].length}
              </span>
            </button>
          )
        })}
      </div>

      {/* Encabezado de la pestaña */}
      <div className="flex flex-col gap-2 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-lg font-bold">{tabs.find((x) => x.id === tab).label}</h3>
            <span id="results-dynamic-badge" className="rounded-full bg-electric-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-electric">
              {badgeText}
            </span>
            {isLiveRunning && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-300">
                <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                Actualizando en vivo…
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-muted">{t('search.results.subtitle')}</p>
        </div>
      </div>

      {isLiveRunning && (
        <div
          id="results-live-hint"
          className="mx-5 mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-2.5 text-xs text-ink-soft sm:mx-6"
          role="status"
        >
          <span className="flex items-start gap-2 leading-relaxed">
            <span className="mt-1.5 h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500" />
            <span>
              La búsqueda sigue en curso y los nuevos prospectos aparecen aquí conforme se verifican. Usa{' '}
              <button
                type="button"
                onClick={() => onDateFilterChange?.('ejecucion_reciente')}
                className="font-semibold text-electric underline decoration-electric/40 underline-offset-2 hover:text-navy dark:hover:text-white cursor-pointer"
              >
                Ejecución reciente
              </button>{' '}
              o{' '}
              <button
                type="button"
                onClick={() => onDateFilterChange?.('hoy')}
                className="font-semibold text-electric underline decoration-electric/40 underline-offset-2 hover:text-navy dark:hover:text-white cursor-pointer"
              >
                Solo hoy
              </button>{' '}
              para enfocarte en los recién cargados.
            </span>
          </span>
          {onRefresh && (
            <button
              type="button"
              onClick={() => onRefresh()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-electric transition hover:border-electric hover:bg-electric-50 cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" />
              {t('dash.refresh')}
            </button>
          )}
        </div>
      )}

      {showSyncNotice && (
        <div
          id="results-sync-banner"
          className="mx-5 mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-line bg-mist/70 px-3.5 py-2.5 text-xs text-muted sm:mx-6"
          role="status"
        >
          <span className="flex items-start gap-2 leading-relaxed">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-electric" />
            <span>{t('search.syncPendingBanner')}</span>
          </span>
          {onRefresh && (
            <button
              type="button"
              onClick={() => onRefresh()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-electric transition hover:border-electric hover:bg-electric-50 cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" />
              {t('dash.refresh')}
            </button>
          )}
        </div>
      )}

      <DataTable
        key={tab}
        rows={rows}
        exportPrefix={`prospekta_${tabla}`}
        selectable
        onDeleteIds={handleDelete}
        showNewsSoon
        enableResultFilters
        useProspectExportSchema
        dateFilterValue={dateFilter}
        onDateFilterChange={onDateFilterChange}
        onFilterCountChange={setFilterStats}
        emptyTitle={t('search.results.emptyTitle')}
        emptySubtitle={tab === 'exploratoria' ? t('search.results.emptyExploratoria') : t('search.results.emptyEspecifica')}
      />
    </section>
  )
}
