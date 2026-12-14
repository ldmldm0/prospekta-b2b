import { useMemo, useState } from 'react'
import { Check, ChevronDown, ChevronUp, Info, Minus, Plus, Sparkles } from 'lucide-react'
import {
  AREA_GROUPS,
  AREAS,
  DEFAULT_MAX_PER_COMPANY,
  LEVEL_GROUPS,
  LEVELS,
  MAX_PER_COMPANY,
  MAX_PROFILE_WORDS,
  MAX_SEARCH_SELECTIONS,
  MIN_PER_COMPANY,
  PROFILE_EXAMPLES,
  QUANTITIES,
  clampWords,
  countWords,
} from '../../config/searchOptions'
import { usePreferences } from '../../context/PreferencesContext'
import TagSelect from '../../components/ui/TagSelect'

/** Etiqueta de sección del formulario. */
export function SectionLabel({ children, aside, htmlFor }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <label htmlFor={htmlFor} className="eyebrow">
        {children}
      </label>
      {aside}
    </div>
  )
}

/**
 * Grupo de botones de selección múltiple (tamaños, áreas, niveles).
 * Nunca deja la selección vacía si `keepOne` es true.
 * Si `disableAdd` es true, bloquea la selección de opciones no activas e invoca `onBlockedAdd`.
 */
export function ChipToggleGroup({
  options,
  value,
  onChange,
  keepOne = true,
  exclusive,
  disableAdd = false,
  onBlockedAdd,
  wrapLabel = false,
  className = 'flex flex-wrap gap-2',
  idPrefix,
  indexOffset = 0,
}) {
  const { lang } = usePreferences()
  const toggle = (v) => {
    const on = value.includes(v)
    if (on) {
      if (keepOne && value.length === 1) return
      onChange(value.filter((x) => x !== v))
    } else {
      if (disableAdd) {
        onBlockedAdd?.()
        return
      }
      if (exclusive && v === exclusive) {
        onChange([v])
      } else {
        onChange([...value.filter((x) => x !== exclusive), v])
      }
    }
  }
  return (
    <div className={className}>
      {options.map((o, i) => {
        const on = value.includes(o.value)
        const locked = !on && disableAdd
        const label = o[lang] || o.es
        return (
          <button
            key={o.value}
            id={idPrefix ? `${idPrefix}-${indexOffset + i}` : undefined}
            type="button"
            aria-pressed={on}
            aria-disabled={locked || undefined}
            title={label}
            onClick={() => toggle(o.value)}
            className={`toggle-chip ${wrapLabel ? 'min-h-[38px] items-center leading-snug' : ''} ${
              locked ? 'opacity-45 !cursor-not-allowed hover:!border-line' : ''
            }`}
          >
            <span className={wrapLabel ? 'break-words' : 'truncate'}>{label}</span>
            {on && <Check className="h-3.5 w-3.5 shrink-0 text-electric" />}
          </button>
        )
      })}
    </div>
  )
}

/** Campo abierto de perfil con límite estricto de 60 palabras y contador visual en tiempo real. */
export function ProfileField({ id, value, onChange, hintKey = 'search.perfilHint', onExample }) {
  const { t, lang } = usePreferences()
  const words = countWords(value)
  const atLimit = words >= MAX_PROFILE_WORDS

  const handleChange = (e) => {
    const next = e.target.value
    if (countWords(next) <= MAX_PROFILE_WORDS) {
      onChange(next)
    } else {
      onChange(clampWords(next, MAX_PROFILE_WORDS))
    }
  }

  return (
    <div>
      <SectionLabel
        htmlFor={id}
        aside={
          <span
            className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
              atLimit ? 'bg-amber-500/15 text-amber-400' : 'bg-mist text-muted'
            }`}
          >
            {t('search.wordCount', { n: words, max: MAX_PROFILE_WORDS })}
          </span>
        }
      >
        {t('search.perfil')}
      </SectionLabel>
      <textarea
        id={id}
        rows={3}
        value={value}
        onChange={handleChange}
        placeholder={t('search.perfilPh')}
        className="field resize-y"
      />
      <p className="mt-2 flex items-start gap-1.5 text-xs text-electric">
        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        {t(hintKey)}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px] text-muted">{t('search.examples')}</span>
        {PROFILE_EXAMPLES.map((ex) => (
          <button
            key={ex.es.label}
            type="button"
            onClick={() => {
              onChange(clampWords(ex[lang].text, MAX_PROFILE_WORDS))
              onExample?.()
            }}
            className="rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] text-muted transition hover:border-electric/40 hover:text-electric cursor-pointer"
          >
            {ex[lang].label}
          </button>
        ))}
      </div>
    </div>
  )
}

export function QuantityField({ id, value, onChange }) {
  const { t, lang } = usePreferences()
  return (
    <div>
      <SectionLabel htmlFor={id}>{t('search.quantity')}</SectionLabel>
      <select id={id} value={value} onChange={(e) => onChange(Number(e.target.value))} className="field cursor-pointer">
        {QUANTITIES.map((q) => (
          <option key={q.value} value={q.value}>
            {q[lang]}
          </option>
        ))}
      </select>
      <p className="mt-1.5 text-[11px] text-muted">{t('search.quantityHint')}</p>
    </div>
  )
}

/** Selector numérico "Cantidad de contactos por empresa" (1 a 10, por defecto 4), enviado como `max_por_empresa`. */
export function ContactsPerCompanyField({ id, value = DEFAULT_MAX_PER_COMPANY, onChange }) {
  const { t } = usePreferences()
  const numVal = Number.isFinite(Number(value))
    ? Math.min(MAX_PER_COMPANY, Math.max(MIN_PER_COMPANY, Math.round(Number(value))))
    : DEFAULT_MAX_PER_COMPANY

  const setClamped = (next) => {
    const parsed = Number(next)
    if (!Number.isFinite(parsed)) return
    onChange(Math.min(MAX_PER_COMPANY, Math.max(MIN_PER_COMPANY, Math.round(parsed))))
  }

  return (
    <div>
      <SectionLabel htmlFor={id}>{t('search.maxPerCompany')}</SectionLabel>
      <div className="flex items-center gap-2">
        <button
          type="button"
          id={`${id}-dec`}
          onClick={() => setClamped(numVal - 1)}
          disabled={numVal <= MIN_PER_COMPANY}
          aria-label="Disminuir cantidad de contactos por empresa"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-line bg-surface text-ink transition hover:border-electric hover:text-electric disabled:opacity-40 cursor-pointer"
        >
          <Minus className="h-4 w-4" />
        </button>
        <input
          id={id}
          type="number"
          min={MIN_PER_COMPANY}
          max={MAX_PER_COMPANY}
          step={1}
          value={numVal}
          onChange={(e) => {
            if (e.target.value === '') return
            setClamped(e.target.value)
          }}
          className="field h-11 w-24 text-center font-mono text-sm font-bold"
        />
        <button
          type="button"
          id={`${id}-inc`}
          onClick={() => setClamped(numVal + 1)}
          disabled={numVal >= MAX_PER_COMPANY}
          aria-label="Aumentar cantidad de contactos por empresa"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-line bg-surface text-ink transition hover:border-electric hover:text-electric disabled:opacity-40 cursor-pointer"
        >
          <Plus className="h-4 w-4" />
        </button>
        <span className="text-xs text-muted">
          ({MIN_PER_COMPANY}–{MAX_PER_COMPANY})
        </span>
      </div>
      <p className="mt-1.5 text-[11px] text-muted">{t('search.maxPerCompanyHint')}</p>
    </div>
  )
}

const ALL_AREA_VALUES = new Set(AREAS.map((a) => a.value))
const EXTRA_AREA_VALUES = AREA_GROUPS.flatMap((g) => g.extra.map((a) => a.value))
const EXTRA_LEVEL_VALUES = LEVEL_GROUPS.flatMap((g) => g.extra.map((l) => l.value))

/**
 * Segmentación de cargos: 34 áreas funcionales agrupadas visualmente en 6 categorías claras
 * + niveles jerárquicos individuales agrupados en 4 categorías claras, ambos con botón colapsable.
 * Límite libre de hasta 20 selecciones totales por búsqueda (áreas + niveles <= 20, ej. 5 y 15, 10 y 10).
 */
export function SegmentationFields({
  areas,
  niveles,
  onAreas,
  onNiveles,
  idPrefix,
  maxSelections = MAX_SEARCH_SELECTIONS,
}) {
  const { t, lang } = usePreferences()
  const [showMoreAreas, setShowMoreAreas] = useState(false)
  const [showMoreLevels, setShowMoreLevels] = useState(false)
  const [limitAttempted, setLimitAttempted] = useState(false)

  const cap = Number.isFinite(Number(maxSelections)) && Number(maxSelections) > 0 ? Number(maxSelections) : MAX_SEARCH_SELECTIONS
  const totalSelected = areas.length + niveles.length
  const remaining = Math.max(0, cap - totalSelected)
  const canAddMore = remaining > 0
  const atLimit = totalSelected >= cap

  const handleAreasChange = (nextAreas) => {
    const cleanNext = Array.isArray(nextAreas) ? nextAreas : []
    if (cleanNext.length > areas.length && cleanNext.length + niveles.length > cap) {
      setLimitAttempted(true)
      return
    }
    if (cleanNext.length + niveles.length < cap) {
      setLimitAttempted(false)
    }
    onAreas(cleanNext)
  }

  const handleNivelesChange = (nextNiveles) => {
    const cleanNext = Array.isArray(nextNiveles) ? nextNiveles : []
    if (cleanNext.length > niveles.length && areas.length + cleanNext.length > cap) {
      setLimitAttempted(true)
      return
    }
    if (areas.length + cleanNext.length < cap) {
      setLimitAttempted(false)
    }
    onNiveles(cleanNext)
  }

  const maxAllowedAreas = Math.max(1, cap - niveles.length)
  const atMaxAreas = areas.length >= Math.min(AREAS.length, maxAllowedAreas)

  const handleToggleAllAreas = () => {
    if (atMaxAreas) {
      const defaults = [AREAS[0].value, AREAS[1].value].slice(0, maxAllowedAreas)
      setLimitAttempted(false)
      onAreas(defaults)
      return
    }

    const customAreas = areas.filter((a) => !ALL_AREA_VALUES.has(a))
    const prioritized = [...areas, ...AREAS.map((a) => a.value).filter((v) => !areas.includes(v)), ...customAreas]
    const uniquePrioritized = Array.from(new Set(prioritized))
    if (uniquePrioritized.length > maxAllowedAreas) {
      onAreas(uniquePrioritized.slice(0, maxAllowedAreas))
      setLimitAttempted(true)
    } else {
      setLimitAttempted(false)
      onAreas(uniquePrioritized)
    }
  }

  const hiddenSelectedAreasCount = useMemo(() => {
    const selectedSet = new Set(areas)
    return EXTRA_AREA_VALUES.reduce((acc, val) => acc + (selectedSet.has(val) ? 1 : 0), 0)
  }, [areas])

  const hiddenSelectedLevelsCount = useMemo(() => {
    const selectedSet = new Set(niveles)
    return EXTRA_LEVEL_VALUES.reduce((acc, val) => acc + (selectedSet.has(val) ? 1 : 0), 0)
  }, [niveles])

  const moreAreasLabel = showMoreAreas
    ? t('search.showLessAreas')
    : hiddenSelectedAreasCount === 1
      ? t('search.showMoreAreasSelectedOne', { n: EXTRA_AREA_VALUES.length })
      : hiddenSelectedAreasCount > 1
        ? t('search.showMoreAreasSelected', { n: EXTRA_AREA_VALUES.length, s: hiddenSelectedAreasCount })
        : t('search.showMoreAreas', { n: EXTRA_AREA_VALUES.length })

  const moreLevelsLabel = showMoreLevels
    ? t('search.showLessLevels')
    : hiddenSelectedLevelsCount === 1
      ? t('search.showMoreLevelsSelectedOne', { n: EXTRA_LEVEL_VALUES.length })
      : hiddenSelectedLevelsCount > 1
        ? t('search.showMoreLevelsSelected', { n: EXTRA_LEVEL_VALUES.length, s: hiddenSelectedLevelsCount })
        : t('search.showMoreLevels', { n: EXTRA_LEVEL_VALUES.length })

  return (
    <div className="space-y-5">
      {/* Aviso permanente visible para el cliente sobre el límite de 20 selecciones por búsqueda */}
      <div
        id={`${idPrefix}-combos-limit-notice`}
        role="status"
        aria-live="polite"
        className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs leading-relaxed transition ${
          atLimit || limitAttempted
            ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
            : 'border-electric/25 bg-electric-50/70 text-ink-soft'
        }`}
      >
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <Info
            className={`mt-0.5 h-4 w-4 shrink-0 ${
              atLimit || limitAttempted ? 'text-amber-500' : 'text-electric'
            }`}
          />
          <span>{atLimit || limitAttempted ? t('search.selectionsLimitReached') : t('search.selectionsLimitInfo')}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-[11px] font-medium text-muted">
            {t('search.selectionsBreakdown', { a: areas.length, l: niveles.length })}
          </span>
          <span
            id={`${idPrefix}-combos-badge`}
            className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold transition ${
              atLimit
                ? 'border border-amber-500/40 bg-amber-500/20 text-amber-800 dark:text-amber-200'
                : 'bg-electric text-white'
            }`}
          >
            {t('search.selectionsWithMax', { n: totalSelected, max: cap })}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-7 lg:grid-cols-12 lg:gap-0">
        <div className="lg:col-span-7 lg:pr-8">
          <SectionLabel
            htmlFor={`${idPrefix}-areas-search`}
            aside={
              <button
                type="button"
                onClick={handleToggleAllAreas}
                className="text-xs font-semibold text-electric hover:underline cursor-pointer"
              >
                {t('search.toggleAll')}
              </button>
            }
          >
            {t('search.areas', { n: AREAS.length })}
          </SectionLabel>

          {/* Buscador y creación libre de áreas personalizadas (+ Agregar "[texto]") idéntico a Industria */}
          <div className="mb-4">
            <TagSelect
              id={`${idPrefix}-areas-search`}
              options={AREAS}
              value={areas}
              onChange={(next) => handleAreasChange(next.length ? next : [AREAS[0].value])}
              placeholder={t('search.areasPh')}
              allowCustom
              alwaysShowPlaceholder
              containerClassName="max-h-32 overflow-y-auto"
            />
          </div>

          {/* 34 áreas separadas y agrupadas visualmente en 6 categorías claras */}
          <div className="space-y-3">
            {AREA_GROUPS.map((group) => {
              const visibleOptions = showMoreAreas ? [...group.primary, ...group.extra] : group.primary
              const groupSelectedCount = [...group.primary, ...group.extra].reduce(
                (acc, item) => acc + (areas.includes(item.value) ? 1 : 0),
                0,
              )
              const groupHiddenSelectedCount = !showMoreAreas
                ? group.extra.reduce((acc, item) => acc + (areas.includes(item.value) ? 1 : 0), 0)
                : 0
              return (
                <div
                  key={group.id}
                  id={`${idPrefix}-area-group-${group.id}`}
                  className="rounded-xl border border-line/80 bg-mist/35 p-3"
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-ink-soft">
                      {group[lang] || group.es}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {groupHiddenSelectedCount > 0 && (
                        <span className="rounded-full bg-electric-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-electric">
                          +{groupHiddenSelectedCount}
                        </span>
                      )}
                      <span className="font-mono text-[10px] text-muted">
                        {groupSelectedCount > 0 ? `${groupSelectedCount} / ` : ''}
                        {visibleOptions.length}
                      </span>
                    </div>
                  </div>
                  <ChipToggleGroup
                    idPrefix={`${idPrefix}-area-${group.id}`}
                    options={visibleOptions}
                    value={areas}
                    onChange={handleAreasChange}
                    disableAdd={!canAddMore}
                    onBlockedAdd={() => setLimitAttempted(true)}
                    wrapLabel
                    className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                  />
                </div>
              )
            })}
          </div>

          {EXTRA_AREA_VALUES.length > 0 && (
            <button
              type="button"
              id={`${idPrefix}-toggle-more-areas`}
              aria-expanded={showMoreAreas}
              onClick={() => setShowMoreAreas((v) => !v)}
              className={`mt-3 inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                !showMoreAreas && hiddenSelectedAreasCount > 0
                  ? 'border-electric/40 bg-electric-50 text-electric hover:bg-electric/15'
                  : 'border-line bg-mist/60 text-muted hover:border-electric/40 hover:text-electric'
              }`}
            >
              {showMoreAreas ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              <span>{moreAreasLabel}</span>
            </button>
          )}
        </div>

        <div className="border-t border-line pt-7 lg:col-span-5 lg:border-t-0 lg:border-l lg:border-line lg:pl-8 lg:pt-0">
          <SectionLabel
            aside={
              <span className="rounded-full bg-mist px-2.5 py-0.5 font-mono text-[11px] font-semibold text-muted">
                {niveles.length} / {LEVELS.length}
              </span>
            }
          >
            {t('search.levels', { n: LEVELS.length })}
          </SectionLabel>

          {/* Niveles jerárquicos separados de forma individual y agrupados en 4 categorías claras */}
          <div className="space-y-3">
            {LEVEL_GROUPS.map((group) => {
              const visibleOptions = showMoreLevels ? [...group.primary, ...group.extra] : group.primary
              const groupSelectedCount = [...group.primary, ...group.extra].reduce(
                (acc, item) => acc + (niveles.includes(item.value) ? 1 : 0),
                0,
              )
              const groupHiddenSelectedCount = !showMoreLevels
                ? group.extra.reduce((acc, item) => acc + (niveles.includes(item.value) ? 1 : 0), 0)
                : 0
              return (
                <div
                  key={group.id}
                  id={`${idPrefix}-level-group-${group.id}`}
                  className="rounded-xl border border-line/80 bg-mist/35 p-3"
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-ink-soft">
                      {group[lang] || group.es}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {groupHiddenSelectedCount > 0 && (
                        <span className="rounded-full bg-electric-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-electric">
                          +{groupHiddenSelectedCount}
                        </span>
                      )}
                      <span className="font-mono text-[10px] text-muted">
                        {groupSelectedCount > 0 ? `${groupSelectedCount} / ` : ''}
                        {visibleOptions.length}
                      </span>
                    </div>
                  </div>
                  <ChipToggleGroup
                    idPrefix={`${idPrefix}-level-${group.id}`}
                    options={visibleOptions}
                    value={niveles}
                    onChange={handleNivelesChange}
                    disableAdd={!canAddMore}
                    onBlockedAdd={() => setLimitAttempted(true)}
                    wrapLabel
                    className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2"
                  />
                </div>
              )
            })}
          </div>

          {EXTRA_LEVEL_VALUES.length > 0 && (
            <button
              type="button"
              id={`${idPrefix}-toggle-more-levels`}
              aria-expanded={showMoreLevels}
              onClick={() => setShowMoreLevels((v) => !v)}
              className={`mt-3 inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                !showMoreLevels && hiddenSelectedLevelsCount > 0
                  ? 'border-electric/40 bg-electric-50 text-electric hover:bg-electric/15'
                  : 'border-line bg-mist/60 text-muted hover:border-electric/40 hover:text-electric'
              }`}
            >
              {showMoreLevels ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              <span>{moreLevelsLabel}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
