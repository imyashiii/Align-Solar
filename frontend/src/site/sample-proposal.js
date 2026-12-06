// Fills the illustrative sample proposal with figures from the shared estimate
// engine. The inputs below are sample values, not a real customer's data.

import { DEFAULT_TARIFFS } from '../lib/solarEstimate.js'
import { renderBars, renderEstimate, runEstimate } from './estimate.js'

const sampleInput = {
    postcode: '2000',
    state: 'NSW',
    systemKw: 6.64,
    batteryKwh: 10,
    roofFacing: 'N',
    shading: 'none',
    monthlyBill: 280,
    importRate: DEFAULT_TARIFFS.NSW.importRate,
    feedIn: DEFAULT_TARIFFS.NSW.feedIn,
    supplyCharge: DEFAULT_TARIFFS.NSW.supplyCharge,
    selfConsumptionPct: 45,
    systemPrice: 14500,
    stcPrice: 38,
    escalationPct: 10,
}

const result = runEstimate(sampleInput)
renderEstimate(document, result, sampleInput)
renderBars(document.querySelector('[data-chart]'), result.production.monthlyKwh)
