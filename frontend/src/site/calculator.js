// Public savings and STC calculator. Every input is also written to the page
// URL, so the address bar is a shareable link to this exact estimate.

import { DEFAULT_ESCALATION_PCT, DEFAULT_STC_PRICE, DEFAULT_TARIFFS } from '../lib/solarEstimate.js'
import { renderBars, renderEstimate, readNumber, runEstimate } from './estimate.js'

const form = document.getElementById('calc-form')
const chart = document.querySelector('[data-chart]')
const shareButton = document.querySelector('[data-share]')
const shareStatus = document.querySelector('[data-share-status]')

function readInput() {
    const data = new FormData(form)
    const text = (name) => String(data.get(name) ?? '').trim()
    const number = (name, fallback = 0) => readNumber(text(name), fallback)

    return {
        postcode: text('pc'),
        state: text('st') || 'NSW',
        systemKw: number('kw'),
        batteryKwh: number('bat'),
        roofFacing: text('face') || 'N',
        shading: text('shade') || 'none',
        monthlyBill: number('bill'),
        importRate: number('imp'),
        feedIn: number('fit'),
        supplyCharge: number('sup'),
        selfConsumptionPct: number('self'),
        systemPrice: number('price'),
        stcPrice: number('stc', DEFAULT_STC_PRICE),
        escalationPct: number('esc', DEFAULT_ESCALATION_PCT),
    }
}

function applyLinkParams() {
    const params = new URLSearchParams(window.location.search)
    for (const [name, value] of params) {
        const field = form.elements.namedItem(name)
        if (field && 'value' in field) field.value = value
    }
}

function writeLinkParams() {
    const params = new URLSearchParams()
    for (const field of form.elements) {
        if (field.name && field.value !== '') params.set(field.name, field.value)
    }
    const query = params.toString()
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`)
}

function update() {
    const input = readInput()
    const result = runEstimate(input)
    renderEstimate(document, result, input)
    renderBars(chart, result.production.monthlyKwh)
    writeLinkParams()
}

// Changing the state resets the tariff fields to that state's typical rates.
// The visitor can still overwrite them afterwards.
form.elements.namedItem('st').addEventListener('change', (event) => {
    const tariff = DEFAULT_TARIFFS[event.target.value]
    if (!tariff) return
    form.elements.namedItem('imp').value = String(tariff.importRate)
    form.elements.namedItem('fit').value = String(tariff.feedIn)
    form.elements.namedItem('sup').value = String(tariff.supplyCharge)
    update()
})

form.addEventListener('submit', (event) => event.preventDefault())
form.addEventListener('input', update)

shareButton?.addEventListener('click', async () => {
    try {
        await navigator.clipboard.writeText(window.location.href)
        shareStatus.textContent = 'Link copied. Anyone who opens it sees these same inputs.'
    } catch {
        shareStatus.textContent = 'Copy failed. Use the link in the address bar instead.'
    }
})

applyLinkParams()
update()
