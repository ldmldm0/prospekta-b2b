import { useMemo, useState } from 'react'
import { Check, ChevronDown, ChevronUp, Minus, Plus, Sparkles } from 'lucide-react'
import {
  AREAS,
  DEFAULT_MAX_PER_COMPANY,
  LEVELS,
  MAX_PER_COMPANY,
  MAX_PROFILE_WORDS,
  MIN_PER_COMPANY,
  PRIMARY_AREAS_COUNT,
  PRIMARY_LEVELS_COUNT,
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
 */
export function ChipToggleGroup({
  options,
  value,
  onChange,
  keepOne = true,
  exclusive,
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
    } else if (exclusive && v === exclusive) {
      onChange([v])
    } else {
      onChange([...value.filter((x) => x !== exclusive), v])
    }
  }
  return (
    <div className={className}>
      {options.map((o, i) => {
        const on = value.includes(o.value)
        const label = o[lang] || o.es
        return (
          <button
            key={o.value}
            id={idPrefix ? `${idPrefix}-${indexOffset + i}` : undefined}
            type="button"
            aria-pressed={on}
            title={label}
            onClick={() => toggle(o.value)}
            className="toggle-chip"
          >
            <span className="truncate">{label}</span>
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

const PRIMARY_AREAS = AREAS.slice(0, PRIMARY_AREAS_COUNT)
const EXTRA_AREAS = AREAS.slice(PRIMARY_AREAS_COUNT)
const PRIMARY_LEVELS = LEVELS.slice(0, PRIMARY_LEVELS_COUNT)
const EXTRA_LEVELS = LEVELS.slice(PRIMARY_LEVELS_COUNT)
const ALL_AREA_VALUES = new Set(AREAS.map((a) => a.value))

/** Cruce dinámico: 34 áreas (14 principales + 20 desplegables + búsqueda/creación libre) × 12 niveles (6 principales + 6 desplegables). */
export function SegmentationFields({ areas, niveles, onAreas, onNiveles, idPrefix }) {
  const { t } = usePreferences()
  const [showMoreAreas, setShowMoreAreas] = useState(false)
  const [showMoreLevels, setShowMoreLevels] = useState(false)

  const combos = Math.max(1, areas.length) * Math.max(1, niveles.length)
  const allPredefinedAreasSelected = AREAS.every((a) => areas.includes(a.value))

  const handleToggleAllAreas = () => {
    if (allPredefinedAreasSelected) {
      onAreas([AREAS[0].value, AREAS[1].value])
    } else {
      const customAreas = areas.filter((a) => !ALL_AREA_VALUES.has(a))
      onAreas([...AREAS.map((a) => a.value), ...customAreas])
    }
  }

  const hiddenSelectedAreasCount = useMemo(() => {
    const selectedSet = new Set(areas)
    return EXTRA_AREAS.reduce((acc, item) => acc + (selectedSet.has(item.value) ? 1 : 0), 0)
  }, [areas])

  const hiddenSelectedLevelsCount = useMemo(() => {
    const selectedSet = new Set(niveles)
    return EXTRA_LEVELS.reduce((acc, item) => acc + (selectedSet.has(item.value) ? 1 : 0), 0)
  }, [niveles])

  const moreAreasLabel = showMoreAreas
    ? t('search.showLessAreas')
    : hiddenSelectedAreasCount === 1
      ? t('search.showMoreAreasSelectedOne', { n: EXTRA_AREAS.length })
      : hiddenSelectedAreasCount > 1
        ? t('search.showMoreAreasSelected', { n: EXTRA_AREAS.length, s: hiddenSelectedAreasCount })
        : t('search.showMoreAreas', { n: EXTRA_AREAS.length })

  const moreLevelsLabel = showMoreLevels
    ? t('search.showLessLevels')
    : hiddenSelectedLevelsCount === 1
      ? t('search.showMoreLevelsSelectedOne', { n: EXTRA_LEVELS.length })
      : hiddenSelectedLevelsCount > 1
        ? t('search.showMoreLevelsSelected', { n: EXTRA_LEVELS.length, s: hiddenSelectedLevelsCount })
        : t('search.showMoreLevels', { n: EXTRA_LEVELS.length })

  return (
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
        <div className="mb-3">
          <TagSelect
            id={`${idPrefix}-areas-search`}
            options={AREAS}
            value={areas}
            onChange={(next) => onAreas(next.length ? next : [AREAS[0].value])}
            placeholder={t('search.areasPh')}
            allowCustom
            alwaysShowPlaceholder
            containerClassName="max-h-32 overflow-y-auto"
          />
        </div>

        <ChipToggleGroup
          idPrefix={`${idPrefix}-area`}
          options={PRIMARY_AREAS}
          value={areas}
          onChange={onAreas}
          className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2 sm:grid-cols-3"
        />

        {EXTRA_AREAS.length > 0 && (
          <div className="mt-2.5">
            <div
              className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${
                showMoreAreas ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
              }`}
            >
              <div className="overflow-hidden">
                <div className="pt-2">
                  <ChipToggleGroup
                    idPrefix={`${idPrefix}-area`}
                    indexOffset={PRIMARY_AREAS.length}
                    options={EXTRA_AREAS}
                    value={areas}
                    onChange={onAreas}
                    className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2 sm:grid-cols-3"
                  />
                </div>
              </div>
            </div>

            <button
              type="button"
              id={`${idPrefix}-toggle-more-areas`}
              aria-expanded={showMoreAreas}
              onClick={() => setShowMoreAreas((v) => !v)}
              className={`mt-2.5 inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                !showMoreAreas && hiddenSelectedAreasCount > 0
                  ? 'border-electric/40 bg-electric-50 text-electric hover:bg-electric/15'
                  : 'border-line bg-mist/60 text-muted hover:border-electric/40 hover:text-electric'
              }`}
            >
              {showMoreAreas ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              <span>{moreAreasLabel}</span>
            </button>
          </div>
        )}
      </div>

      <div className="border-t border-line pt-7 lg:col-span-5 lg:border-t-0 lg:border-l lg:border-line lg:pl-8 lg:pt-0">
        <SectionLabel
          aside={<span className="rounded-full bg-electric-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-electric">{t('search.combos', { n: combos })}</span>}
        >
          {t('search.levels', { n: LEVELS.length })}
        </SectionLabel>

        <ChipToggleGroup
          idPrefix={`${idPrefix}-level`}
          options={PRIMARY_LEVELS}
          value={niveles}
          onChange={onNiveles}
          className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2"
        />

        {EXTRA_LEVELS.length > 0 && (
          <div className="mt-2.5">
            <div
              className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${
                showMoreLevels ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
              }`}
            >
              <div className="overflow-hidden">
                <div className="pt-2">
                  <ChipToggleGroup
                    idPrefix={`${idPrefix}-level`}
                    indexOffset={PRIMARY_LEVELS.length}
                    options={EXTRA_LEVELS}
                    value={niveles}
                    onChange={onNiveles}
                    className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2"
                  />
                </div>
              </div>
            </div>

            <button
              type="button"
              id={`${idPrefix}-toggle-more-levels`}
              aria-expanded={showMoreLevels}
              onClick={() => setShowMoreLevels((v) => !v)}
              className={`mt-2.5 inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                !showMoreLevels && hiddenSelectedLevelsCount > 0
                  ? 'border-electric/40 bg-electric-50 text-electric hover:bg-electric/15'
                  : 'border-line bg-mist/60 text-muted hover:border-electric/40 hover:text-electric'
              }`}
            >
              {showMoreLevels ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              <span>{moreLevelsLabel}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
