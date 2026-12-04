const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

function readCookie(name) {
    const prefix = `${name}=`
    const parts = document.cookie.split(';')
    for (const part of parts) {
        const trimmed = part.trim()
        if (trimmed.startsWith(prefix)) {
            return decodeURIComponent(trimmed.slice(prefix.length))
        }
    }
    return ''
}

export async function ensureCsrfToken() {
    const existing = readCookie('csrftoken')
    if (existing) return existing
    const response = await fetch('/api/auth/csrf/', { credentials: 'include' })
    const data = await response.json().catch(() => null)
    return readCookie('csrftoken') || data?.csrfToken || ''
}

export function formatApiError(result, fallback = 'The server rejected the request.') {
    if (!result) return fallback
    if (typeof result === 'string') return result
    if (typeof result !== 'object') return fallback

    const messages = Object.entries(result).map(([field, value]) => {
        const text = Array.isArray(value) ? value.join(' ') : String(value)
        return field === 'detail' ? text : `${field.replaceAll('_', ' ')}: ${text}`
    })
    return messages.join('; ') || fallback
}

export async function apiFetch(url, options = {}) {
    const method = (options.method || 'GET').toUpperCase()
    const headers = new Headers(options.headers || {})

    if (options.body !== undefined && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json')
    }

    if (UNSAFE_METHODS.has(method)) {
        const csrfToken = await ensureCsrfToken()
        if (csrfToken) headers.set('X-CSRFToken', csrfToken)
    }

    const response = await fetch(url, {
        ...options,
        method,
        headers,
        credentials: 'include',
    })

    const data = await response.json().catch(() => null)
    if (!response.ok) {
        const error = new Error(formatApiError(data, `Request failed (${response.status})`))
        error.status = response.status
        error.data = data
        throw error
    }
    return data
}

// The server sends proposal emails in the background. This checks back until
// the email has gone out or failed, and returns the latest proposal record.
export async function waitForEmailResult(proposalId, { timeoutMs = 45000, intervalMs = 1500 } = {}) {
    const deadline = Date.now() + timeoutMs
    let record = null
    while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, intervalMs))
        try {
            record = await apiFetch(`/api/quotes/${proposalId}/`)
        } catch {
            continue
        }
        if (record?.email_status !== 'sending') return record
    }
    return record
}

export async function downloadPdf(url, { method = 'GET', body, filename = 'AlignSolar-Proposal.pdf' } = {}) {
    const upperMethod = method.toUpperCase()
    const headers = new Headers()
    if (body !== undefined) {
        headers.set('Content-Type', 'application/json')
    }
    if (UNSAFE_METHODS.has(upperMethod)) {
        const csrfToken = await ensureCsrfToken()
        if (csrfToken) headers.set('X-CSRFToken', csrfToken)
    }

    const response = await fetch(url, {
        method: upperMethod,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        credentials: 'include',
    })

    if (!response.ok) {
        const data = await response.json().catch(() => null)
        throw new Error(formatApiError(data, `Could not download PDF (${response.status})`))
    }

    const blob = await response.blob()
    const blobUrl = window.URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = blobUrl
    link.download = filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.URL.revokeObjectURL(blobUrl)
}
