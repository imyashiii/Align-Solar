import { useState } from 'react'
import PricingTable from './PricingTable.jsx'
import QuoteSummaryCard from './QuoteSummaryCard.jsx'
import RoofImageryPanel from './RoofImageryPanel.jsx'
import SavingsPanel from './SavingsPanel.jsx'
import { downloadPdf } from './lib/api.js'
import {
    CER_ZONE_OPTIONS,
    DELIVERY_MODES,
    INVERTER_TYPES,
    OCCUPANCY_OPTIONS,
    OPTIONAL_ITEM_PRESETS,
    PAYMENT_TYPES,
    PHASE_OPTIONS,
    PRICE_MODES,
    PROPERTY_TYPES,
    REGION_OPTIONS,
    ROOF_TYPES,
    SERVICE_OPTIONS,
    SHADING_LEVELS,
    SOLAR_BRANDS,
    STATES,
    STOREY_OPTIONS,
    STRATA_OPTIONS,
    buildProposalPayload,
    calculatePerformance,
    calculatePricing,
    cerZoneForPostcode,
    createEmptyDraft,
    createItem,
    describeSwitchboard,
    draftFromProposal,
    formatBatteryCapacity,
    formatTenure,
    hasService,
    isBlank,
    labelFor,
    money,
    roofTypeLabel,
    selectedServices,
    solarSizeKw,
    toNumber,
} from './lib/proposal.js'
import { DEFAULT_SPECIAL_CONDITIONS } from './lib/agreementTerms.js'
import { defaultSavingsSettings } from './lib/solarEstimate.js'
import './QuoteBuilder.css'

const STEPS = [
    'Customer & site',
    'Services',
    'Roof & layout',
    'Equipment',
    'Optional items',
    'Pricing',
    'Savings',
    'Preview',
]

const SERVICES_STEP = 1
const ROOF_STEP = 2
const EQUIPMENT_STEP = 3
const ITEMS_STEP = 4
const PRICING_STEP = 5
const SAVINGS_STEP = 6
const PREVIEW_STEP = 7
// Roof & layout and Savings only apply to solar, so they are left out when solar is not selected.
const SOLAR_ONLY_STEPS = [ROOF_STEP, SAVINGS_STEP]

function ServiceIcon({ id }) {
    if (id === 'solar_pv') {
        return (
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6" strokeLinecap="round" />
            </svg>
        )
    }
    if (id === 'battery') {
        return (
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <rect x="6" y="4" width="12" height="17" rx="2" />
                <path d="M9.5 2h5M12.5 8.5l-2.5 4h3l-2.5 4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
        )
    }
    if (id === 'ev_charger') {
        return (
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <rect x="4" y="4" width="10" height="16" rx="2" />
                <path d="M7 9h4M14 9h2.5a2 2 0 0 1 2 2v5a1.5 1.5 0 0 1-3 0v-2.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
        )
    }
    if (id === 'heat_pump') {
        return (
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <path d="M12 3s5.5 6 5.5 10.2A5.5 5.5 0 0 1 6.5 13.2C6.5 9 12 3 12 3Z" strokeLinejoin="round" />
                <path d="M10.5 14.5c.3 1 1.1 1.7 2.2 1.8" strokeLinecap="round" />
            </svg>
        )
    }
    return (
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
            <rect x="3" y="5" width="18" height="9" rx="2" />
            <path d="M7 14l-1.5 4M12 14v4M17 14l1.5 4" strokeLinecap="round" />
        </svg>
    )
}

// CER rebate zone picker, shown in the pricing rebates section.
function CerZoneSelect({ value, postcode, state, onChange }) {
    return (
        <select name="cerZone" value={value || 'auto'} onChange={onChange}>
            {CER_ZONE_OPTIONS.map(([code, name]) => (
                <option key={code} value={code}>
                    {code === 'auto'
                        ? `Automatic · Zone ${cerZoneForPostcode(postcode, state)}${postcode ? ` from ${postcode}` : ''}`
                        : name}
                </option>
            ))}
        </select>
    )
}

export default function QuoteBuilder({ companyProfile, initialProposal = null, onClose, onSave }) {
    const isEditing = Boolean(initialProposal)
    const [step, setStep] = useState(0)
    const [draft, setDraft] = useState(() => (
        initialProposal ? draftFromProposal(initialProposal) : createEmptyDraft()
    ))
    const [saving, setSaving] = useState(false)
    const [saveMode, setSaveMode] = useState('draft')
    const [downloadingPdf, setDownloadingPdf] = useState(false)
    const [saveError, setSaveError] = useState(null)

    const services = selectedServices(draft)
    const solarEnabled = hasService(draft, 'solar_pv')
    const batteryEnabled = hasService(draft, 'battery')
    const evEnabled = hasService(draft, 'ev_charger')
    const heatPumpEnabled = hasService(draft, 'heat_pump')
    const airConEnabled = hasService(draft, 'air_con')

    const pricing = calculatePricing(draft)
    const performance = calculatePerformance(draft, pricing)
    const isLastStep = step === STEPS.length - 1
    const visibleSteps = STEPS.map((label, index) => ({ label, index }))
        .filter((item) => solarEnabled || !SOLAR_ONLY_STEPS.includes(item.index))

    function toggleService(serviceId) {
        setDraft((current) => {
            const existing = selectedServices(current)
            const nextServices = existing.includes(serviceId)
                ? existing.filter((id) => id !== serviceId)
                : [...existing, serviceId]
            const nextPrices = { ...current.prices }
            if (!nextServices.includes('solar_pv')) nextPrices.solarStc = ''
            if (!nextServices.includes('battery')) nextPrices.batteryIncentive = ''
            return { ...current, services: nextServices, prices: nextPrices }
        })
    }

    // Fills blank STC fields with the calculated value for chosen services when a
    // proposal reaches the pricing step.
    function goToStep(requested) {
        // Solar-only steps are skipped when there is no solar: going forward moves one step on, going back one step back.
        const next = !solarEnabled && SOLAR_ONLY_STEPS.includes(requested)
            ? (requested > step ? requested + 1 : requested - 1)
            : requested
        if (next === PRICING_STEP && !isEditing) {
            setDraft((current) => {
                const { stc } = calculatePerformance(current)
                const prices = { ...current.prices }
                let changed = false
                if (hasService(current, 'solar_pv') && isBlank(prices.solarStc) && stc.solarValue > 0) {
                    prices.solarStc = String(stc.solarValue)
                    changed = true
                }
                if (hasService(current, 'battery') && isBlank(prices.batteryIncentive) && stc.batteryValue > 0) {
                    prices.batteryIncentive = String(stc.batteryValue)
                    changed = true
                }
                return changed ? { ...current, prices } : current
            })
        }
        setStep(next)
    }

    function applyCalculated(field, value) {
        setDraft((current) => ({
            ...current,
            prices: { ...current.prices, [field]: String(value) },
        }))
    }

    function resetTariffs() {
        setDraft((current) => {
            const defaults = defaultSavingsSettings(current.details.state)
            return {
                ...current,
                savings: {
                    ...current.savings,
                    importRate: defaults.importRate,
                    feedIn: defaults.feedIn,
                    supplyCharge: defaults.supplyCharge,
                },
            }
        })
    }

    function fieldHandler(section) {
        return (event) => {
            const { name, value } = event.target
            setDraft((current) => ({
                ...current,
                [section]: { ...current[section], [name]: value },
            }))
        }
    }

    const onDetailsChange = fieldHandler('details')
    const onRoofChange = fieldHandler('roof')
    const onSystemChange = fieldHandler('system')
    const onPriceChange = fieldHandler('prices')
    const onAgreementChange = fieldHandler('agreement')
    const onSavingsChange = fieldHandler('savings')

    function handleSolarVicToggle(event) {
        const { name, checked } = event.target
        setDraft((current) => {
            const p = current.prices
            const nextPrices = { ...p, [name]: checked }
            if (name === 'solarVicRebate') {
                if (checked) {
                    const eligibleCost = Math.max(
                        0,
                        toNumber(p.totalPrice) + toNumber(p.commission) - toNumber(p.discount) - toNumber(p.solarStc) - toNumber(p.batteryIncentive),
                    )
                    const autoRebate = eligibleCost > 0 ? Math.min(1400, Number((eligibleCost * 0.5).toFixed(2))) : 1400
                    nextPrices.stateRebate = String(autoRebate)
                    if (p.solarVicLoan) nextPrices.govLoan = String(autoRebate)
                } else {
                    nextPrices.stateRebate = ''
                }
            }
            if (name === 'solarVicLoan') {
                if (checked) {
                    const matched = toNumber(nextPrices.stateRebate) > 0 ? Math.min(1400, toNumber(nextPrices.stateRebate)) : 1400
                    nextPrices.govLoan = String(matched)
                } else {
                    nextPrices.govLoan = ''
                }
            }
            return { ...current, prices: nextPrices }
        })
    }

    function boardHandler(section) {
        return (event) => {
            const { name, type, checked, value } = event.target
            setDraft((current) => ({
                ...current,
                [section]: { ...(current[section] || {}), [name]: type === 'checkbox' ? checked : value },
            }))
        }
    }

    const onSwitchboardChange = boardHandler('switchboard')
    const onSubboardChange = boardHandler('subboard')

    function addItem(preset) {
        setDraft((current) => ({ ...current, items: [...current.items, createItem(preset.name, preset.unit)] }))
    }

    function updateItem(id, name, value) {
        setDraft((current) => ({
            ...current,
            items: current.items.map((item) => (item.id === id ? { ...item, [name]: value } : item)),
        }))
    }

    function removeItem(id) {
        setDraft((current) => ({ ...current, items: current.items.filter((item) => item.id !== id) }))
    }

    async function handleDownloadPdf() {
        if (pricing.paymentSchedule.error) {
            setSaveError(pricing.paymentSchedule.error)
            return
        }
        setDownloadingPdf(true)
        setSaveError(null)
        try {
            const url = isEditing ? `/api/quotes/${initialProposal.id}/pdf/` : '/api/quotes/preview-pdf/'
            const filename = isEditing
                ? `AlignSolar-Proposal-${initialProposal.id}.pdf`
                : 'AlignSolar-Proposal-Draft.pdf'
            await downloadPdf(url, {
                method: 'POST',
                body: buildProposalPayload(draft),
                filename,
            })
        } catch (err) {
            setSaveError(err.message)
        } finally {
            setDownloadingPdf(false)
        }
    }

    async function handleSubmit(event) {
        event.preventDefault()
        if (step === SERVICES_STEP && services.length === 0) {
            setSaveError('Select at least one service to continue.')
            return
        }
        setSaveError(null)
        if (step >= PRICING_STEP && pricing.paymentSchedule.error) {
            setSaveError(pricing.paymentSchedule.error)
            return
        }
        if (!isLastStep) {
            goToStep(step + 1)
            return
        }

        const shouldEmail = event.nativeEvent?.submitter?.value === 'email'
        setSaveMode(shouldEmail ? 'email' : 'draft')
        setSaving(true)
        setSaveError(null)
        try {
            await onSave(draft, { sendEmail: shouldEmail })
        } catch (error) {
            setSaveError(error.message)
        } finally {
            setSaving(false)
        }
    }

    return (
        <div className="quote-overlay">
            <section className="quote-dialog" role="dialog" aria-modal="true" aria-labelledby="quote-title">
                <header className="quote-dialog-head">
                    <div>
                        <div className="quote-step-label">
                            {isEditing ? `EDIT PROPOSAL #${initialProposal.id}` : 'NEW PROPOSAL'} · STEP {visibleSteps.findIndex((item) => item.index === step) + 1} OF {visibleSteps.length}
                        </div>
                        <h2 id="quote-title">{STEPS[step]}</h2>
                    </div>
                    <div className="dialog-head-actions">
                        <button
                            type="button"
                            className="secondary-button"
                            onClick={handleDownloadPdf}
                            disabled={downloadingPdf || saving}
                        >
                            {downloadingPdf ? 'Preparing PDF…' : 'Download PDF'}
                        </button>
                        <button className="quote-close" type="button" onClick={onClose} aria-label="Close proposal builder">×</button>
                    </div>
                </header>

                <ol className="quote-steps" aria-label="Proposal steps">
                    {visibleSteps.map(({ label, index }, position) => (
                        <li key={label}>
                            <button
                                type="button"
                                className={`quote-step ${index === step ? 'is-current' : ''} ${index < step ? 'is-done' : ''}`}
                                onClick={() => goToStep(index)}
                                disabled={!isEditing && index > step}
                                aria-current={index === step ? 'step' : undefined}
                            >
                                <span className="quote-step-number">{index < step ? '✓' : position + 1}</span>
                                <span className="quote-step-name">{label}</span>
                            </button>
                        </li>
                    ))}
                </ol>

                <form className="quote-body" onSubmit={handleSubmit}>
                    {step === 0 && (
                        <>
                            <p className="quote-intro">Who is the customer, and where will the system be installed?</p>
                            <div className="quote-form-grid">
                                <label>
                                    <span className="field-label">Full name<span className="required-mark" aria-hidden="true">*</span></span>
                                    <input name="customer" value={draft.details.customer} onChange={onDetailsChange} autoComplete="name" required />
                                </label>
                                <label>
                                    <span className="field-label">Email<span className="required-mark" aria-hidden="true">*</span></span>
                                    <input name="email" type="email" value={draft.details.email} onChange={onDetailsChange} autoComplete="email" required />
                                </label>
                                <label>
                                    <span className="field-label">Phone<span className="required-mark" aria-hidden="true">*</span></span>
                                    <input name="phone" type="tel" value={draft.details.phone} onChange={onDetailsChange} autoComplete="tel" required />
                                </label>
                                <label>
                                    Average electricity bill (A$ / month) <span className="quote-optional">(optional)</span>
                                    <input name="monthlyBill" type="number" min="0" step="any" value={draft.details.monthlyBill} onChange={onDetailsChange} />
                                </label>
                                <label className="quote-full-width">
                                    <span className="field-label">Installation address<span className="required-mark" aria-hidden="true">*</span></span>
                                    <input name="address" value={draft.details.address} onChange={onDetailsChange} autoComplete="street-address" required />
                                </label>
                                <label>
                                    <span className="field-label">Suburb<span className="required-mark" aria-hidden="true">*</span></span>
                                    <input name="suburb" value={draft.details.suburb} onChange={onDetailsChange} autoComplete="address-level2" required />
                                </label>
                                <label>
                                    State or territory
                                    <select name="state" value={draft.details.state} onChange={onDetailsChange}>
                                        {STATES.map(([code, name]) => (
                                            <option key={code} value={code}>{name}</option>
                                        ))}
                                    </select>
                                </label>
                                <label>
                                    <span className="field-label">Postcode<span className="required-mark" aria-hidden="true">*</span></span>
                                    <input
                                        name="postcode"
                                        inputMode="numeric"
                                        pattern="[0-9]{4}"
                                        title="Enter a four-digit Australian postcode"
                                        maxLength="4"
                                        value={draft.details.postcode}
                                        onChange={onDetailsChange}
                                        autoComplete="postal-code"
                                        required
                                    />
                                </label>
                                <label>
                                    <span className="field-label">Electrical phase<span className="required-mark" aria-hidden="true">*</span></span>
                                    <select name="electricalPhase" value={draft.details.electricalPhase} onChange={onDetailsChange} required>
                                        <option value="">Choose…</option>
                                        {PHASE_OPTIONS.map(([code, name]) => (
                                            <option key={code} value={code}>{name}</option>
                                        ))}
                                    </select>
                                </label>
                                <label>
                                    Storey <span className="quote-optional">(optional)</span>
                                    <select name="storeys" value={draft.details.storeys} onChange={onDetailsChange}>
                                        <option value="">Choose…</option>
                                        {STOREY_OPTIONS.map(([code, name]) => (
                                            <option key={code} value={code}>{name}</option>
                                        ))}
                                    </select>
                                </label>
                                <label>
                                    Property type
                                    <select name="propertyType" value={draft.details.propertyType || 'residential'} onChange={onDetailsChange}>
                                        {PROPERTY_TYPES.map(([code, name]) => (
                                            <option key={code} value={code}>{name}</option>
                                        ))}
                                    </select>
                                </label>
                                <label>
                                    Region
                                    <select name="region" value={draft.details.region || 'metro'} onChange={onDetailsChange}>
                                        {REGION_OPTIONS.map(([code, name]) => (
                                            <option key={code} value={code}>{name}</option>
                                        ))}
                                    </select>
                                </label>
                                <label>
                                    Occupancy
                                    <select name="occupancy" value={draft.details.occupancy || 'owner_occupied'} onChange={onDetailsChange}>
                                        {OCCUPANCY_OPTIONS.map(([code, name]) => (
                                            <option key={code} value={code}>{name}</option>
                                        ))}
                                    </select>
                                </label>
                            </div>
                        </>
                    )}

                    {step === SERVICES_STEP && (
                        <>
                            <p className="quote-intro">
                                Select every service required for this installation. STCs and equipment options update based on what you choose.
                            </p>
                            <div className="services-grid" role="group" aria-label="Installation services">
                                {SERVICE_OPTIONS.map((service) => {
                                    const active = services.includes(service.id)
                                    return (
                                        <button
                                            key={service.id}
                                            type="button"
                                            className={`service-card ${active ? 'is-active' : ''}`}
                                            aria-pressed={active}
                                            onClick={() => toggleService(service.id)}
                                        >
                                            <div className="service-card-top">
                                                <span className="service-card-icon">
                                                    <ServiceIcon id={service.id} />
                                                </span>
                                                <span className={`service-card-check ${active ? 'is-checked' : ''}`} aria-hidden="true">
                                                    {active ? '✓' : ''}
                                                </span>
                                            </div>
                                            <strong>{service.label}</strong>
                                            <span>{service.description}</span>
                                        </button>
                                    )
                                })}
                            </div>
                        </>
                    )}

                    {step === ROOF_STEP && (
                        <div className={solarEnabled ? 'quote-roof-layout' : 'quote-roof-layout is-form-only'}>
                            {solarEnabled && <RoofImageryPanel
                                address={draft.details.address}
                                suburb={draft.details.suburb}
                                state={draft.details.state}
                                postcode={draft.details.postcode}
                                panelWatts={draft.system.panelWatts}
                                designer={draft.roof.designer}
                                showSatellite={draft.roof.showSatellite}
                                onShowSatelliteChange={(value) => setDraft((current) => ({
                                    ...current,
                                    roof: { ...current.roof, showSatellite: value },
                                }))}
                                editable
                                onLayoutChange={({ designer, panelCount, usableAreaM2 }) => {
                                    setDraft((current) => ({
                                        ...current,
                                        roof: {
                                            ...current.roof,
                                            designer,
                                            panelCount: designer?.zones?.length > 0 ? String(panelCount) : current.roof.panelCount,
                                            usableAreaM2: designer?.zones?.length > 0 ? String(usableAreaM2) : current.roof.usableAreaM2,
                                        },
                                    }))
                                }}
                            />}

                            <div>
                                <p className="quote-intro">
                                    {solarEnabled
                                        ? 'Draw your roof layout on the map or enter measurements manually.'
                                        : 'Add any site notes for this installation.'}
                                </p>
                                <div className="quote-form-grid">
                                    {solarEnabled && (
                                        <>
                                            <label>
                                                <span className="field-label">Roof type<span className="required-mark" aria-hidden="true">*</span></span>
                                                <select name="roofType" value={draft.roof.roofType} onChange={onRoofChange} required>
                                                    <option value="">Choose…</option>
                                                    {ROOF_TYPES.map(([code, name]) => (
                                                        <option key={code} value={code}>{name}</option>
                                                    ))}
                                                </select>
                                            </label>
                                            <label>
                                                Shading
                                                <select name="shading" value={draft.roof.shading} onChange={onRoofChange}>
                                                    {SHADING_LEVELS.map(([code, name]) => (
                                                        <option key={code} value={code}>{name}</option>
                                                    ))}
                                                </select>
                                            </label>
                                            <label>
                                                <span className="field-label">No. of panels<span className="required-mark" aria-hidden="true">*</span></span>
                                                <input name="panelCount" type="number" min="1" step="1" value={draft.roof.panelCount} onChange={onRoofChange} required />
                                            </label>
                                            <label>
                                                Panel wattage (W) <span className="quote-optional">(optional)</span>
                                                <input name="panelWatts" type="number" min="1" step="1" value={draft.system.panelWatts} onChange={onSystemChange} />
                                            </label>
                                        </>
                                    )}
                                    <label className="quote-full-width">
                                        Layout notes <span className="quote-optional">(optional)</span>
                                        <textarea name="layoutNotes" rows="3" value={draft.roof.layoutNotes} onChange={onRoofChange} />
                                    </label>
                                </div>
                            </div>
                        </div>
                    )}

                    {step === EQUIPMENT_STEP && (
                        <>
                            <p className="quote-intro">Choose the equipment for your selected services.</p>
                            <div className="quote-form-grid">
                                {solarEnabled && (
                                    <>
                                        <label>
                                            Solar brand <span className="quote-optional">(optional)</span>
                                            <input
                                                name="panelBrand"
                                                placeholder="e.g. Jinko Solar"
                                                value={draft.system.panelBrand}
                                                onChange={onSystemChange}
                                            />
                                        </label>
                                        <label>
                                            Panel model <span className="quote-optional">(optional)</span>
                                            <input name="panelModel" value={draft.system.panelModel} onChange={onSystemChange} />
                                        </label>
                                    </>
                                )}
                                {(solarEnabled || batteryEnabled) && (
                                    <>
                                        <label>
                                            Inverter type <span className="quote-optional">(optional)</span>
                                            <select name="inverterType" value={draft.system.inverterType} onChange={onSystemChange}>
                                                <option value="">Choose…</option>
                                                {INVERTER_TYPES.map(([code, name]) => (
                                                    <option key={code} value={code}>{name}</option>
                                                ))}
                                            </select>
                                        </label>
                                        <label>
                                            Inverter model <span className="quote-optional">(optional)</span>
                                            <input name="inverterModel" value={draft.system.inverterModel} onChange={onSystemChange} />
                                        </label>
                                    </>
                                )}
                                {batteryEnabled && (
                                    <>
                                        <label>
                                            Battery capacity (kWh) <span className="quote-optional">(optional)</span>
                                            <input
                                                name="batteryCapacity"
                                                type="number"
                                                min="0"
                                                step="any"
                                                placeholder="e.g. 10 or 13.5"
                                                value={draft.system.batteryCapacity}
                                                onChange={onSystemChange}
                                            />
                                        </label>
                                        <label>
                                            Battery model <span className="quote-optional">(optional)</span>
                                            <input name="batteryModel" value={draft.system.batteryModel} onChange={onSystemChange} />
                                        </label>
                                    </>
                                )}
                                {evEnabled && (
                                    <label>
                                        EV charger model / specs <span className="quote-optional">(optional)</span>
                                        <input name="evChargerModel" placeholder="e.g. 7 kW single-phase" value={draft.system.evChargerModel || ''} onChange={onSystemChange} />
                                    </label>
                                )}
                                {heatPumpEnabled && (
                                    <label>
                                        Hot water heat pump model <span className="quote-optional">(optional)</span>
                                        <input name="heatPumpModel" placeholder="e.g. 270L all-in-one" value={draft.system.heatPumpModel || ''} onChange={onSystemChange} />
                                    </label>
                                )}
                                {airConEnabled && (
                                    <label>
                                        Air conditioning specs <span className="quote-optional">(optional)</span>
                                        <input name="airConModel" placeholder="e.g. 7.1 kW split system" value={draft.system.airConModel || ''} onChange={onSystemChange} />
                                    </label>
                                )}
                                {solarEnabled && (
                                    <div className="quote-derived">
                                        <span>System size (calculated)</span>
                                        <strong>
                                            {solarSizeKw(draft) > 0
                                                ? `${solarSizeKw(draft)} kW from ${draft.roof.panelCount} panels`
                                                : 'Enter panel count and optional wattage'}
                                        </strong>
                                    </div>
                                )}
                            </div>
                        </>
                    )}

                    {step === ITEMS_STEP && (
                        <>
                            <p className="quote-intro">
                                Add optional extras such as a bollard, canopy, smoke alarm or concrete slab. Skip this step if the quote is only the system.
                            </p>
                            <div className="quote-add-row" role="group" aria-label="Add an optional item">
                                {OPTIONAL_ITEM_PRESETS.map((preset) => (
                                    <button key={preset.label} type="button" className="quote-chip" onClick={() => addItem(preset)}>
                                        + {preset.label}
                                    </button>
                                ))}
                            </div>

                            {draft.items.length === 0 ? (
                                <div className="quote-empty">No optional items added.</div>
                            ) : (
                                <div className="quote-item-list">
                                    {draft.items.map((item) => (
                                        <div className="quote-item" key={item.id}>
                                            <label>
                                                <span className="field-label">Item name<span className="required-mark" aria-hidden="true">*</span></span>
                                                <input
                                                    name="name"
                                                    value={item.name}
                                                    onChange={(event) => updateItem(item.id, event.target.name, event.target.value)}
                                                    required
                                                />
                                            </label>
                                            <label>
                                                <span className="field-label">{item.unit === 'm' ? 'Length (metres)' : 'Quantity'}<span className="required-mark" aria-hidden="true">*</span></span>
                                                <input
                                                    name="quantity"
                                                    type="number"
                                                    min={item.unit === 'm' ? '0.1' : '1'}
                                                    step={item.unit === 'm' ? 'any' : '1'}
                                                    value={item.quantity}
                                                    onChange={(event) => updateItem(item.id, event.target.name, event.target.value)}
                                                    required
                                                />
                                            </label>
                                            <button type="button" className="quote-remove" onClick={() => removeItem(item.id)} aria-label={`Remove ${item.name || 'item'}`}>
                                                Remove
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}

                            <h3 className="quote-subhead">Board upgrades</h3>
                            {[
                                {
                                    key: 'switchboard',
                                    title: 'Switchboard upgrade',
                                    checked: Boolean(draft.switchboard?.needed),
                                    description: draft.switchboard?.description || '',
                                    onChange: onSwitchboardChange,
                                    placeholder: 'e.g. Replace main switchboard / upgrade isolator',
                                },
                                {
                                    key: 'subboard',
                                    title: 'Sub-board upgrade',
                                    checked: Boolean(draft.subboard?.needed),
                                    description: draft.subboard?.description || '',
                                    onChange: onSubboardChange,
                                    placeholder: 'e.g. Install dedicated sub-board for battery/inverter',
                                },
                            ].map((board) => (
                                <div key={board.key} className="quote-board-option">
                                    <label className="quote-checkbox">
                                        <input type="checkbox" name="needed" checked={board.checked} onChange={board.onChange} />
                                        <span>{board.title} is needed</span>
                                    </label>
                                    {board.checked && (
                                        <div className="quote-form-grid quote-switchboard">
                                            <label className="quote-full-width">
                                                {board.title} notes <span className="quote-optional">(optional)</span>
                                                <input
                                                    name="description"
                                                    maxLength="120"
                                                    placeholder={board.placeholder}
                                                    value={board.description}
                                                    onChange={board.onChange}
                                                />
                                            </label>
                                        </div>
                                    )}
                                </div>
                            ))}
                        </>
                    )}

                    {step === PRICING_STEP && (
                        <>
                            <p className="quote-intro">
                                Review what has been added to this proposal and enter the combined final price and rebate structure (all optional).
                            </p>

                            <h3 className="quote-subhead">What&apos;s included in this proposal</h3>
                            <PricingTable lines={pricing.lines} />

                            <h3 className="quote-subhead">Total price (A$)</h3>
                            <div className="quote-form-grid quote-price-grid">
                                <label>
                                    Price basis
                                    <select name="priceMode" value={draft.prices.priceMode || 'after_rebate'} onChange={onPriceChange}>
                                        {PRICE_MODES.map(([code, label]) => (
                                            <option key={code} value={code}>{label}</option>
                                        ))}
                                    </select>
                                </label>
                                <label>
                                    {draft.prices.priceMode === 'after_rebate'
                                        ? 'Total price (after rebate)'
                                        : 'Total price (before rebate)'}{' '}
                                    <span className="quote-optional">(optional)</span>
                                    <input name="totalPrice" type="number" min="0" step="any" value={draft.prices.totalPrice} onChange={onPriceChange} />
                                </label>
                            </div>

                            <h3 className="quote-subhead">
                                Rebates &amp; government finance (A$)
                                <span className="estimate-tag">Estimate</span>
                            </h3>
                            {!solarEnabled && !batteryEnabled && (
                                <p className="quote-note">
                                    Solar PV and Battery are not selected in Services, so Federal Solar/Battery STCs are not applied.
                                </p>
                            )}
                            <div className="quote-form-grid quote-price-grid">
                                <label>
                                    CER rebate zone
                                    <CerZoneSelect
                                        value={draft.roof.cerZone}
                                        postcode={draft.details.postcode}
                                        state={draft.details.state}
                                        onChange={onRoofChange}
                                    />
                                    <span className="stc-helper">
                                        {solarEnabled
                                            ? 'Sets the solar STC count and generation estimate'
                                            : 'Recorded for this installation; no solar rebate applies'}
                                    </span>
                                </label>
                                {solarEnabled && (
                                    <label>
                                        Federal Solar STCs <span className="quote-optional">(optional)</span>
                                        <input name="solarStc" type="number" min="0" step="any" value={draft.prices.solarStc} onChange={onPriceChange} />
                                        <span className="stc-helper">
                                            {performance.stc.solarCount > 0 ? (
                                                <>
                                                    Calculated: {performance.stc.solarCount} STCs × {money(performance.stc.stcPrice)} = {money(performance.stc.solarValue)}
                                                    {toNumber(draft.prices.solarStc) !== performance.stc.solarValue && (
                                                        <button type="button" onClick={() => applyCalculated('solarStc', performance.stc.solarValue)}>Use</button>
                                                    )}
                                                </>
                                            ) : 'Enter panels and postcode to calculate'}
                                        </span>
                                    </label>
                                )}
                                {batteryEnabled && (
                                    <label>
                                        Federal Battery STCs <span className="quote-optional">(optional)</span>
                                        <input name="batteryIncentive" type="number" min="0" step="any" value={draft.prices.batteryIncentive} onChange={onPriceChange} />
                                        <span className="stc-helper">
                                            {performance.stc.batteryCount > 0 ? (
                                                <>
                                                    Calculated: {performance.stc.batteryCount} STCs × {money(performance.stc.stcPrice)} = {money(performance.stc.batteryValue)}
                                                    {toNumber(draft.prices.batteryIncentive) !== performance.stc.batteryValue && (
                                                        <button type="button" onClick={() => applyCalculated('batteryIncentive', performance.stc.batteryValue)}>Use</button>
                                                    )}
                                                </>
                                            ) : 'Add a battery of 5 kWh or more to calculate'}
                                        </span>
                                    </label>
                                )}
                                {(solarEnabled || batteryEnabled) && (
                                    <label>
                                        STC price (A$ per certificate)
                                        <input name="stcPrice" type="number" min="0" step="any" value={draft.savings.stcPrice} onChange={onSavingsChange} />
                                        <span className="stc-helper">
                                            Zone {performance.zone} · {performance.stc.deemingYears}-year deeming period
                                        </span>
                                    </label>
                                )}
                                {batteryEnabled && (
                                    <label>
                                        Battery STC factor (per usable kWh)
                                        <input name="batteryStcFactor" type="number" min="0" step="any" value={draft.savings.batteryStcFactor} onChange={onSavingsChange} />
                                        <span className="stc-helper">Check the current CER factor before quoting</span>
                                    </label>
                                )}
                                <label>
                                    Payment method
                                    <select name="paymentType" value={draft.prices.paymentType || 'direct'} onChange={onPriceChange}>
                                        {PAYMENT_TYPES.map(([code, label]) => (
                                            <option key={code} value={code}>{label}</option>
                                        ))}
                                    </select>
                                </label>
                                {draft.prices.paymentType === 'finance' && (
                                    <>
                                        <label>
                                            <span className="field-label">Monthly repayment (A$)<span className="required-mark" aria-hidden="true">*</span></span>
                                            <input name="financeMonthly" type="number" min="0" step="any" value={draft.prices.financeMonthly} onChange={onPriceChange} required />
                                        </label>
                                        <label>
                                            <span className="field-label">Tenure (months)<span className="required-mark" aria-hidden="true">*</span></span>
                                            <input
                                                name="financeTermMonths"
                                                type="number"
                                                min="1"
                                                max="360"
                                                step="1"
                                                placeholder="e.g. 60"
                                                value={draft.prices.financeTermMonths}
                                                onChange={onPriceChange}
                                                required
                                            />
                                            {formatTenure(draft.prices.financeTermMonths) && (
                                                <span className="stc-helper">{formatTenure(draft.prices.financeTermMonths)}</span>
                                            )}
                                        </label>
                                    </>
                                )}
                                <label>
                                    Commission (adds to price) <span className="quote-optional">(optional)</span>
                                    <input name="commission" type="number" min="0" step="any" value={draft.prices.commission} onChange={onPriceChange} />
                                </label>
                                <label>
                                    Discount (reduces price) <span className="quote-optional">(optional)</span>
                                    <input name="discount" type="number" min="0" step="any" value={draft.prices.discount} onChange={onPriceChange} />
                                </label>
                            </div>

                            {draft.prices.paymentType !== 'finance' && (
                                <>
                                    <h3 className="quote-subhead">Payment schedule (A$)</h3>
                                    <div className="quote-form-grid quote-price-grid quote-schedule-grid">
                                        <label>
                                            Deposit due to commence work <span className="quote-optional">(optional)</span>
                                            <input name="deposit" type="number" min="0" step="any" value={draft.prices.deposit} onChange={onPriceChange} />
                                            <span className="stc-helper">Currently {money(pricing.paymentSchedule.deposit)}</span>
                                        </label>
                                        <label>
                                            Stock delivery <span className="quote-optional">(optional)</span>
                                            <input name="stockDelivery" type="number" min="0" step="any" value={draft.prices.stockDelivery} onChange={onPriceChange} />
                                            <span className="stc-helper">Currently {money(pricing.paymentSchedule.stockDelivery)}</span>
                                        </label>
                                        <label>
                                            Balance on installation <span className="quote-optional">(optional)</span>
                                            <input name="balance" type="number" min="0" step="any" value={draft.prices.balance} onChange={onPriceChange} />
                                            <span className="stc-helper">Currently {money(pricing.paymentSchedule.balance)}</span>
                                        </label>
                                    </div>
                                    <p className="quote-note">
                                        Blank stages use the default: a A$100 deposit, then the rest split evenly. If you enter only stock delivery or balance, the other takes what is left.
                                    </p>
                                    {pricing.paymentSchedule.error && (
                                        <div className="quote-error" role="alert">{pricing.paymentSchedule.error}</div>
                                    )}
                                </>
                            )}

                            {solarEnabled && (
                                <>
                                    <h3 className="quote-subhead">State support (Solar Victoria)</h3>
                                    <div className="state-support-list">
                                        <label className="quote-checkbox">
                                            <input
                                                type="checkbox"
                                                name="solarVicRebate"
                                                checked={Boolean(draft.prices.solarVicRebate)}
                                                onChange={handleSolarVicToggle}
                                            />
                                            <span>
                                                Solar Victoria rebate
                                                <small className="quote-optional"> — 50% of eligible solar cost after discounts, up to A$1,400</small>
                                            </span>
                                        </label>
                                        <label className="quote-checkbox">
                                            <input
                                                type="checkbox"
                                                name="solarVicLoan"
                                                checked={Boolean(draft.prices.solarVicLoan)}
                                                onChange={handleSolarVicToggle}
                                            />
                                            <span>
                                                Solar Victoria interest-free loan
                                                <small className="quote-optional"> — Matches eligible rebate up to A$1,400 (repayable finance)</small>
                                            </span>
                                        </label>
                                    </div>
                                    <p className="quote-note">
                                        Rebate and loan figures are estimates subject to eligibility and approval.
                                    </p>
                                </>
                            )}

                            <QuoteSummaryCard pricing={pricing} />
                        </>
                    )}

                    {step === SAVINGS_STEP && (
                        <>
                            <p className="quote-intro">
                                Estimated generation, bill savings and payback. Use the rates from the customer&apos;s bill for the most accurate numbers.
                            </p>
                            {toNumber(draft.details.monthlyBill) <= 0 && (
                                <div className="quote-error" role="status">
                                    Add the customer&apos;s average monthly bill in step 1 to calculate savings and payback.
                                </div>
                            )}
                            <div className="quote-form-grid">
                                <label>
                                    Electricity price (A$ per kWh)
                                    <input name="importRate" type="number" min="0" step="any" value={draft.savings.importRate} onChange={onSavingsChange} />
                                </label>
                                <label>
                                    Feed-in tariff (A$ per kWh)
                                    <input name="feedIn" type="number" min="0" step="any" value={draft.savings.feedIn} onChange={onSavingsChange} />
                                </label>
                                <label>
                                    Daily supply charge (A$)
                                    <input name="supplyCharge" type="number" min="0" step="any" value={draft.savings.supplyCharge} onChange={onSavingsChange} />
                                </label>
                                <label>
                                    Solar used during the day (%)
                                    <input name="selfConsumptionPct" type="number" min="0" max="100" step="any" value={draft.savings.selfConsumptionPct} onChange={onSavingsChange} />
                                    <span className="stc-helper">About 30–40% for most homes; higher if someone is home in the day</span>
                                </label>
                                <label>
                                    Yearly electricity price rise (%)
                                    <input name="escalationPct" type="number" min="0" max="15" step="any" value={draft.savings.escalationPct} onChange={onSavingsChange} />
                                </label>
                                <div className="quote-derived">
                                    <span>Tariff defaults</span>
                                    <button type="button" className="secondary-button" onClick={resetTariffs}>
                                        Use typical {draft.details.state} rates
                                    </button>
                                </div>
                            </div>

                            <h3 className="quote-subhead">
                                What the customer will see
                                <span className="estimate-tag">Estimate</span>
                            </h3>
                            <SavingsPanel performance={performance} showPayback={false} />
                        </>
                    )}

                    {step === PREVIEW_STEP && (
                        <>
                            <p className="quote-intro">Check the proposal before saving. Saving creates a draft in this app.</p>

                            <div className="preview-grid">
                                <div className="preview-card">
                                    <h3>Customer</h3>
                                    <p className="preview-name">{draft.details.customer || 'Not provided'}</p>
                                    <p>{draft.details.email}</p>
                                    {draft.details.phone && <p>{draft.details.phone}</p>}
                                    <p>{draft.details.address}</p>
                                    <p>{draft.details.suburb} {labelFor(STATES, draft.details.state)} {draft.details.postcode}</p>
                                    <p>
                                        {labelFor(PHASE_OPTIONS, draft.details.electricalPhase) ?? 'Phase not provided'} ·{' '}
                                        {labelFor(STOREY_OPTIONS, draft.details.storeys) ?? 'Storey not provided'}
                                    </p>
                                </div>
                                <div className="preview-card">
                                    <h3>System &amp; services</h3>
                                    <p className="preview-name">
                                        {services
                                            .map((id) => SERVICE_OPTIONS.find((item) => item.id === id)?.label || id)
                                            .join(' + ') || 'Not selected'}
                                    </p>
                                    {solarEnabled && (
                                        <>
                                            <p>
                                                Solar: {solarSizeKw(draft) > 0 ? `${solarSizeKw(draft)} kW · ` : ''}
                                                {draft.roof.panelCount ? `${draft.roof.panelCount} panels` : 'Panel count not set'}
                                            </p>
                                            <p>
                                                Panels: {[
                                                    labelFor(SOLAR_BRANDS, draft.system.panelBrand) || draft.system.panelBrand,
                                                    draft.system.panelModel,
                                                ].filter(Boolean).join(' · ') || 'Not provided'}
                                                {draft.system.panelWatts ? ` (${draft.system.panelWatts} W)` : ''}
                                            </p>
                                            <p>
                                                Roof: {roofTypeLabel(draft.roof.roofType) ?? 'Not provided'}
                                            </p>
                                        </>
                                    )}
                                    {(solarEnabled || batteryEnabled) && (
                                        <p>
                                            Inverter: {[
                                                labelFor(INVERTER_TYPES, draft.system.inverterType),
                                                draft.system.inverterModel,
                                            ].filter(Boolean).join(' · ') || 'Not provided'}
                                        </p>
                                    )}
                                    {batteryEnabled && (
                                        <p>
                                            Battery: {formatBatteryCapacity(draft.system.batteryCapacity)}
                                            {draft.system.batteryModel ? `, ${draft.system.batteryModel}` : ''}
                                        </p>
                                    )}
                                    {evEnabled && draft.system.evChargerModel && (
                                        <p>EV charger: {draft.system.evChargerModel}</p>
                                    )}
                                    {heatPumpEnabled && draft.system.heatPumpModel && (
                                        <p>Hot water heat pump: {draft.system.heatPumpModel}</p>
                                    )}
                                    {airConEnabled && draft.system.airConModel && (
                                        <p>Air conditioning: {draft.system.airConModel}</p>
                                    )}
                                    <p>
                                        Switchboard upgrade: {describeSwitchboard(draft.switchboard)}
                                    </p>
                                    <p>
                                        Sub-board upgrade: {describeSwitchboard(draft.subboard)}
                                    </p>
                                </div>
                                {companyProfile && (
                                    <div className="preview-card quote-full-width">
                                        <h3>Prepared by</h3>
                                        <p className="preview-name">{companyProfile.name}</p>
                                        <p>
                                            {[
                                                companyProfile.abn && `ABN ${companyProfile.abn}`,
                                                companyProfile.contact_name,
                                                companyProfile.contact_email,
                                                companyProfile.contact_phone,
                                            ]
                                                .filter(Boolean)
                                                .join(' · ') || 'Company contact details not configured'}
                                        </p>
                                    </div>
                                )}
                            </div>

                            <h3 className="quote-subhead">What&apos;s included</h3>
                            <PricingTable lines={pricing.lines} />

                            <QuoteSummaryCard pricing={pricing} />

                            {solarEnabled && (
                                <>
                                    <h3 className="quote-subhead">Generation &amp; savings</h3>
                                    <SavingsPanel performance={performance} showPayback={false} />
                                </>
                            )}

                            <h3 className="quote-subhead">What the customer receives</h3>
                            <div className="delivery-mode-grid" role="radiogroup" aria-label="Customer delivery mode">
                                {DELIVERY_MODES.map(([code, label]) => {
                                    const active = (draft.agreement?.deliveryMode || 'agreement') === code
                                    return (
                                        <button
                                            key={code}
                                            type="button"
                                            className={`delivery-mode-card ${active ? 'is-active' : ''}`}
                                            onClick={() => setDraft((current) => ({
                                                ...current,
                                                agreement: { ...current.agreement, deliveryMode: code },
                                            }))}
                                        >
                                            <strong>{label}</strong>
                                            <span>
                                                {code === 'agreement'
                                                    ? 'Customer can review and accept the agreement online'
                                                    : 'Price and system estimate only, no online signing'}
                                            </span>
                                        </button>
                                    )
                                })}
                            </div>

                            <h3 className="quote-subhead">Agreement details &amp; notes</h3>
                            <div className="quote-form-grid">
                                <label className="quote-full-width">
                                    Strata approval
                                    <select name="strataApproval" value={draft.agreement?.strataApproval || 'not_applicable'} onChange={onAgreementChange}>
                                        {STRATA_OPTIONS.map(([code, name]) => (
                                            <option key={code} value={code}>{name}</option>
                                        ))}
                                    </select>
                                </label>
                                <label>
                                    Agreement valid from <span className="quote-optional">(optional)</span>
                                    <input
                                        type="date"
                                        name="validFrom"
                                        value={draft.agreement?.validFrom || ''}
                                        onChange={onAgreementChange}
                                    />
                                </label>
                                <label>
                                    Agreement valid to <span className="quote-optional">(optional)</span>
                                    <input
                                        type="date"
                                        name="validUntil"
                                        min={draft.agreement?.validFrom || undefined}
                                        value={draft.agreement?.validUntil || ''}
                                        onChange={onAgreementChange}
                                    />
                                </label>
                                <label className="quote-full-width">
                                    Special conditions (Schedule 1) <span className="quote-optional">(optional — defaults to 3-day termination clause)</span>
                                    <textarea
                                        name="specialConditions"
                                        rows="2"
                                        placeholder={DEFAULT_SPECIAL_CONDITIONS}
                                        value={draft.agreement?.specialConditions || ''}
                                        onChange={onAgreementChange}
                                    />
                                </label>
                                <label>
                                    Note for the customer <span className="quote-optional">(shown on quote)</span>
                                    <textarea name="customerNote" rows="3" value={draft.agreement?.customerNote || ''} onChange={onAgreementChange} />
                                </label>
                                <label>
                                    Internal note <span className="quote-optional">(only your team sees this)</span>
                                    <textarea name="internalNote" rows="3" value={draft.agreement?.internalNote || ''} onChange={onAgreementChange} />
                                </label>
                            </div>

                            <h3 className="quote-subhead">Customer proposal link</h3>
                            <div className="quote-form-grid">
                                <label className="quote-full-width">
                                    Custom link slug <span className="quote-optional">(optional — e.g. rakesh-solar)</span>
                                    <div className="link-edit-row">
                                        <span className="link-edit-prefix">{window.location.origin}/p/</span>
                                        <input
                                            name="shareToken"
                                            placeholder="auto-generated if left blank"
                                            value={draft.shareToken || ''}
                                            onChange={(e) => setDraft((current) => ({ ...current, shareToken: e.target.value }))}
                                        />
                                    </div>
                                </label>
                            </div>

                            <div className="quote-not-connected">
                                <strong>Signing &amp; deposit</strong>
                                <p>
                                    {(draft.agreement?.deliveryMode || 'agreement') === 'agreement'
                                        ? `The customer signs online from their proposal link, then pays the ${money(pricing.depositDue)} deposit by card through Stripe (when Stripe is set up). Once signed, the proposal is locked.`
                                        : 'Simple estimates cannot be signed or paid online. Choose "Quote and agreement" above to enable this.'}
                                </p>
                            </div>
                        </>
                    )}

                    {saveError && <div className="quote-error" role="alert">{saveError}</div>}

                    <footer className="quote-form-footer">
                        {step > 0 ? (
                            <button className="quote-cancel" type="button" onClick={() => goToStep(step - 1)} disabled={saving}>
                                Back
                            </button>
                        ) : (
                            <button className="quote-cancel" type="button" onClick={onClose}>Cancel</button>
                        )}
                        {isLastStep && (
                            <button className="quote-cancel" type="submit" value="draft" disabled={saving}>
                                {saving && saveMode === 'draft'
                                    ? 'Saving…'
                                    : (isEditing ? 'Save changes' : 'Save draft proposal')}
                            </button>
                        )}
                        <button className="quote-continue" type="submit" value={isLastStep ? 'email' : 'next'} disabled={saving}>
                            {isLastStep
                                ? (saving && saveMode === 'email' ? 'Sending email…' : 'Save & email to customer')
                                : 'Continue'} <span>→</span>
                        </button>
                    </footer>
                </form>
            </section>
        </div>
    )
}
