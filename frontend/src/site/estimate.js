// Shared estimate engine for the public calculator and the sample proposal.
// It calls the same functions as the app's proposal builder, so public
// numbers match what a saved proposal shows for the same inputs.

import { calculateSavings, calculateStcs, co2TonnesPerYear, estimateProduction, MONTH_LABELS } from '../lib/solarEstimate.js'
import { cerZoneForPostcode, money } from '../lib/proposal.js'

export function readNumber(value, fallback = 0) {
    const parsed = Number.parseFloat(value)
    return Number.isFinite(parsed) ? parsed : fallback
}

export function kwhText(value) {
    return `${Math.round(value || 0).toLocaleString('en-AU')} kWh`
}

// input: { postcode, state, systemKw, batteryKwh, roofFacing, shading,
//          monthlyBill, importRate, feedIn, supplyCharge, selfConsumptionPct,
//          systemPrice, stcPrice, escalationPct }
export function runEstimate(input) {
    const kw = Math.max(0, input.systemKw)
    const zone = cerZoneForPostcode(input.postcode, input.state)
    const production = estimateProduction({
        kw,
        zone,
        facing: input.roofFacing,
        shading: input.shading,
    })
    const batteryKwh = Math.max(0, input.batteryKwh)
    const stc = calculateStcs({ kw, zone, batteryKwh, stcPrice: input.stcPrice })
    const stcValue = stc.solarValue + stc.batteryValue
    const systemPrice = Math.max(0, input.systemPrice)
    const netPrice = Math.max(0, systemPrice - stcValue)
    const savings = calculateSavings({
        annualProductionKwh: production.annualKwh,
        monthlyBill: input.monthlyBill,
        importRate: input.importRate,
        feedIn: input.feedIn,
        supplyCharge: input.supplyCharge,
        selfConsumptionPct: input.selfConsumptionPct,
        batteryKwh,
        netCost: netPrice,
        escalationPct: input.escalationPct,
    })

    return {
        zone,
        production,
        stc,
        stcValue,
        systemPrice,
        netPrice,
        savings,
        batteryKwh,
        co2: co2TonnesPerYear(production.annualKwh),
    }
}

// Fills every element marked data-out="<key>" under root.
export function renderEstimate(root, result, input) {
    const { production, stc, savings } = result
    const set = (key, text) => {
        const element = root.querySelector(`[data-out="${key}"]`)
        if (element) element.textContent = text
    }
    const hasPrice = result.systemPrice > 0

    set('zone', `CER zone ${result.zone}`)
    set('annual', kwhText(production.annualKwh))
    set('daily', `About ${production.dailyAverageKwh} kWh a day`)
    set('year1', savings ? money(savings.year1Savings) : 'Enter your bill')
    set('monthly', savings ? `About ${money(savings.monthlySavings)} a month` : 'Needs your bill and tariff')
    set('payback', savings && savings.paybackYears !== null ? `${savings.paybackYears} years` : '—')
    set('paybackNote', hasPrice ? `On ${money(result.netPrice)} after STCs` : 'Enter a system price')
    set('save25', savings ? money(Math.round(savings.savings25yr)) : '—')
    set('save25Note', `Includes ${input.escalationPct}% yearly price rises`)
    set('stcSolar', `${stc.solarCount} certificates, ${money(stc.solarValue)}`)
    set('stcBattery', result.batteryKwh > 0 ? `${stc.batteryCount} certificates, ${money(stc.batteryValue)}` : 'No battery entered')
    set('stcTotal', money(result.stcValue))
    set('priceSystem', hasPrice ? money(result.systemPrice) : '—')
    set('priceNet', hasPrice ? money(result.netPrice) : '—')
    set('billBefore', savings ? `${money(savings.billBeforeMonthly)} a month` : '—')
    set(
        'billAfter',
        savings
            ? savings.billCreditMonthly > 0
                ? `${money(savings.billCreditMonthly)} credit`
                : `${money(savings.billAfterMonthly)} a month`
            : '—',
    )
    set('selfUsed', savings ? kwhText(savings.selfUsedKwh) : '—')
    set('batteryUsed', savings ? kwhText(savings.batteryDeliveredKwh) : '—')
    set('exported', savings ? kwhText(savings.exportedKwh) : '—')
    set('covered', savings ? `${savings.usageCoveredPct}%` : '—')
    set('co2', `${result.co2} t a year`)
    set(
        'assumptions',
        `Assumes ${input.escalationPct}% yearly price rises and 0.5% panel degradation a year. ` +
            'Results depend on weather, your usage and retailer rates.',
    )
}

// Draws the monthly generation chart: bars plus a month label row.
export function renderBars(container, monthlyKwh) {
    if (!container) return
    const max = Math.max(...monthlyKwh, 1)
    const bars = document.createElement('ul')
    bars.className = 'lp-bars'
    const labels = document.createElement('ul')
    labels.className = 'lp-bar-labels'

    monthlyKwh.forEach((value, index) => {
        const bar = document.createElement('li')
        bar.className = 'lp-bar'
        bar.title = `${MONTH_LABELS[index]}: ${kwhText(value)}`
        const fill = document.createElement('span')
        fill.className = 'lp-bar-fill'
        fill.style.height = `${Math.max(2, (value / max) * 100)}%`
        bar.append(fill)
        bars.append(bar)

        const label = document.createElement('li')
        label.textContent = MONTH_LABELS[index]
        labels.append(label)
    })

    container.setAttribute('role', 'img')
    container.setAttribute(
        'aria-label',
        `Estimated monthly generation: ${monthlyKwh.map((value, i) => `${MONTH_LABELS[i]} ${kwhText(value)}`).join(', ')}`,
    )
    container.replaceChildren(bars, labels)
}
