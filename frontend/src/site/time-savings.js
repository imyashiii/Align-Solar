// Time-savings estimator on the solutions page. Pure arithmetic on the
// visitor's own numbers; nothing is sent anywhere.

const form = document.getElementById('time-form')

function readNumber(id, fallback = 0) {
    const value = Number.parseFloat(document.getElementById(id)?.value)
    return Number.isFinite(value) && value >= 0 ? value : fallback
}

const hoursFormat = new Intl.NumberFormat('en-AU', { maximumFractionDigits: 1 })
const wholeDollars = new Intl.NumberFormat('en-AU', { maximumFractionDigits: 0 })

function setOut(key, text) {
    const element = document.querySelector(`[data-ts="${key}"]`)
    if (element) element.textContent = text
}

function update() {
    const quotes = readNumber('ts-quotes')
    const hours = readNumber('ts-hours')
    const savedPct = Math.min(90, readNumber('ts-saved'))
    const rate = readNumber('ts-rate')

    const hoursPerQuoteAfter = hours * (1 - savedPct / 100)
    const hoursSavedMonth = quotes * hours * (savedPct / 100)
    const hoursSavedYear = hoursSavedMonth * 12
    const valueYear = hoursSavedYear * rate

    setOut('hoursMonth', `${hoursFormat.format(hoursSavedMonth)} h`)
    setOut('hoursNote', quotes > 0 ? `${hoursFormat.format(quotes)} quotes a month` : 'Enter quotes per month')
    setOut('hoursYear', `${hoursFormat.format(hoursSavedYear)} h`)
    setOut('valueYear', `A$${wholeDollars.format(Math.round(valueYear))}`)
    setOut('hoursAfter', `${hoursFormat.format(hoursPerQuoteAfter)} h`)
}

if (form) {
    form.addEventListener('submit', (event) => event.preventDefault())
    form.addEventListener('input', update)
    update()
}
