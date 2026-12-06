import './ProposalSystemSummary.css'

// Plain-language system summary shown at the top of the customer's system tab.
// It uses only saved proposal data and the performance estimate. No product
// photos are shown. Solar-only figures appear only when panels are included.

function fmt(value, digits = 0) {
    return Number(value || 0).toLocaleString('en-AU', { maximumFractionDigits: digits })
}

function inverterLabel(type) {
    if (type === 'hybrid') return 'Hybrid inverter'
    if (type === 'string') return 'String inverter'
    return 'Inverter'
}

export default function ProposalSystemSummary({ system, performance, hasSolar, hasBattery }) {
    const kw = Number(system.solar_size_kw) || 0
    const panelCount = Number(system.panel_count) || 0
    const panelWatts = Number(system.panel_watts) || 0
    const batteryKwh = Number(system.battery_capacity_kwh) || 0
    const production = performance?.production
    const annualKwh = production?.annualKwh || 0

    const showSolar = hasSolar && (kw > 0 || panelCount > 0)
    const showBattery = hasBattery && batteryKwh > 0
    const showInverter = (hasSolar || hasBattery) && Boolean(system.inverter_model || system.inverter_type)

    const panelBrand = [system.panel_brand, system.panel_model].filter(Boolean).join(' ')

    return (
        <section className="system-summary" aria-labelledby="system-summary-title">
            <header className="system-summary-head">
                <p className="system-summary-eyebrow">System details</p>
                <h3 id="system-summary-title">Your system at a glance</h3>
                <p>The key numbers for your installation, in plain language.</p>
            </header>

            <div className="system-tiles">
                {showSolar && (
                    <div className="system-tile">
                        <span>Solar size</span>
                        <strong>{kw > 0 ? `${fmt(kw, 2)} kW` : 'Solar panels'}</strong>
                        <small>
                            {panelCount > 0
                                ? `${panelCount} panels${panelWatts ? ` × ${panelWatts} W` : ''} · DC capacity`
                                : 'DC capacity'}
                        </small>
                    </div>
                )}
                {showBattery && (
                    <div className="system-tile">
                        <span>Battery</span>
                        <strong>{`${fmt(batteryKwh, 2)} kWh`}</strong>
                        <small>Battery capacity</small>
                    </div>
                )}
                {showSolar && (
                    <div className="system-tile is-highlight">
                        <span>Estimated yearly output</span>
                        <strong>{annualKwh > 0 ? `${fmt(annualKwh)} kWh` : '—'}</strong>
                        <small>
                            {production?.dailyAverageKwh
                                ? `About ${fmt(production.dailyAverageKwh, 1)} kWh a day on average`
                                : 'Needs panel details'}
                        </small>
                    </div>
                )}
            </div>

            <div className="system-equipment">
                {showSolar && (
                    <article className="system-equipment-card">
                        <span className="system-equipment-badge" aria-hidden="true">PV</span>
                        <div>
                            <h4>Solar panels</h4>
                            <strong>{panelCount > 0 ? `${panelCount} × ${panelWatts || '—'} W` : 'Panels to be confirmed'}</strong>
                            <p>{panelBrand || 'Panel model to be confirmed'}</p>
                        </div>
                    </article>
                )}
                {showInverter && (
                    <article className="system-equipment-card">
                        <span className="system-equipment-badge" aria-hidden="true">INV</span>
                        <div>
                            <h4>Inverter</h4>
                            <strong>{system.inverter_model || inverterLabel(system.inverter_type)}</strong>
                            <p>{inverterLabel(system.inverter_type)}</p>
                        </div>
                    </article>
                )}
                {hasBattery && (
                    <article className="system-equipment-card">
                        <span className="system-equipment-badge" aria-hidden="true">BAT</span>
                        <div>
                            <h4>Battery</h4>
                            <strong>{batteryKwh > 0 ? `${fmt(batteryKwh, 2)} kWh` : 'Battery storage'}</strong>
                            <p>{system.battery_model || 'Battery model to be confirmed'}</p>
                        </div>
                    </article>
                )}
            </div>

            {showSolar && (
                <p className="system-summary-note">
                    Output uses the Clean Energy Regulator zone rating for your postcode, adjusted for roof direction and
                    shading. Real generation changes with weather and how you use power.
                </p>
            )}
        </section>
    )
}
