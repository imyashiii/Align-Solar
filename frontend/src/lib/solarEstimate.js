// Solar production, STC and savings/payback estimates.
// Pure functions with no network calls, so they work offline and give the
// same numbers in the builder, the customer page and the saved proposal.
//
// Production uses the Clean Energy Regulator zone ratings (MWh per kW per
// year) — the same deemed output the STC formula uses — adjusted for roof
// direction and shading. Every result is an estimate and is labelled as one.

export const CER_ZONE_RATINGS = { 1: 1.622, 2: 1.536, 3: 1.382, 4: 1.185 }

// Share of a north-facing array's output at a typical 15–25° pitch.
export const ROOF_FACING_OPTIONS = [
    ['auto', 'Automatic (from pitch direction)'],
    ['N', 'North'],
    ['NE', 'North-east'],
    ['NW', 'North-west'],
    ['E', 'East'],
    ['W', 'West'],
    ['EW', 'East / west split'],
    ['SE', 'South-east'],
    ['SW', 'South-west'],
    ['S', 'South'],
    ['FLAT', 'Flat / tilt frames'],
]

const FACING_FACTORS = {
    N: 1.0,
    NE: 0.96,
    NW: 0.96,
    E: 0.85,
    W: 0.85,
    EW: 0.85,
    SE: 0.75,
    SW: 0.75,
    S: 0.68,
    FLAT: 0.9,
}

const SHADING_FACTORS = { none: 1.0, partial: 0.88, heavy: 0.72 }

// How strongly output swings between summer and winter in each zone.
const SEASONAL_SWING = { 1: 0.1, 2: 0.22, 3: 0.3, 4: 0.42 }

export const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

// Typical 2025–26 residential tariffs by state. Installers should overwrite
// these with the customer's actual bill rates; they are only a starting point.
export const DEFAULT_TARIFFS = {
    NSW: { importRate: 0.33, feedIn: 0.05, supplyCharge: 1.1 },
    VIC: { importRate: 0.29, feedIn: 0.04, supplyCharge: 1.15 },
    QLD: { importRate: 0.31, feedIn: 0.05, supplyCharge: 1.15 },
    SA: { importRate: 0.42, feedIn: 0.04, supplyCharge: 1.0 },
    WA: { importRate: 0.31, feedIn: 0.025, supplyCharge: 1.15 },
    TAS: { importRate: 0.3, feedIn: 0.09, supplyCharge: 1.15 },
    ACT: { importRate: 0.27, feedIn: 0.06, supplyCharge: 1.0 },
    NT: { importRate: 0.27, feedIn: 0.08, supplyCharge: 0.75 },
}

export const DEFAULT_STC_PRICE = 38
// STCs per usable kWh under the Cheaper Home Batteries Program. The factor
// steps down over time — check the current CER figure and update it here.
export const DEFAULT_BATTERY_STC_FACTOR = 6.8
export const GRID_EMISSIONS_KG_PER_KWH = 0.68
export const ANALYSIS_YEARS = 25
// Yearly rise in the electricity price, which also raises the bill savings
// every year. Used for both the payback period and the 25-year savings.
export const DEFAULT_ESCALATION_PCT = 10

function num(value, fallback = 0) {
    const n = Number(value)
    return Number.isFinite(n) ? n : fallback
}

function round(value, places = 0) {
    const f = 10 ** places
    return Math.round(value * f) / f
}

// Reads "22° North", "NE", "north west", "E/W" and so on.
export function facingFromText(text) {
    const t = String(text || '').toLowerCase()
    if (!t.trim()) return null
    if (/flat/.test(t)) return 'FLAT'
    if (/east\s*[/&-]?\s*west|\be\s*\/\s*w\b/.test(t)) return 'EW'
    const patterns = [
        ['NE', /north[\s-]*east|\bne\b/],
        ['NW', /north[\s-]*west|\bnw\b/],
        ['SE', /south[\s-]*east|\bse\b/],
        ['SW', /south[\s-]*west|\bsw\b/],
        ['N', /north|\bn\b/],
        ['S', /south|\bs\b/],
        ['E', /east|\be\b/],
        ['W', /west|\bw\b/],
    ]
    for (const [code, re] of patterns) {
        if (re.test(t)) return code
    }
    return null
}

export function resolveFacing(roofFacing, pitchDirection) {
    if (roofFacing && roofFacing !== 'auto' && FACING_FACTORS[roofFacing]) return roofFacing
    return facingFromText(pitchDirection) || 'N'
}

export function estimateProduction({ kw, zone, facing = 'N', shading = 'none' }) {
    const zoneKey = String(zone)
    const rating = CER_ZONE_RATINGS[zoneKey] ?? CER_ZONE_RATINGS[3]
    const facingFactor = FACING_FACTORS[facing] ?? 1
    const shadingFactor = SHADING_FACTORS[shading] ?? 1
    const annualKwh = Math.max(0, num(kw)) * rating * 1000 * facingFactor * shadingFactor

    // Southern-hemisphere profile: peak around Dec/Jan, low in June.
    const swing = SEASONAL_SWING[zoneKey] ?? SEASONAL_SWING[3]
    const weights = DAYS_IN_MONTH.map((days, m) => days * (1 + swing * Math.cos((2 * Math.PI * (m + 0.5)) / 12)))
    const weightSum = weights.reduce((a, b) => a + b, 0)
    const monthlyKwh = weights.map((w) => round((annualKwh * w) / weightSum))

    return {
        annualKwh: round(annualKwh),
        monthlyKwh,
        dailyAverageKwh: round(annualKwh / 365, 1),
        specificYield: num(kw) > 0 ? round(annualKwh / num(kw)) : 0,
        facing,
        facingFactor,
        shadingFactor,
        zone: zoneKey,
    }
}

// Deeming period: one year per remaining year of the SRES (ends 2030).
export function deemingYears(installYear = new Date().getFullYear()) {
    return Math.max(0, Math.min(15, 2031 - installYear))
}

export function solarStcCount({ kw, zone, installYear }) {
    const size = num(kw)
    if (size <= 0 || size > 100) return 0
    const rating = CER_ZONE_RATINGS[String(zone)] ?? CER_ZONE_RATINGS[3]
    return Math.floor(size * rating * deemingYears(installYear))
}

// Cheaper Home Batteries: full STCs for the first 14 kWh, 60% for 14–28 kWh,
// 15% for 28–50 kWh, nothing above 50 kWh.
export function batteryStcCount({ usableKwh, factor = DEFAULT_BATTERY_STC_FACTOR }) {
    const kwh = Math.max(0, num(usableKwh))
    if (kwh < 5) return 0
    const tiers = [
        [14, 1.0],
        [28, 0.6],
        [50, 0.15],
    ]
    let previous = 0
    let eligibleKwh = 0
    for (const [ceiling, share] of tiers) {
        const slice = Math.max(0, Math.min(kwh, ceiling) - previous)
        eligibleKwh += slice * share
        previous = ceiling
    }
    return Math.floor(eligibleKwh * num(factor))
}

export function calculateStcs({ kw, zone, batteryKwh, stcPrice, batteryFactor, installYear }) {
    const price = num(stcPrice, DEFAULT_STC_PRICE)
    const solarCount = solarStcCount({ kw, zone, installYear })
    const batteryCount = batteryStcCount({ usableKwh: batteryKwh, factor: num(batteryFactor, DEFAULT_BATTERY_STC_FACTOR) })
    return {
        solarCount,
        solarValue: round(solarCount * price, 2),
        batteryCount,
        batteryValue: round(batteryCount * price, 2),
        stcPrice: price,
        deemingYears: deemingYears(installYear),
    }
}

// Splits solar into self-used, battery-shifted and exported energy, then
// works out bill savings, payback and 25-year returns.
export function calculateSavings({
    annualProductionKwh,
    monthlyBill,
    importRate,
    feedIn,
    supplyCharge,
    selfConsumptionPct,
    batteryKwh = 0,
    netCost = 0,
    escalationPct = DEFAULT_ESCALATION_PCT,
    degradationPct = 0.5,
}) {
    const production = Math.max(0, num(annualProductionKwh))
    const rate = num(importRate)
    const fit = num(feedIn)
    const supply = num(supplyCharge)
    const bill = num(monthlyBill)
    if (production <= 0 || rate <= 0 || bill <= 0) return null

    const annualBill = bill * 12
    const annualUsage = Math.max(0, (annualBill - supply * 365) / rate)
    const selfShare = Math.min(1, Math.max(0, num(selfConsumptionPct) / 100))

    const selfUsed = Math.min(production * selfShare, annualUsage)
    const roundTrip = 0.9
    const batteryAnnualCapacity = Math.max(0, num(batteryKwh)) * roundTrip * 365 * 0.85
    const batteryDelivered = Math.min(
        batteryAnnualCapacity,
        (production - selfUsed) * roundTrip,
        Math.max(0, annualUsage - selfUsed),
    )
    const batteryCharged = batteryDelivered / roundTrip
    const exported = Math.max(0, production - selfUsed - batteryCharged)

    const year1Savings = (selfUsed + batteryDelivered) * rate + exported * fit
    const cost = Math.max(0, num(netCost))
    const esc = num(escalationPct) / 100
    const deg = num(degradationPct) / 100

    let cumulative = 0
    let paybackYears = null
    let total = 0
    for (let year = 1; year <= ANALYSIS_YEARS; year += 1) {
        const yearSavings = year1Savings * (1 - deg) ** (year - 1) * (1 + esc) ** (year - 1)
        if (paybackYears === null && cost > 0 && cumulative + yearSavings >= cost) {
            paybackYears = year - 1 + (cost - cumulative) / yearSavings
        }
        cumulative += yearSavings
        total += yearSavings
    }

    const billAfterAnnual = annualBill - year1Savings
    const coveredShare = annualUsage > 0 ? (selfUsed + batteryDelivered) / annualUsage : 0

    return {
        annualUsageKwh: round(annualUsage),
        selfUsedKwh: round(selfUsed),
        batteryDeliveredKwh: round(batteryDelivered),
        exportedKwh: round(exported),
        year1Savings: round(year1Savings, 2),
        monthlySavings: round(year1Savings / 12, 2),
        billBeforeMonthly: round(bill, 2),
        billAfterMonthly: round(Math.max(0, billAfterAnnual / 12), 2),
        billCreditMonthly: round(Math.max(0, -billAfterAnnual / 12), 2),
        usageCoveredPct: round(Math.min(1, coveredShare) * 100),
        paybackYears: paybackYears === null ? null : round(paybackYears, 1),
        savings25yr: round(total, 2),
        netBenefit25yr: round(total - cost, 2),
        roiPct: cost > 0 ? round(((total - cost) / cost) * 100) : null,
        netCost: round(cost, 2),
    }
}

export function co2TonnesPerYear(annualKwh) {
    return round((Math.max(0, num(annualKwh)) * GRID_EMISSIONS_KG_PER_KWH) / 1000, 1)
}

export function defaultSavingsSettings(state = 'NSW') {
    const tariff = DEFAULT_TARIFFS[state] || DEFAULT_TARIFFS.NSW
    return {
        roofFacing: 'auto',
        importRate: String(tariff.importRate),
        feedIn: String(tariff.feedIn),
        supplyCharge: String(tariff.supplyCharge),
        selfConsumptionPct: '35',
        escalationPct: String(DEFAULT_ESCALATION_PCT),
        stcPrice: String(DEFAULT_STC_PRICE),
        batteryStcFactor: String(DEFAULT_BATTERY_STC_FACTOR),
    }
}
