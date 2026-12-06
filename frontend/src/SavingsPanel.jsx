import { useState } from 'react'
import { money } from './lib/proposal.js'
import { MONTH_LABELS } from './lib/solarEstimate.js'
import './SavingsPanel.css'

const kwh = (value) => `${Math.round(value || 0).toLocaleString('en-AU')} kWh`

function MonthlyProductionChart({ monthlyKwh }) {
    const [hover, setHover] = useState(null)
    if (!monthlyKwh || monthlyKwh.length !== 12) return null

    const width = 600
    const height = 210
    const pad = { top: 16, right: 8, bottom: 26, left: 44 }
    const plotW = width - pad.left - pad.right
    const plotH = height - pad.top - pad.bottom
    const rawMax = Math.max(...monthlyKwh, 1)
    const step = 10 ** Math.floor(Math.log10(rawMax))
    const niceMax = Math.ceil(rawMax / (step / 2)) * (step / 2)
    const ticks = [0, niceMax / 2, niceMax]
    const slot = plotW / 12
    const barW = Math.min(30, slot - 8)
    const y = (v) => pad.top + plotH - (v / niceMax) * plotH

    const barPath = (x, top, w, bottom) => {
        const r = Math.min(4, (bottom - top) / 2, w / 2)
        return `M${x},${bottom} V${top + r} Q${x},${top} ${x + r},${top} H${x + w - r} Q${x + w},${top} ${x + w},${top + r} V${bottom} Z`
    }

    return (
        <figure className="savings-chart">
            <figcaption>Estimated solar generation by month (kWh)</figcaption>
            <div className="savings-chart-frame">
                <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Bar chart of estimated monthly solar generation">
                    {ticks.map((t) => (
                        <g key={t}>
                            <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} className="savings-grid" />
                            <text x={pad.left - 6} y={y(t) + 4} textAnchor="end" className="savings-axis">
                                {Math.round(t).toLocaleString('en-AU')}
                            </text>
                        </g>
                    ))}
                    {monthlyKwh.map((value, i) => {
                        const x = pad.left + i * slot + (slot - barW) / 2
                        const top = y(value)
                        const bottom = y(0)
                        return (
                            <g key={MONTH_LABELS[i]}>
                                {value > 0 && (
                                    <path
                                        d={barPath(x, top, barW, bottom)}
                                        className={`savings-bar ${hover === i ? 'is-hover' : ''}`}
                                    />
                                )}
                                <text x={x + barW / 2} y={height - 8} textAnchor="middle" className="savings-axis">
                                    {MONTH_LABELS[i]}
                                </text>
                                <rect
                                    x={pad.left + i * slot}
                                    y={pad.top}
                                    width={slot}
                                    height={plotH}
                                    fill="transparent"
                                    onMouseEnter={() => setHover(i)}
                                    onMouseLeave={() => setHover(null)}
                                    onFocus={() => setHover(i)}
                                    onBlur={() => setHover(null)}
                                    tabIndex={0}
                                    aria-label={`${MONTH_LABELS[i]}: ${kwh(value)}`}
                                />
                            </g>
                        )
                    })}
                </svg>
                {hover !== null && (
                    <div
                        className="savings-tooltip"
                        style={{
                            left: `${((pad.left + hover * slot + slot / 2) / width) * 100}%`,
                            top: `${(y(monthlyKwh[hover]) / height) * 100}%`,
                        }}
                    >
                        <strong>{MONTH_LABELS[hover]}</strong>
                        <span>{kwh(monthlyKwh[hover])}</span>
                    </div>
                )}
            </div>
            <details className="savings-table-toggle">
                <summary>Show as table</summary>
                <table className="pricing-table">
                    <thead>
                        <tr>
                            <th scope="col">Month</th>
                            <th scope="col" className="num">Generation</th>
                        </tr>
                    </thead>
                    <tbody>
                        {monthlyKwh.map((value, i) => (
                            <tr key={MONTH_LABELS[i]}>
                                <td>{MONTH_LABELS[i]}</td>
                                <td className="num">{kwh(value)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </details>
        </figure>
    )
}

// `performance` comes from calculatePerformance() or performanceFromSaved().
export default function SavingsPanel({ performance, audience = 'installer', showPayback = true }) {
    if (!performance || !performance.production || performance.production.annualKwh <= 0) {
        return (
            <p className="pricing-empty">
                {audience === 'customer'
                    ? 'Generation and savings estimates are not available for this proposal.'
                    : 'Enter the panel count and wattage to see generation and savings estimates.'}
            </p>
        )
    }

    const { production, savings } = performance
    const payback = savings?.paybackYears
    const escalationPct = performance?.settings?.escalationPct

    return (
        <div className="savings-panel">
            <div className="savings-tiles">
                <div className="savings-tile">
                    <span>Yearly generation</span>
                    <strong>{kwh(production.annualKwh)}</strong>
                    <small>About {production.dailyAverageKwh} kWh a day</small>
                </div>
                <div className="savings-tile">
                    <span>First-year savings</span>
                    <strong>{savings ? money(savings.year1Savings) : '—'}</strong>
                    <small>{savings ? `About ${money(savings.monthlySavings)} a month` : 'Needs the monthly bill'}</small>
                </div>
                {showPayback && (
                    <div className="savings-tile is-highlight">
                        <span>Payback period</span>
                        <strong>{payback !== null && payback !== undefined ? `${payback} years` : '—'}</strong>
                        <small>{savings?.netCost > 0 ? `On ${money(savings.netCost)} outlay` : 'Needs a price'}</small>
                    </div>
                )}
                <div className="savings-tile">
                    <span>25-year savings</span>
                    <strong>{savings ? money(Math.round(savings.savings25yr)) : '—'}</strong>
                    <small>
                        {savings?.roiPct !== null && savings?.roiPct !== undefined
                            ? `${savings.roiPct}% return on cost`
                            : escalationPct !== null && escalationPct !== undefined
                                ? `Includes ${escalationPct}% yearly price rises`
                                : 'Includes yearly price rises'}
                    </small>
                </div>
            </div>

            {savings && (
                <div className="savings-bill">
                    <div>
                        <span>Average bill now</span>
                        <strong>{money(savings.billBeforeMonthly)}/month</strong>
                    </div>
                    <span className="savings-bill-arrow" aria-hidden="true">→</span>
                    <div>
                        <span>Estimated bill with solar</span>
                        <strong>
                            {savings.billCreditMonthly > 0
                                ? `${money(savings.billCreditMonthly)}/month credit`
                                : `${money(savings.billAfterMonthly)}/month`}
                        </strong>
                    </div>
                </div>
            )}

            <MonthlyProductionChart monthlyKwh={production.monthlyKwh} />

            {savings && (
                <dl className="savings-split">
                    <div>
                        <dt>Used in your home</dt>
                        <dd>{kwh(savings.selfUsedKwh)}</dd>
                    </div>
                    {savings.batteryDeliveredKwh > 0 && (
                        <div>
                            <dt>Stored and used at night</dt>
                            <dd>{kwh(savings.batteryDeliveredKwh)}</dd>
                        </div>
                    )}
                    <div>
                        <dt>Sent to the grid</dt>
                        <dd>{kwh(savings.exportedKwh)}</dd>
                    </div>
                    <div>
                        <dt>Share of your usage covered</dt>
                        <dd>{savings.usageCoveredPct}%</dd>
                    </div>
                    <div>
                        <dt>CO₂ avoided each year</dt>
                        <dd>{performance.co2TonnesPerYear} t</dd>
                    </div>
                </dl>
            )}

            <p className="quote-note">
                Estimates use Clean Energy Regulator zone {performance.zone} output, roof direction and shading.
                Savings assume current tariffs rising {escalationPct ?? 10}% a year and 0.5% yearly panel degradation. Actual results
                depend on weather, usage habits and retailer rates.
            </p>
        </div>
    )
}
