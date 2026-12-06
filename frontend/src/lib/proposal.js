// Shared helpers for the proposal builder, dashboard and detail view.
import {
    calculateSavings,
    calculateStcs,
    co2TonnesPerYear,
    defaultSavingsSettings,
    estimateProduction,
    resolveFacing,
} from './solarEstimate.js'

// The API payload keeps the keys the Django backend already stores; new
// fields (roof, line items, incentive flags) are added inside the JSON
// columns `system_details` and `pricing`, so no backend change is needed.

export const STATES = [
    ['NSW', 'New South Wales'],
    ['VIC', 'Victoria'],
    ['QLD', 'Queensland'],
    ['WA', 'Western Australia'],
    ['SA', 'South Australia'],
    ['TAS', 'Tasmania'],
    ['ACT', 'Australian Capital Territory'],
    ['NT', 'Northern Territory'],
]

export const ROOF_TYPES = [
    ['terracotta_tile', 'Terracotta'],
    ['other_tile', 'Tile'],
    ['tin_metal', 'Tin/metal'],
    ['colorbond', 'Colorbond'],
    ['flat', 'Flat roof'],
    ['other', 'Other'],
]

// Roof codes saved before the roof-type list was updated.
const LEGACY_ROOF_TYPES = {
    metal: 'Metal (saved before roof types were updated)',
    tile: 'Tile (type not recorded)',
}

export const PHASE_OPTIONS = [
    ['single', 'Single phase'],
    ['three', 'Three phase'],
]

export const STOREY_OPTIONS = [
    ['single', 'Single storey'],
    ['double', 'Double storey'],
    ['triple', 'Triple storey'],
]

export const PROPERTY_TYPES = [
    ['residential', 'Residential'],
    ['commercial', 'Commercial'],
]

export const REGION_OPTIONS = [
    ['metro', 'Metro'],
    ['regional', 'Regional'],
]

export const OCCUPANCY_OPTIONS = [
    ['owner_occupied', 'Owner occupied'],
    ['tenant', 'Tenant'],
    ['investment', 'Investment'],
]

export const SALE_ORIGINS = [
    ['customer_initiated', 'Customer initiated'],
    ['inbound_enquiry', 'Inbound enquiry'],
    ['outbound', 'Outbound / door-to-door'],
    ['referral', 'Referral'],
]

export const GRID_APPLICATION_OPTIONS = [
    ['retailer', 'Retailer will apply'],
    ['customer', 'Customer will apply'],
    ['not_required', 'Not required'],
]

export const STRATA_OPTIONS = [
    ['not_applicable', 'Not applicable'],
    ['required', 'Required — pending'],
    ['approved', 'Approved'],
]

export const PAYMENT_TYPES = [
    ['direct', 'Direct payment'],
    ['finance', 'Finance'],
]

export const SERVICE_OPTIONS = [
    {
        id: 'solar_pv',
        label: 'Solar PV',
        description: 'New systems and replacement upgrades.',
    },
    {
        id: 'battery',
        label: 'Battery',
        description: 'Storage packages, inverter, and installation details.',
    },
    {
        id: 'ev_charger',
        label: 'EV charger',
        description: 'Charging equipment and installation.',
    },
    {
        id: 'heat_pump',
        label: 'Hot water heat pump',
        description: 'Hot water heat pump systems.',
    },
    {
        id: 'air_con',
        label: 'Air conditioning',
        description: 'Split, multi-split, and ducted systems.',
    },
]

const VALID_SERVICE_IDS = new Set(SERVICE_OPTIONS.map((item) => item.id))

export function inferServicesFromSystem(system = {}) {
    if (Array.isArray(system.services) && system.services.length > 0) {
        const cleaned = system.services.filter((id) => VALID_SERVICE_IDS.has(id))
        if (cleaned.length > 0) return cleaned
    }
    const inferred = []
    if (
        toNumber(system.solar_size_kw) > 0
        || toNumber(system.panel_count) > 0
        || !isBlank(system.panel_brand)
        || !isBlank(system.panel_model)
    ) {
        inferred.push('solar_pv')
    }
    if (toNumber(system.battery_capacity_kwh) > 0 || !isBlank(system.battery_model)) {
        inferred.push('battery')
    }
    if (!isBlank(system.ev_charger_model)) inferred.push('ev_charger')
    if (!isBlank(system.heat_pump_model)) inferred.push('heat_pump')
    if (!isBlank(system.air_con_model)) inferred.push('air_con')
    return inferred.length > 0 ? inferred : ['solar_pv']
}

export function selectedServices(draftOrSystem) {
    if (Array.isArray(draftOrSystem?.services)) {
        return draftOrSystem.services.filter((id) => VALID_SERVICE_IDS.has(id))
    }
    return inferServicesFromSystem(draftOrSystem)
}

export function hasService(draftOrSystem, serviceId) {
    return selectedServices(draftOrSystem).includes(serviceId)
}

export const DELIVERY_MODES = [
    ['agreement', 'Quote and agreement'],
    ['estimate', 'Simple estimate'],
]

export const CER_ZONE_OPTIONS = [
    ['auto', 'Automatic'],
    ['1', 'Zone 1'],
    ['2', 'Zone 2'],
    ['3', 'Zone 3'],
    ['4', 'Zone 4'],
]

export function cerZoneForPostcode(postcode, state = 'NSW') {
    const code = Number(String(postcode || '').trim())
    if (Number.isFinite(code) && code >= 200) {
        if ((code >= 800 && code <= 999) || (code >= 6700 && code <= 6799)) return '1'
        if ((code >= 4700 && code <= 4899) || code === 2880 || (code >= 5700 && code <= 5799)) return '2'
        if ((code >= 3000 && code <= 3999) || (code >= 7000 && code <= 7999)) return '4'
        return '3'
    }
    if (state === 'VIC' || state === 'TAS') return '4'
    if (state === 'NT') return '1'
    return '3'
}

export const INVERTER_TYPES = [
    ['string', 'String'],
    ['hybrid', 'Hybrid'],
]

export const PRICE_MODES = [
    ['before_rebate', 'Before rebate'],
    ['after_rebate', 'After rebate'],
]

export const SOLAR_BRANDS = [
    ['jinko', 'Jinko Solar'],
    ['trina', 'Trina Solar'],
    ['longi', 'LONGi Solar'],
    ['canadian', 'Canadian Solar'],
    ['qcells', 'Qcells'],
    ['rec', 'REC'],
    ['sunpower', 'SunPower'],
    ['risen', 'Risen Energy'],
    ['ja_solar', 'JA Solar'],
    ['aiko', 'AIKO'],
    ['other', 'Other'],
]

export const SHADING_LEVELS = [
    ['none', 'No shading'],
    ['partial', 'Partial shading'],
    ['heavy', 'Heavy shading'],
]

// unit: 'each' is a count; 'm' is a length in metres.
export const OPTIONAL_ITEM_PRESETS = [
    { label: 'Wiring included', name: 'Wiring included', unit: 'm' },
    { label: 'Bollard', name: 'Bollard', unit: 'each' },
    { label: 'Canopy', name: 'Canopy', unit: 'each' },
    { label: 'Smoke alarm', name: 'Smoke alarm', unit: 'each' },
    { label: 'Concrete slab', name: 'Concrete slab', unit: 'each' },
    { label: 'Custom item', name: '', unit: 'each' },
]

export const ROOF_IMAGERY_STATUS = 'awaiting_provider'

export function labelFor(options, code) {
    const match = options.find(([value]) => value === code)
    return match ? match[1] : null
}

export function roofTypeLabel(code) {
    return labelFor(ROOF_TYPES, code) ?? LEGACY_ROOF_TYPES[code] ?? null
}

export function formatBatteryCapacity(value) {
    const kwh = toNumber(value)
    return kwh > 0 ? `${kwh} kWh` : 'No battery'
}

// Accepts { needed, description, estimated_price } and returns a display string,
// or null when the proposal has no switchboard data (older proposals).
export function describeSwitchboard(switchboard) {
    if (!switchboard || switchboard.needed === undefined) return null
    if (!switchboard.needed) return 'Not required'

    const detail = isBlank(switchboard.description) ? 'Work needed' : String(switchboard.description).trim()
    const price = formatAUD(switchboard.estimated_price)
    return price ? `${detail} · ${price}` : `${detail} · price not provided`
}

export function isBlank(value) {
    return value === null || value === undefined || String(value).trim() === ''
}

export function toNumber(value) {
    const number = Number(value)
    return Number.isFinite(number) ? number : 0
}

// Returns null when the value is missing, so callers can show "Not provided".
export function formatAUD(value) {
    if (isBlank(value)) return null
    const number = Number(value)
    if (!Number.isFinite(number)) return null
    const sign = number < 0 ? '−' : ''
    const absolute = Math.abs(number).toLocaleString('en-AU', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
    })
    return `${sign}A$${absolute}`
}

// Like formatAUD but never returns null, for totals that should show A$0.
export function money(value) {
    return formatAUD(toNumber(value)) ?? 'A$0'
}

export function formatDate(value) {
    if (!value) return null
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return null
    return date.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function formatDateTime(value) {
    if (!value) return null
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return null
    return date.toLocaleString('en-AU', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
    })
}

export function getStatusDisplay(status) {
    if (status === 'accepted') return { label: 'Accepted', tone: 'green' }
    if (status === 'sent') return { label: 'Awaiting customer', tone: 'amber' }
    return { label: 'Draft', tone: 'grey' }
}

function isoDateOffset(days = 0) {
    const date = new Date()
    date.setDate(date.getDate() + days)
    return date.toISOString().slice(0, 10)
}

export function createItem(name = '', unit = 'each') {
    return {
        id: `item-${Math.random().toString(36).slice(2, 10)}`,
        name,
        unit,
        // Lengths start empty so the installer has to enter the metres.
        quantity: unit === 'm' ? '' : '1',
    }
}

export function createEmptyDraft() {
    return {
        services: ['solar_pv'],
        details: {
            customer: '',
            email: '',
            phone: '',
            address: '',
            suburb: '',
            state: 'VIC',
            postcode: '',
            monthlyBill: '',
            electricalPhase: '',
            storeys: '',
            propertyType: 'residential',
            region: 'metro',
            occupancy: 'owner_occupied',
        },
        roof: {
            roofType: '',
            shading: 'none',
            usableAreaM2: '',
            panelCount: '',
            layoutNotes: '',
            cerZone: 'auto',
            designer: null,
            showSatellite: true,
        },
        system: {
            panelBrand: '',
            panelModel: '',
            panelWatts: '',
            inverterType: '',
            inverterModel: '',
            batteryModel: '',
            batteryCapacity: '',
            evChargerModel: '',
            heatPumpModel: '',
            airConModel: '',
        },
        items: [],
        switchboard: {
            needed: false,
            description: '',
        },
        subboard: {
            needed: false,
            description: '',
        },
        prices: {
            priceMode: 'after_rebate',
            totalPrice: '',
            commission: '',
            discount: '',
            solarStc: '',
            batteryIncentive: '',
            stateRebate: '',
            govLoan: '',
            deposit: '',
            stockDelivery: '',
            balance: '',
            paymentType: 'direct',
            financeMonthly: '',
            financeTermMonths: '',
            solarVicRebate: false,
            solarVicLoan: false,
        },
        agreement: {
            deliveryMode: 'agreement',
            saleOrigin: 'customer_initiated',
            gridApplication: 'retailer',
            strataApproval: 'not_applicable',
            validFrom: isoDateOffset(0),
            validUntil: isoDateOffset(14),
            specialConditions: '',
            customerNote: '',
            internalNote: '',
        },
        savings: defaultSavingsSettings('NSW'),
        shareToken: '',
    }
}

export function draftFromProposal(record) {
    const system = record?.system_details || {}
    const roof = system.roof || {}
    const switchboard = system.site_work?.switchboard || {}
    const subboard = system.site_work?.subboard || {}
    const pricing = record?.pricing || {}
    const storedItems = Array.isArray(system.site_work?.optional_items)
        ? system.site_work.optional_items
        : (pricing.line_items || []).filter(
            (line) => line.kind === 'optional'
                && !String(line.label || '').startsWith('Switchboard / sub-board work')
                && !String(line.label || '').startsWith('Switchboard upgrade')
                && !String(line.label || '').startsWith('Sub-board upgrade'),
        )

    const numberOrEmpty = (value) => (toNumber(value) > 0 ? String(value) : '')

    return {
        services: inferServicesFromSystem(system),
        details: {
            customer: record?.customer_name || '',
            email: record?.customer_email || '',
            phone: record?.customer_phone || '',
            address: record?.installation_address || '',
            suburb: record?.suburb || '',
            state: record?.state || 'NSW',
            postcode: record?.postcode || '',
            monthlyBill: !isBlank(record?.monthly_bill) ? String(record.monthly_bill) : '',
            electricalPhase: system.electrical_phase || '',
            storeys: system.storeys || '',
            propertyType: system.property_type || 'residential',
            region: system.region || 'metro',
            occupancy: system.occupancy || 'owner_occupied',
        },
        roof: {
            roofType: roof.roof_type || '',
            shading: roof.shading || 'none',
            usableAreaM2: !isBlank(roof.usable_area_m2) ? String(roof.usable_area_m2) : '',
            panelCount: toNumber(system.panel_count) > 0 ? String(system.panel_count) : '',
            layoutNotes: roof.layout_notes || '',
            cerZone: roof.cer_zone || 'auto',
            designer: roof.designer || null,
            showSatellite: roof.show_satellite !== false,
        },
        system: {
            panelBrand: labelFor(SOLAR_BRANDS, system.panel_brand) || system.panel_brand || '',
            panelModel: system.panel_model || '',
            panelWatts: toNumber(system.panel_watts) > 0 ? String(system.panel_watts) : '',
            inverterType: system.inverter_type || '',
            inverterModel: system.inverter_model || '',
            batteryModel: system.battery_model || '',
            batteryCapacity: numberOrEmpty(system.battery_capacity_kwh),
            evChargerModel: system.ev_charger_model || '',
            heatPumpModel: system.heat_pump_model || '',
            airConModel: system.air_con_model || '',
        },
        items: storedItems.map((item) => ({
            ...createItem(item.name || item.label || '', item.unit === 'm' ? 'm' : 'each'),
            quantity: String(toNumber(item.quantity) || 1),
        })),
        switchboard: {
            needed: Boolean(switchboard.needed),
            description: switchboard.description || '',
        },
        subboard: {
            needed: Boolean(subboard.needed),
            description: subboard.description || '',
        },
        prices: {
            priceMode: pricing.price_mode === 'after_rebate' ? 'after_rebate' : 'before_rebate',
            totalPrice: numberOrEmpty(
                pricing.price_mode === 'after_rebate'
                    ? pricing.estimated_total
                    : (pricing.base_price ?? pricing.system_price ?? pricing.gross),
            ),
            commission: numberOrEmpty(pricing.commission),
            discount: numberOrEmpty(pricing.discount),
            solarStc: numberOrEmpty(pricing.solar_stc_estimate),
            batteryIncentive: numberOrEmpty(pricing.battery_incentive_estimate),
            stateRebate: numberOrEmpty(pricing.state_rebate_estimate),
            govLoan: numberOrEmpty(pricing.gov_loan_estimate),
            deposit: !isBlank(pricing.deposit_due) ? String(pricing.deposit_due) : '',
            stockDelivery: isBlank(pricing.payment_schedule?.stock_delivery) ? '' : String(pricing.payment_schedule.stock_delivery),
            balance: isBlank(pricing.payment_schedule?.balance) ? '' : String(pricing.payment_schedule.balance),
            paymentType: pricing.payment_type === 'finance' ? 'finance' : 'direct',
            financeMonthly: numberOrEmpty(pricing.finance?.monthly_repayment),
            financeTermMonths: numberOrEmpty(pricing.finance?.term_months),
            solarVicRebate: Boolean(pricing.solar_vic_rebate),
            solarVicLoan: Boolean(pricing.solar_vic_loan),
        },
        agreement: {
            deliveryMode: system.delivery_mode === 'estimate' ? 'estimate' : 'agreement',
            saleOrigin: system.sale_origin || 'customer_initiated',
            gridApplication: system.grid_application || 'retailer',
            strataApproval: system.strata_approval || 'not_applicable',
            validFrom: system.valid_from || '',
            validUntil: system.valid_until || '',
            specialConditions: system.special_conditions || '',
            customerNote: system.customer_note || '',
            internalNote: system.internal_note || '',
        },
        savings: savingsSettingsFromSaved(system.performance?.settings, record?.state),
        shareToken: record?.share_token || '',
    }
}

function savingsSettingsFromSaved(settings, state) {
    const defaults = defaultSavingsSettings(state || 'NSW')
    if (!settings) return defaults
    const pick = (key, fallback) => (isBlank(settings[key]) ? fallback : String(settings[key]))
    return {
        roofFacing: settings.roof_facing || defaults.roofFacing,
        importRate: pick('import_rate', defaults.importRate),
        feedIn: pick('feed_in', defaults.feedIn),
        supplyCharge: pick('supply_charge', defaults.supplyCharge),
        selfConsumptionPct: pick('self_consumption_pct', defaults.selfConsumptionPct),
        escalationPct: pick('escalation_pct', defaults.escalationPct),
        stcPrice: pick('stc_price', defaults.stcPrice),
        batteryStcFactor: pick('battery_stc_factor', defaults.batteryStcFactor),
    }
}

export function effectiveCerZone(draft) {
    const chosen = draft.roof.cerZone
    return chosen && chosen !== 'auto' ? chosen : cerZoneForPostcode(draft.details.postcode, draft.details.state)
}

// Production, STC and savings estimates for the current draft.
// `pricing` is optional; when given, payback uses the customer's net outlay
// (price payable plus any repayable government loan).
export function calculatePerformance(draft, pricing = null) {
    const settings = draft.savings || defaultSavingsSettings(draft.details.state)
    const solarEnabled = hasService(draft, 'solar_pv')
    const batteryEnabled = hasService(draft, 'battery')
    const kw = solarEnabled ? solarSizeKw(draft) : 0
    const batteryKwh = batteryEnabled ? draft.system.batteryCapacity : 0
    const zone = effectiveCerZone(draft)
    const facing = resolveFacing(settings.roofFacing)
    const production = estimateProduction({ kw, zone, facing, shading: draft.roof.shading })
    const stc = calculateStcs({
        kw,
        zone,
        batteryKwh,
        stcPrice: settings.stcPrice,
        batteryFactor: settings.batteryStcFactor,
    })
    const savings = calculateSavings({
        annualProductionKwh: production.annualKwh,
        monthlyBill: draft.details.monthlyBill,
        importRate: settings.importRate,
        feedIn: settings.feedIn,
        supplyCharge: settings.supplyCharge,
        selfConsumptionPct: settings.selfConsumptionPct,
        batteryKwh,
        netCost: pricing ? pricing.estimatedTotal + pricing.govLoan : 0,
        escalationPct: settings.escalationPct,
    })
    return {
        kw,
        zone,
        facing,
        production,
        stc,
        savings,
        co2TonnesPerYear: co2TonnesPerYear(production.annualKwh),
        settings,
    }
}

function performanceToPayload(perf) {
    const s = perf.savings
    return {
        model: 'cer-zone-v1',
        zone: perf.zone,
        facing: perf.facing,
        annual_kwh: perf.production.annualKwh,
        monthly_kwh: perf.production.monthlyKwh,
        daily_average_kwh: perf.production.dailyAverageKwh,
        specific_yield: perf.production.specificYield,
        co2_tonnes_per_year: perf.co2TonnesPerYear,
        stc: {
            solar_count: perf.stc.solarCount,
            battery_count: perf.stc.batteryCount,
            stc_price: perf.stc.stcPrice,
            deeming_years: perf.stc.deemingYears,
        },
        savings: s
            ? {
                annual_usage_kwh: s.annualUsageKwh,
                self_used_kwh: s.selfUsedKwh,
                battery_delivered_kwh: s.batteryDeliveredKwh,
                exported_kwh: s.exportedKwh,
                year1_savings: s.year1Savings,
                monthly_savings: s.monthlySavings,
                bill_before_monthly: s.billBeforeMonthly,
                bill_after_monthly: s.billAfterMonthly,
                bill_credit_monthly: s.billCreditMonthly,
                usage_covered_pct: s.usageCoveredPct,
                payback_years: s.paybackYears,
                savings_25yr: s.savings25yr,
                net_benefit_25yr: s.netBenefit25yr,
                roi_pct: s.roiPct,
                net_cost: s.netCost,
            }
            : null,
        settings: {
            roof_facing: perf.settings.roofFacing,
            import_rate: toNumber(perf.settings.importRate),
            feed_in: toNumber(perf.settings.feedIn),
            supply_charge: toNumber(perf.settings.supplyCharge),
            self_consumption_pct: toNumber(perf.settings.selfConsumptionPct),
            escalation_pct: toNumber(perf.settings.escalationPct),
            stc_price: toNumber(perf.settings.stcPrice),
            battery_stc_factor: toNumber(perf.settings.batteryStcFactor),
        },
    }
}

const nullableNumber = (value) => (value === null || value === undefined ? null : toNumber(value))

// Converts a saved `system_details.performance` block into the shape
// SavingsPanel expects. Returns null for proposals saved before this existed.
export function performanceFromSaved(saved) {
    if (!saved || !saved.annual_kwh) return null
    const s = saved.savings
    return {
        zone: saved.zone,
        facing: saved.facing,
        production: {
            annualKwh: toNumber(saved.annual_kwh),
            monthlyKwh: Array.isArray(saved.monthly_kwh) ? saved.monthly_kwh.map(toNumber) : [],
            dailyAverageKwh: toNumber(saved.daily_average_kwh),
            specificYield: toNumber(saved.specific_yield),
        },
        co2TonnesPerYear: toNumber(saved.co2_tonnes_per_year),
        settings: { escalationPct: nullableNumber(saved.settings?.escalation_pct) },
        savings: s
            ? {
                annualUsageKwh: toNumber(s.annual_usage_kwh),
                selfUsedKwh: toNumber(s.self_used_kwh),
                batteryDeliveredKwh: toNumber(s.battery_delivered_kwh),
                exportedKwh: toNumber(s.exported_kwh),
                year1Savings: toNumber(s.year1_savings),
                monthlySavings: toNumber(s.monthly_savings),
                billBeforeMonthly: toNumber(s.bill_before_monthly),
                billAfterMonthly: toNumber(s.bill_after_monthly),
                billCreditMonthly: toNumber(s.bill_credit_monthly),
                usageCoveredPct: toNumber(s.usage_covered_pct),
                paybackYears: nullableNumber(s.payback_years),
                savings25yr: toNumber(s.savings_25yr),
                netBenefit25yr: toNumber(s.net_benefit_25yr),
                roiPct: nullableNumber(s.roi_pct),
                netCost: toNumber(s.net_cost),
            }
            : null,
    }
}

// Finance terms entered by the installer (from the finance provider's quote).
function buildFinance(monthlyRepayment, termMonths) {
    const monthly = toNumber(monthlyRepayment)
    const months = Math.max(0, Math.round(toNumber(termMonths)))
    return {
        monthlyRepayment: monthly,
        termMonths: months,
        totalRepayable: Number((monthly * months).toFixed(2)),
    }
}

function optionalAmount(value) {
    return isBlank(value) ? null : toNumber(value)
}

// Direct-payment schedule. Each stage defaults to a A$100 deposit, then the rest split evenly.
// An amount the installer enters replaces its default. If only one of stock delivery or balance
// is entered, the other takes what is left after the deposit.
export function buildPaymentSchedule({ total, deposit, stockDelivery, balance }) {
    const amount = Math.max(0, toNumber(total))
    const depositValue = isBlank(deposit) ? Math.min(100, amount) : Math.max(0, toNumber(deposit))
    if (amount <= 0) return { deposit: depositValue, stockDelivery: 0, balance: 0, error: null }

    const remaining = Number((amount - depositValue).toFixed(2))
    let stock = isBlank(stockDelivery) ? null : Number(toNumber(stockDelivery).toFixed(2))
    let final = isBlank(balance) ? null : Number(toNumber(balance).toFixed(2))
    if (stock === null && final === null) {
        stock = Number((remaining / 2).toFixed(2))
        final = Number((remaining - stock).toFixed(2))
    } else if (stock === null) {
        stock = Number((remaining - final).toFixed(2))
    } else if (final === null) {
        final = Number((remaining - stock).toFixed(2))
    }

    let error = null
    if (depositValue > amount) {
        error = `The deposit cannot be more than the total price of ${money(amount)}.`
    } else if (stock < 0 || final < 0 || Math.abs(stock + final - remaining) > 0.005) {
        error = `Stock delivery and balance must each be A$0 or more and add up to ${money(remaining)}, the total less the deposit.`
    }
    return { deposit: depositValue, stockDelivery: stock, balance: final, error }
}

export function formatTenure(months) {
    const m = Math.round(toNumber(months))
    if (m <= 0) return null
    const years = m / 12
    const yearText = Number.isInteger(years) ? `${years} year${years === 1 ? '' : 's'}` : null
    return yearText ? `${yearText} (${m} months)` : `${m} months`
}

export function solarSizeKw(draft) {
    const kw = (toNumber(draft.roof.panelCount) * toNumber(draft.system.panelWatts)) / 1000
    return Number(kw.toFixed(3))
}

function boardLine(title, board) {
    if (!board?.needed) return []
    const desc = (board.description || '').trim()
    return [{
        kind: 'optional',
        label: `${title}${desc ? ` (${desc})` : ''}`,
        quantity: 1,
    }]
}

const EXTRA_SERVICE_SPEC_FIELDS = [
    ['ev_charger', 'EV charger', 'evChargerModel'],
    ['heat_pump', 'Hot water heat pump', 'heatPumpModel'],
    ['air_con', 'Air conditioning', 'airConModel'],
]

// Builds the list of added items (without individual pricing), total price, and rebate structure.
export function calculatePricing(draft) {
    const { prices, items, system, roof, switchboard, subboard } = draft
    const solarEnabled = hasService(draft, 'solar_pv')
    const batteryEnabled = hasService(draft, 'battery')
    const kw = solarEnabled ? solarSizeKw(draft) : 0
    const panelCount = solarEnabled ? toNumber(roof.panelCount) : 0
    const brandLabel = labelFor(SOLAR_BRANDS, system.panelBrand) || system.panelBrand.trim()
    const panelWatts = toNumber(system.panelWatts)
    const panelParts = [
        kw > 0 ? `${kw} kW` : null,
        panelCount > 0 ? `${panelCount} panels` : null,
        [brandLabel, system.panelModel.trim()].filter(Boolean).join(' ') || null,
        panelWatts > 0 ? `${panelWatts}W` : null,
    ].filter(Boolean)

    const inverterParts = [
        labelFor(INVERTER_TYPES, system.inverterType),
        system.inverterModel.trim() || null,
    ].filter(Boolean)

    const batteryKwh = batteryEnabled ? toNumber(system.batteryCapacity) : 0
    const batteryParts = [
        batteryKwh > 0 ? `${batteryKwh} kWh` : null,
        (system.batteryModel || '').trim() || null,
    ].filter(Boolean)

    const extraServiceLines = EXTRA_SERVICE_SPEC_FIELDS
        .filter(([id]) => hasService(draft, id))
        .map(([, title, field]) => {
            const detail = (system[field] || '').trim()
            return {
                kind: 'system',
                label: detail ? `${title} (${detail})` : title,
                quantity: 1,
            }
        })

    const systemLines = [
        ...(solarEnabled
            ? [{
                kind: 'system',
                label: panelParts.length > 0 ? `Solar panels (${panelParts.join(' · ')})` : 'Solar panel system',
                quantity: 1,
            }]
            : []),
        ...((solarEnabled || batteryEnabled) && inverterParts.length > 0
            ? [{ kind: 'system', label: `Inverter (${inverterParts.join(' · ')})`, quantity: 1 }]
            : []),
        ...(batteryEnabled
            ? [{
                kind: 'system',
                label: batteryParts.length > 0 ? `Battery (${batteryParts.join(' · ')})` : 'Battery storage',
                quantity: 1,
            }]
            : []),
        ...extraServiceLines,
        { kind: 'system', label: 'Installation', quantity: 1 },
    ]

    const optionalLines = items.map((item) => ({
        kind: 'optional',
        label: item.name.trim() || 'Optional item',
        quantity: toNumber(item.quantity) || 1,
        unit: item.unit === 'm' ? 'm' : 'each',
    }))

    const boardLines = [
        ...boardLine('Switchboard upgrade', switchboard),
        ...boardLine('Sub-board upgrade', subboard),
    ]

    const lines = [...systemLines, ...optionalLines, ...boardLines]

    const enteredPrice = toNumber(prices.totalPrice)
    const commission = toNumber(prices.commission)
    const discount = toNumber(prices.discount)
    const solarStc = solarEnabled ? toNumber(prices.solarStc) : 0
    const batteryIncentive = batteryEnabled ? toNumber(prices.batteryIncentive) : 0
    // Solar Victoria rebate and loan only apply to solar systems.
    const stateRebate = solarEnabled ? toNumber(prices.stateRebate) : 0
    const govLoan = solarEnabled ? toNumber(prices.govLoan) : 0
    const rebatesTotal = solarStc + batteryIncentive + stateRebate
    const incentivesTotal = rebatesTotal + discount
    const isAfterRebate = prices.priceMode === 'after_rebate'
    const systemPrice = isAfterRebate ? enteredPrice + incentivesTotal + govLoan : enteredPrice + commission
    const totalInclLoan = Math.max(0, systemPrice - incentivesTotal)
    const estimatedTotal = isAfterRebate ? enteredPrice : Math.max(0, totalInclLoan - govLoan)
    const gstIncluded = Number((systemPrice / 11).toFixed(2))
    // The payment schedule only applies to direct payment; finance uses the default deposit.
    const isDirect = prices.paymentType !== 'finance'
    const schedule = buildPaymentSchedule({
        total: estimatedTotal,
        deposit: isDirect ? prices.deposit : '',
        stockDelivery: isDirect ? prices.stockDelivery : '',
        balance: isDirect ? prices.balance : '',
    })

    return {
        lines,
        priceMode: isAfterRebate ? 'after_rebate' : 'before_rebate',
        basePrice: enteredPrice,
        commission,
        discount,
        systemPrice,
        solarStc,
        batteryIncentive,
        stateRebate,
        govLoan,
        gstIncluded,
        depositDue: schedule.deposit,
        paymentSchedule: schedule,
        paymentType: prices.paymentType === 'finance' ? 'finance' : 'direct',
        finance: prices.paymentType === 'finance'
            ? buildFinance(prices.financeMonthly, prices.financeTermMonths)
            : null,
        solarVicRebate: solarEnabled && Boolean(prices.solarVicRebate),
        solarVicLoan: solarEnabled && Boolean(prices.solarVicLoan),
        totalInclLoan,
        incentivesTotal,
        estimatedTotal,
    }
}

export function normalizeSavedPricing(pricing = {}) {
    const systemPrice = toNumber(pricing.system_price ?? pricing.gross)
    const commission = toNumber(pricing.commission)
    const discount = toNumber(pricing.discount)
    const solarStc = toNumber(pricing.solar_stc_estimate)
    const batteryIncentive = toNumber(pricing.battery_incentive_estimate)
    const stateRebate = toNumber(pricing.state_rebate_estimate)
    const govLoan = toNumber(pricing.gov_loan_estimate)
    const incentivesTotal = pricing.incentives_total !== undefined
        ? toNumber(pricing.incentives_total)
        : solarStc + batteryIncentive + stateRebate + discount
    const totalInclLoan = pricing.total_incl_loan !== undefined
        ? toNumber(pricing.total_incl_loan)
        : Math.max(0, systemPrice - incentivesTotal)
    const estimatedTotal = pricing.estimated_total !== undefined
        ? toNumber(pricing.estimated_total)
        : Math.max(0, totalInclLoan - govLoan)
    const gstIncluded = pricing.gst_included !== undefined
        ? toNumber(pricing.gst_included)
        : Number((systemPrice / 11).toFixed(2))
    const depositDue = pricing.deposit_due !== undefined
        ? toNumber(pricing.deposit_due)
        : (estimatedTotal > 0 ? Math.min(100, estimatedTotal) : 0)

    return {
        systemPrice,
        commission,
        discount,
        solarStc,
        batteryIncentive,
        stateRebate,
        govLoan,
        gstIncluded,
        depositDue,
        paymentType: pricing.payment_type === 'finance' ? 'finance' : 'direct',
        finance: pricing.payment_type === 'finance' && pricing.finance
            ? buildFinance(pricing.finance.monthly_repayment, pricing.finance.term_months)
            : null,
        totalInclLoan,
        incentivesTotal,
        estimatedTotal,
    }
}

export function buildProposalPayload(draft) {
    const pricing = calculatePricing(draft)
    const performance = calculatePerformance(draft, pricing)
    const { details, roof, system } = draft
    const agreement = draft.agreement || {}
    const shareToken = (draft.shareToken || '').trim()
    const services = selectedServices(draft)
    const solarEnabled = services.includes('solar_pv')
    const batteryEnabled = services.includes('battery')

    return {
        ...(shareToken ? { share_token: shareToken } : {}),
        customer_name: details.customer.trim(),
        customer_email: details.email.trim(),
        customer_phone: details.phone.trim(),
        installation_address: details.address.trim(),
        suburb: details.suburb.trim(),
        state: details.state,
        postcode: details.postcode.trim(),
        // The server stores the bill to cents, so round here rather than reject extra decimals.
        monthly_bill: details.monthlyBill ? Math.round(toNumber(details.monthlyBill) * 100) / 100 : null,
        system_details: {
            services,
            solar_size_kw: solarEnabled ? solarSizeKw(draft) : 0,
            electrical_phase: details.electricalPhase || null,
            storeys: details.storeys || null,
            property_type: details.propertyType || 'residential',
            region: details.region || 'metro',
            occupancy: details.occupancy || 'owner_occupied',
            delivery_mode: agreement.deliveryMode || 'agreement',
            sale_origin: agreement.saleOrigin || 'customer_initiated',
            grid_application: agreement.gridApplication || 'retailer',
            strata_approval: agreement.strataApproval || 'not_applicable',
            valid_from: agreement.validFrom || null,
            valid_until: agreement.validUntil || null,
            special_conditions: (agreement.specialConditions || '').trim(),
            customer_note: (agreement.customerNote || '').trim(),
            internal_note: (agreement.internalNote || '').trim(),
            panel_brand: solarEnabled ? (system.panelBrand.trim() || null) : null,
            panel_model: solarEnabled ? system.panelModel.trim() : '',
            panel_watts: solarEnabled ? toNumber(system.panelWatts) : 0,
            panel_count: solarEnabled ? toNumber(roof.panelCount) : 0,
            // An inverter only belongs to a proposal with solar or a battery.
            inverter_type: solarEnabled || batteryEnabled ? (system.inverterType || null) : null,
            inverter_model: solarEnabled || batteryEnabled ? system.inverterModel.trim() : '',
            battery_model: batteryEnabled ? system.batteryModel.trim() : '',
            battery_capacity_kwh: batteryEnabled ? toNumber(system.batteryCapacity) : 0,
            ev_charger_model: services.includes('ev_charger') ? (system.evChargerModel || '').trim() : '',
            heat_pump_model: services.includes('heat_pump') ? (system.heatPumpModel || '').trim() : '',
            air_con_model: services.includes('air_con') ? (system.airConModel || '').trim() : '',
            // Roof and layout details only exist when solar is selected; the CER zone is kept for every proposal.
            roof: {
                roof_type: solarEnabled ? (roof.roofType || null) : null,
                shading: solarEnabled ? roof.shading : 'none',
                usable_area_m2: solarEnabled && roof.usableAreaM2 ? toNumber(roof.usableAreaM2) : null,
                layout_notes: solarEnabled ? roof.layoutNotes.trim() : '',
                cer_zone: roof.cerZone || 'auto',
                designer: solarEnabled ? (roof.designer || null) : null,
                // The satellite view is shown to the customer only when this is true.
                show_satellite: roof.showSatellite !== false,
            },
            imagery: { status: ROOF_IMAGERY_STATUS },
            performance: performance.kw > 0 ? performanceToPayload(performance) : null,
            site_work: {
                optional_items: draft.items.map((item) => ({
                    name: item.name.trim(),
                    quantity: toNumber(item.quantity) || 1,
                    unit: item.unit === 'm' ? 'm' : 'each',
                })),
                switchboard: {
                    needed: Boolean(draft.switchboard?.needed),
                    description: (draft.switchboard?.description || '').trim(),
                    estimated_price: null,
                },
                subboard: {
                    needed: Boolean(draft.subboard?.needed),
                    description: (draft.subboard?.description || '').trim(),
                    estimated_price: null,
                },
            },
        },
        pricing: {
            price_mode: pricing.priceMode,
            base_price: pricing.basePrice,
            commission: pricing.commission,
            discount: pricing.discount,
            gross: pricing.systemPrice,
            system_price: pricing.systemPrice,
            solar_stc_estimate: pricing.solarStc,
            battery_incentive_estimate: pricing.batteryIncentive,
            state_rebate_estimate: pricing.stateRebate,
            gov_loan_estimate: pricing.govLoan,
            gst_included: pricing.gstIncluded,
            deposit_due: pricing.depositDue,
            payment_type: pricing.paymentType,
            // Null means the default split is used for that stage.
            payment_schedule: pricing.paymentType === 'finance'
                ? null
                : {
                    stock_delivery: optionalAmount(draft.prices.stockDelivery),
                    balance: optionalAmount(draft.prices.balance),
                },
            finance: pricing.finance
                ? {
                    monthly_repayment: pricing.finance.monthlyRepayment,
                    term_months: pricing.finance.termMonths,
                    total_repayable: pricing.finance.totalRepayable,
                }
                : null,
            solar_vic_rebate: pricing.solarVicRebate,
            solar_vic_loan: pricing.solarVicLoan,
            total_incl_loan: pricing.totalInclLoan,
            incentives_total: pricing.incentivesTotal,
            incentives_are_estimates: true,
            estimated_total: pricing.estimatedTotal,
            line_items: pricing.lines,
        },
    }
}

export function proposalToRow(record) {
    const system = record.system_details || {}
    const pricing = record.pricing || {}
    const name = record.customer_name || 'Customer'
    const statusDisplay = record.deposit?.status === 'paid'
        ? { label: 'Signed · deposit paid', tone: 'green' }
        : record.signature
            ? { label: 'Signed', tone: 'green' }
            : getStatusDisplay(record.status)
    const services = inferServicesFromSystem(system)
    const summaryParts = []
    if (services.includes('solar_pv')) {
        const kw = toNumber(system.solar_size_kw)
        summaryParts.push(kw > 0 ? `${kw.toLocaleString('en-AU')} kW Solar` : 'Solar PV')
    }
    if (services.includes('battery')) {
        const kwh = toNumber(system.battery_capacity_kwh)
        summaryParts.push(kwh > 0 ? `${kwh} kWh Battery` : 'Battery')
    }
    for (const [id, label] of [
        ['ev_charger', 'EV charger'],
        ['heat_pump', 'Heat pump'],
        ['air_con', 'Air con'],
    ]) {
        if (services.includes(id)) summaryParts.push(label)
    }

    return {
        id: record.id,
        companyName: record.company_profile?.name || '',
        initials: name
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 2)
            .map((part) => part[0])
            .join('')
            .toUpperCase(),
        name,
        location: [record.suburb, record.state].filter(Boolean).join(', '),
        system: summaryParts.join(' + ') || 'Custom quote',
        value: money(pricing.estimated_total),
        status: statusDisplay.label,
        tone: statusDisplay.tone,
        updated: formatDate(record.created_at) ?? 'Not provided',
    }
}

export function summariseRecords(records) {
    return {
        total: records.length,
        awaiting: records.filter((record) => record.status === 'sent').length,
        accepted: records.filter((record) => record.status === 'accepted').length,
        value: records.reduce((sum, record) => sum + toNumber(record.pricing?.estimated_total), 0),
    }
}
