import { ALL_COUNTRIES_VALUE, ALL_SIZES_VALUE, COUNTRIES, MAX_SEARCH_SELECTIONS, SIZES } from '../../config/searchOptions'
import { usePreferences } from '../../context/PreferencesContext'
import TagSelect from '../../components/ui/TagSelect'
import CompanyImporter from './CompanyImporter'
import { ChipToggleGroup, ContactsPerCompanyField, SectionLabel, SegmentationFields } from './fields'

/**
 * Formulario de Búsqueda Específica (sobre la base persistente "Mis Empresas Cargadas" del cliente).
 * Procesa las empresas cargadas/pendientes del cliente sin solicitar perfil abierto ni cantidad manual.
 */
export default function EspecificaForm({
  value,
  onChange,
  companies,
  files,
  onFiles,
  onAddCompanies,
  onDeleteCompanies,
  savingCompanies,
  selectedCompanyKeys,
  onSelectedCompanyKeysChange,
}) {
  const { t } = usePreferences()
  const set = (k) => (v) => onChange((prev) => ({ ...prev, [k]: v }))
  const allCountriesSelected = !value.paises?.length || value.paises.includes(ALL_COUNTRIES_VALUE)

  const toggleAllCountries = () => {
    set('paises')(allCountriesSelected ? ['Colombia'] : [ALL_COUNTRIES_VALUE])
  }

  return (
    <div className="space-y-8">
      <CompanyImporter
        companies={companies}
        files={files}
        onFiles={onFiles}
        onAddCompanies={onAddCompanies}
        onDeleteCompanies={onDeleteCompanies}
        savingCompanies={savingCompanies}
        selectedCompanyKeys={selectedCompanyKeys}
        onSelectedCompanyKeysChange={onSelectedCompanyKeysChange}
      />

      <div className="border-t border-line pt-7">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div>
            <SectionLabel
              htmlFor="esp-paises"
              aside={
                <button
                  type="button"
                  onClick={toggleAllCountries}
                  className="text-xs font-semibold text-electric hover:underline cursor-pointer"
                >
                  {allCountriesSelected ? t('search.allCountriesActive') : t('search.selectAllCountries')}
                </button>
              }
            >
              {t('search.countries')}
            </SectionLabel>
            <TagSelect
              id="esp-paises"
              options={COUNTRIES}
              value={value.paises}
              onChange={set('paises')}
              exclusiveValue={ALL_COUNTRIES_VALUE}
              placeholder={t('search.countriesPh')}
            />
          </div>
          <ContactsPerCompanyField id="esp-max-por-empresa" value={value.max_por_empresa} onChange={set('max_por_empresa')} />
        </div>
      </div>

      <div className="border-t border-line pt-7">
        <SectionLabel aside={<span className="text-[11px] text-muted">{t('search.multi')}</span>}>{t('search.sizes')}</SectionLabel>
        <ChipToggleGroup idPrefix="esp-size" options={SIZES} value={value.tamanos} onChange={set('tamanos')} exclusive={ALL_SIZES_VALUE} />
      </div>

      <div className="border-t border-line pt-7">
        <SectionLabel>{t('search.segmentation')}</SectionLabel>
        <SegmentationFields
          idPrefix="esp"
          areas={value.areas}
          niveles={value.niveles}
          onAreas={set('areas')}
          onNiveles={set('niveles')}
          maxSelections={MAX_SEARCH_SELECTIONS}
        />
      </div>
    </div>
  )
}
