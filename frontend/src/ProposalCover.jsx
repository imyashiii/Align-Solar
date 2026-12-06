import { formatDate, inferServicesFromSystem, money } from './lib/proposal.js'
import './ProposalCover.css'

// Customer-facing cover page for a proposal link. It opens before the tabs and
// is built only from data the public endpoint already returns.

const PANEL_TILE_LIMIT = 40

function daysUntil(isoDate) {
    if (!isoDate) return null
    const end = new Date(`${String(isoDate).slice(0, 10)}T23:59:59`)
    if (Number.isNaN(end.getTime())) return null
    return Math.ceil((end.getTime() - Date.now()) / 86400000)
}

function offerClock({ signed, days, validUntilIso }) {
    if (signed) return { text: 'Agreement signed', closed: true }
    if (days === null) return null
    if (days < 0) return { text: `Offer ended ${formatDate(validUntilIso)}`, closed: true }
    if (days === 0) return { text: 'Offer closes today', closed: false }
    if (days === 1) return { text: '1 day left to accept', closed: false }
    return { text: `${days} days left to accept`, closed: false }
}

// One tile per panel, so the roof is drawn from the real panel count.
function PanelField({ count }) {
    const shown = Math.min(count, PANEL_TILE_LIMIT)
    const hidden = count - shown
    const columns = count <= 12 ? 4 : count <= 24 ? 6 : 8
    return (
        <div
            className="cover-panels"
            style={{ '--cover-cols': columns }}
            role="img"
            aria-label={`${count} solar panels`}
        >
            {Array.from({ length: shown }, (_, index) => (
                <span key={index} className="cover-panel" />
            ))}
            {hidden > 0 && <span className="cover-panel-more">+{hidden}</span>}
        </div>
    )
}

const SERVICE_TITLES = {
    battery: 'Battery storage',
    ev_charger: 'EV charger',
    heat_pump: 'Hot water heat pump',
    air_con: 'Air conditioning',
}

const SERVICE_HEADLINES = {
    battery: 'Battery',
    ev_charger: 'EV charger',
    heat_pump: 'Heat pump',
    air_con: 'Air conditioning',
}

function ServiceIcon({ id }) {
    const props = {
        width: 24,
        height: 24,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
    }
    if (id === 'battery') {
        return (
            <svg {...props}>
                <rect x="2" y="7" width="17" height="10" rx="2" />
                <path d="M22 10v4" />
                <path d="M6 10v4M10 10v4M14 10v4" />
            </svg>
        )
    }
    if (id === 'ev_charger') {
        return (
            <svg {...props}>
                <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z" />
            </svg>
        )
    }
    if (id === 'heat_pump') {
        return (
            <svg {...props}>
                <path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z" />
            </svg>
        )
    }
    return (
        <svg {...props}>
            <path d="M3 9h11a3 3 0 1 0-3-3" />
            <path d="M3 15h15a3 3 0 1 1-3 3" />
        </svg>
    )
}

// Shown in place of the panel grid when solar is not part of the proposal.
function ServiceField({ tiles }) {
    const columns = tiles.length === 3 ? 3 : Math.min(2, tiles.length)
    return (
        <div className="cover-services" style={{ '--cover-cols': columns }}>
            {tiles.map((tile) => (
                <div key={tile.id} className="cover-service">
                    <span className="cover-service-icon">
                        <ServiceIcon id={tile.id} />
                    </span>
                    <strong>{tile.title}</strong>
                    <small>{tile.detail}</small>
                </div>
            ))}
        </div>
    )
}

function serviceTiles(system, services) {
    const batteryKwh = Number(system.battery_capacity_kwh) || 0
    const details = {
        battery: [batteryKwh > 0 ? `${batteryKwh} kWh` : null, system.battery_model].filter(Boolean).join(' · ') || 'Home battery',
        ev_charger: system.ev_charger_model || 'Home EV charging',
        heat_pump: system.heat_pump_model || 'Heat pump hot water',
        air_con: system.air_con_model || 'Heating and cooling',
    }
    return services
        .filter((id) => SERVICE_TITLES[id])
        .map((id) => ({ id, title: SERVICE_TITLES[id], detail: details[id] }))
}

export default function ProposalCover({
    company,
    system,
    customerName,
    address,
    referenceCode,
    issuedLabel,
    validUntilLabel,
    total,
    depositAmount,
    depositRequired,
    signed,
    depositPaid,
    showPath,
    onOpen,
}) {
    const kw = Math.round((Number(system.solar_size_kw) || 0) * 100) / 100
    const panelCount = Number(system.panel_count) || 0
    const panelWatts = Number(system.panel_watts) || 0
    const batteryKwh = Number(system.battery_capacity_kwh) || 0
    const services = inferServicesFromSystem(system)
    const solarSelected = services.includes('solar_pv')
    const showSolar = solarSelected && (kw > 0 || panelCount > 0)
    const hasBattery = batteryKwh > 0 || Boolean(system.battery_model)
    // Without solar, the cover shows the selected services instead of the panel grid.
    const tiles = solarSelected ? [] : serviceTiles(system, services)

    let headline = 'Solar system'
    if (showSolar) {
        headline = `${kw} kW solar`
    } else if (tiles.length > 0) {
        headline = tiles.length <= 2
            ? tiles.map((tile) => SERVICE_HEADLINES[tile.id]).join(' & ')
            : 'Home energy upgrades'
    }
    let subline = 'No solar panels in this proposal'
    if (solarSelected) {
        subline = 'Solar only, no battery'
        if (hasBattery) subline = batteryKwh > 0 ? `with ${batteryKwh} kWh battery storage` : 'with battery storage'
    }

    const clock = offerClock({ signed, days: daysUntil(system.valid_until), validUntilIso: system.valid_until })
    const preparedBy = company?.contact_name || company?.name || 'Your installer'
    const initial = (company?.name || 'A').trim().charAt(0).toUpperCase()

    const steps = [
        { label: 'Review the proposal', state: signed ? 'is-done' : 'is-current' },
        { label: 'Sign the agreement', state: signed ? 'is-done' : 'is-upcoming' },
        depositRequired
            ? {
                label: 'Pay the deposit',
                state: depositPaid ? 'is-done' : signed ? 'is-current' : 'is-upcoming',
            }
            : { label: 'No deposit needed', state: signed ? 'is-done' : 'is-upcoming' },
    ]

    return (
        <article className="proposal-cover" aria-labelledby="cover-title">
            <div className="cover-top">
                <div className="cover-brand">
                    <span className="cover-mark" aria-hidden="true">{initial}</span>
                    <div>
                        <strong>{company?.name || 'Your installer'}</strong>
                        <span>Solar proposal · {referenceCode}</span>
                    </div>
                </div>

                <div className="cover-headline">
                    <h2 id="cover-title" className="cover-title">{headline}</h2>
                    <p className="cover-sub">{subline}</p>
                </div>

                {showSolar && panelCount > 0 && (
                    <div className="cover-field">
                        <PanelField count={panelCount} />
                        <p className="cover-field-caption">
                            {panelCount} × {panelWatts} W panels
                        </p>
                    </div>
                )}

                {tiles.length > 0 && (
                    <div className="cover-field">
                        <ServiceField tiles={tiles} />
                    </div>
                )}

                {clock && (
                    <p className={`cover-clock ${clock.closed ? 'is-closed' : ''}`}>{clock.text}</p>
                )}
            </div>

            <div className="cover-body">
                <div className="cover-details">
                    <dl className="cover-facts">
                        <div>
                            <dt>Prepared for</dt>
                            <dd>{customerName}</dd>
                        </div>
                        <div>
                            <dt>Prepared by</dt>
                            <dd>{preparedBy}</dd>
                        </div>
                        <div className="is-wide">
                            <dt>Installation address</dt>
                            <dd>{address}</dd>
                        </div>
                        <div>
                            <dt>Issued</dt>
                            <dd>{issuedLabel}</dd>
                        </div>
                        <div>
                            <dt>Valid until</dt>
                            <dd>{validUntilLabel}</dd>
                        </div>
                    </dl>
                </div>

                <div className="cover-total">
                    <span>Estimated total</span>
                    <strong>{money(total)}</strong>
                    <small>
                        Including GST
                        {depositRequired && !depositPaid ? ` · deposit ${money(depositAmount)} on acceptance` : ''}
                    </small>
                    <button type="button" className="cover-open" onClick={onOpen}>
                        Open proposal <span aria-hidden="true">→</span>
                    </button>
                </div>
            </div>

            {showPath && (
                <ol className="cover-path" aria-label="Your next steps">
                    {steps.map((step, index) => (
                        <li key={step.label} className={step.state}>
                            <span className="cover-step-dot" aria-hidden="true">
                                {step.state === 'is-done' ? '✓' : index + 1}
                            </span>
                            {step.label}
                        </li>
                    ))}
                </ol>
            )}
        </article>
    )
}
