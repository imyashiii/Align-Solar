import { useCallback, useEffect, useRef, useState } from 'react'
import LandingPage from './LandingPage.jsx'
import LoginScreen from './LoginScreen.jsx'
import OwnerConsole from './OwnerConsole.jsx'
import ProposalDetailDialog from './ProposalDetail.jsx'
import PublicProposalView from './PublicProposalView.jsx'
import QuoteBuilder from './QuoteBuilder.jsx'
import { apiFetch, waitForEmailResult } from './lib/api.js'
import { buildProposalPayload, formatDateTime, money, proposalToRow, summariseRecords } from './lib/proposal.js'
import './App.css'

function greetingForNow() {
    const hour = new Date().getHours()
    if (hour < 12) return 'Good morning'
    if (hour < 18) return 'Good afternoon'
    return 'Good evening'
}

function todayLabel() {
    return new Date().toLocaleDateString('en-AU', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
    })
}

function initialsFor(name) {
    return (name || 'U')
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0])
        .join('')
        .toUpperCase() || 'U'
}

function seenAcceptedKey(userId) {
    return `alignsolar_seen_accepted_${userId}`
}

function readSeenAcceptedIds(userId) {
    try {
        const raw = window.localStorage.getItem(seenAcceptedKey(userId))
        const parsed = raw ? JSON.parse(raw) : []
        return new Set(Array.isArray(parsed) ? parsed : [])
    } catch {
        return new Set()
    }
}

function markAcceptedIdSeen(userId, proposalId) {
    if (!userId || !proposalId) return
    try {
        const seen = readSeenAcceptedIds(userId)
        seen.add(proposalId)
        window.localStorage.setItem(seenAcceptedKey(userId), JSON.stringify([...seen]))
    } catch {
        // Ignore storage restrictions.
    }
}

function getRouteMode() {
    const pathMatch = window.location.pathname.match(/^\/p\/([^/]+)\/?$/)
    if (pathMatch) {
        return { kind: 'public-proposal', token: decodeURIComponent(pathMatch[1]) }
    }
    const params = new URLSearchParams(window.location.search)
    const inviteToken = params.get('invite') || ''
    return { kind: 'workspace', inviteToken }
}

function App() {
    const route = getRouteMode()
    const [apiStatus, setApiStatus] = useState('Connecting')
    const [authLoading, setAuthLoading] = useState(route.kind === 'workspace')
    const [currentUser, setCurrentUser] = useState(null)
    const [activeTab, setActiveTab] = useState('overview')
    const [alertCount, setAlertCount] = useState(0)
    // null shows the public landing page; 'login' or 'signup' shows the auth screen.
    const [authMode, setAuthMode] = useState(route.inviteToken ? 'signup' : null)

    const [builderOpen, setBuilderOpen] = useState(false)
    const [editingProposal, setEditingProposal] = useState(null)
    const [records, setRecords] = useState([])
    const [binRecords, setBinRecords] = useState([])
    const [loadError, setLoadError] = useState(null)
    const [lastSaved, setLastSaved] = useState(null)
    const [acceptedPopup, setAcceptedPopup] = useState(null)
    const [rowMenu, setRowMenu] = useState(null)
    const [confirmDeleteRowId, setConfirmDeleteRowId] = useState(null)
    const [deletingRowId, setDeletingRowId] = useState(null)
    const [binBusyId, setBinBusyId] = useState(null)
    const [confirmPermanentId, setConfirmPermanentId] = useState(null)

    const [selectedProposal, setSelectedProposal] = useState(null)
    const [proposalLoading, setProposalLoading] = useState(false)
    const [proposalError, setProposalError] = useState(null)
    const proposalRequestRef = useRef(0)

    const applyProposalsError = useCallback((err) => {
        if (err.status === 401 || err.status === 403) {
            setCurrentUser(null)
            setRecords([])
            return
        }
        setLoadError('Could not load saved proposals.')
    }, [])

    const loadProposals = useCallback(async () => {
        try {
            const [activeData, binData] = await Promise.all([
                apiFetch('/api/quotes/'),
                apiFetch('/api/quotes/bin/'),
            ])
            setRecords(activeData)
            setBinRecords(binData)
            setLoadError(null)
        } catch (err) {
            applyProposalsError(err)
        }
    }, [applyProposalsError])

    useEffect(() => {
        fetch('/api/health/')
            .then((response) => {
                if (!response.ok) throw new Error('API unavailable')
                return response.json()
            })
            .then(() => setApiStatus('Connected'))
            .catch(() => setApiStatus('Offline'))
    }, [])

    useEffect(() => {
        if (route.kind !== 'workspace') return
        let ignore = false

        apiFetch('/api/auth/me/')
            .then((user) => {
                if (ignore) return
                setCurrentUser(user)
                setAlertCount(user.unacknowledged_alert_count || 0)
            })
            .catch(() => {
                if (!ignore) setCurrentUser(null)
            })
            .finally(() => {
                if (!ignore) setAuthLoading(false)
            })

        return () => {
            ignore = true
        }
    }, [route.kind])

    useEffect(() => {
        if (!currentUser) return
        let ignore = false

        function syncProposals() {
            Promise.all([apiFetch('/api/quotes/'), apiFetch('/api/quotes/bin/')])
                .then(([data, binData]) => {
                    if (ignore) return
                    setRecords(data)
                    setBinRecords(binData)
                    setLoadError(null)
                    const seen = readSeenAcceptedIds(currentUser.id)
                    const newlyAccepted = data.find((item) => item.status === 'accepted' && !seen.has(item.id))
                    if (newlyAccepted) {
                        setAcceptedPopup(newlyAccepted)
                    }
                })
                .catch((err) => {
                    if (!ignore) applyProposalsError(err)
                })
        }

        syncProposals()
        const timer = window.setInterval(syncProposals, 30000)
        window.addEventListener('focus', syncProposals)

        return () => {
            ignore = true
            window.clearInterval(timer)
            window.removeEventListener('focus', syncProposals)
        }
    }, [currentUser, applyProposalsError])

    useEffect(() => {
        if (!rowMenu) return undefined
        function handlePointerDown(event) {
            if (
                event.target.closest('.row-menu-popover') ||
                event.target.closest('.row-menu-trigger')
            ) {
                return
            }
            setRowMenu(null)
            setConfirmDeleteRowId(null)
        }
        function handleKeyDown(event) {
            if (event.key === 'Escape') {
                setRowMenu(null)
                setConfirmDeleteRowId(null)
            }
        }
        document.addEventListener('mousedown', handlePointerDown)
        document.addEventListener('keydown', handleKeyDown)
        return () => {
            document.removeEventListener('mousedown', handlePointerDown)
            document.removeEventListener('keydown', handleKeyDown)
        }
    }, [rowMenu])

    if (route.kind === 'public-proposal') {
        return <PublicProposalView token={route.token} />
    }

    if (authLoading) {
        return (
            <div className="auth-shell">
                <div className="auth-card">
                    <p className="proposal-state" role="status">Checking session…</p>
                </div>
            </div>
        )
    }

    if (!currentUser) {
        if (authMode === null) {
            return (
                <LandingPage
                    onSignIn={() => setAuthMode('login')}
                    onStartTrial={() => setAuthMode('signup')}
                />
            )
        }
        return (
            <LoginScreen
                initialMode={authMode}
                initialInviteToken={route.inviteToken}
                onBack={() => setAuthMode(null)}
                onAuthenticated={(user) => {
                    setCurrentUser(user)
                    setAlertCount(user.unacknowledged_alert_count || 0)
                    setActiveTab('overview')
                    setAuthMode(null)
                    if (window.location.search) {
                        window.history.replaceState({}, '', window.location.pathname)
                    }
                }}
            />
        )
    }

    const rows = records.map(proposalToRow)
    const stats = summariseRecords(records)
    const proposalDialogOpen = Boolean(selectedProposal || proposalLoading || proposalError)
    const displayName = currentUser.full_name || currentUser.username
    const firstName = displayName.split(/\s+/)[0] || displayName
    const initials = initialsFor(displayName)
    const companyName = currentUser.company?.name || 'Platform Owner'
    const roleLabel = currentUser.is_platform_owner
        ? 'Platform owner'
        : currentUser.role === 'company_admin'
            ? 'Company admin'
            : 'Staff'

    async function handleLogout() {
        try {
            await apiFetch('/api/auth/logout/', { method: 'POST' })
        } catch {
            // Even if session already expired/revoked on server, clear local state.
        }
        setCurrentUser(null)
        setRecords([])
        setBinRecords([])
        setAuthMode(null)
        setRowMenu(null)
        setSelectedProposal(null)
        setBuilderOpen(false)
        setEditingProposal(null)
        setAcceptedPopup(null)
        setLastSaved(null)
    }

    async function saveProposal(draft, { sendEmail = false } = {}) {
        const isEdit = Boolean(editingProposal)
        const endpoint = isEdit ? `/api/quotes/${editingProposal.id}/` : '/api/quotes/'
        const method = isEdit ? 'PUT' : 'POST'
        const saved = await apiFetch(endpoint, {
            method,
            body: JSON.stringify(buildProposalPayload(draft)),
        })

        let finalProposal = saved
        if (sendEmail) {
            try {
                const emailRes = await apiFetch(`/api/quotes/${saved.id}/send-email/`, {
                    method: 'POST',
                })
                if (emailRes.proposal) finalProposal = emailRes.proposal
            } catch (emailErr) {
                setEditingProposal(saved)
                await loadProposals()
                throw emailErr
            }
        }

        const emailStatus = sendEmail ? (finalProposal.email_status || 'sent') : null
        setLastSaved({
            id: finalProposal.id,
            customer: finalProposal.customer_name,
            email: finalProposal.customer_email,
            total: finalProposal.pricing?.estimated_total,
            updated: isEdit,
            emailed: sendEmail,
            emailStatus,
            emailError: finalProposal.email_error || '',
        })
        setBuilderOpen(false)
        setEditingProposal(null)
        loadProposals()

        // The email goes out in the background; update the banner when it lands.
        if (emailStatus === 'sending') {
            waitForEmailResult(finalProposal.id).then((result) => {
                setLastSaved((current) => (
                    current && current.id === finalProposal.id
                        ? {
                            ...current,
                            emailStatus: result?.email_status || 'sending',
                            emailError: result?.email_error || '',
                        }
                        : current
                ))
                loadProposals()
            })
        }
    }

    async function openProposal(id) {
        const requestId = proposalRequestRef.current + 1
        proposalRequestRef.current = requestId
        setSelectedProposal(null)
        setProposalError(null)
        setProposalLoading(true)

        try {
            const record = await apiFetch(`/api/quotes/${id}/`)
            if (requestId === proposalRequestRef.current) setSelectedProposal(record)
        } catch (error) {
            if (requestId !== proposalRequestRef.current) return
            if (error.status === 401 || error.status === 403) {
                setCurrentUser(null)
                return
            }
            setProposalError(
                error instanceof TypeError
                    ? 'Could not reach the server. Check the connection and try again.'
                    : error.message,
            )
        } finally {
            if (requestId === proposalRequestRef.current) setProposalLoading(false)
        }
    }

    function closeProposal() {
        proposalRequestRef.current += 1
        setSelectedProposal(null)
        setProposalLoading(false)
        setProposalError(null)
    }

    function openBuilder() {
        setLastSaved(null)
        setEditingProposal(null)
        setBuilderOpen(true)
    }

    function openEditDraft(proposal) {
        if (!proposal) return
        closeProposal()
        setLastSaved(null)
        setEditingProposal(proposal)
        setBuilderOpen(true)
    }

    function closeBuilder() {
        setBuilderOpen(false)
        setEditingProposal(null)
    }

    function dismissAcceptedPopup() {
        if (acceptedPopup) {
            markAcceptedIdSeen(currentUser.id, acceptedPopup.id)
        }
        setAcceptedPopup(null)
    }

    function handleProposalUpdated(updated) {
        const previous = records.find((item) => item.id === updated.id) || selectedProposal
        setSelectedProposal(updated)
        setRecords((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
        if (updated.status === 'accepted' && previous?.status !== 'accepted') {
            setAcceptedPopup(updated)
        }
    }

    function handleProposalDeleted(deletedId) {
        setRecords((prev) => prev.filter((item) => item.id !== deletedId))
        if (lastSaved?.id === deletedId) setLastSaved(null)
        closeProposal()
        loadProposals()
    }

    function toggleRowMenu(event, proposalId) {
        event.stopPropagation()
        setConfirmDeleteRowId(null)
        if (rowMenu?.id === proposalId) {
            setRowMenu(null)
            return
        }
        const rect = event.currentTarget.getBoundingClientRect()
        setRowMenu({
            id: proposalId,
            top: Math.min(window.innerHeight - 130, rect.bottom + 6),
            right: Math.max(12, window.innerWidth - rect.right),
        })
    }

    async function deleteProposalFromRow(proposalId) {
        setDeletingRowId(proposalId)
        setLoadError(null)
        try {
            await apiFetch(`/api/quotes/${proposalId}/`, { method: 'DELETE' })
            setRecords((prev) => prev.filter((item) => item.id !== proposalId))
            if (lastSaved?.id === proposalId) setLastSaved(null)
            if (selectedProposal?.id === proposalId) closeProposal()
            setRowMenu(null)
            setConfirmDeleteRowId(null)
            await loadProposals()
        } catch (err) {
            setLoadError(err.message || 'Could not delete proposal.')
        } finally {
            setDeletingRowId(null)
        }
    }

    async function restoreFromBin(proposalId) {
        setBinBusyId(proposalId)
        setLoadError(null)
        try {
            await apiFetch(`/api/quotes/${proposalId}/restore/`, { method: 'POST' })
            setConfirmPermanentId(null)
            await loadProposals()
        } catch (err) {
            setLoadError(err.message || 'Could not restore proposal.')
        } finally {
            setBinBusyId(null)
        }
    }

    async function permanentDeleteFromBin(proposalId) {
        setBinBusyId(proposalId)
        setLoadError(null)
        try {
            await apiFetch(`/api/quotes/${proposalId}/permanent/`, { method: 'DELETE' })
            setBinRecords((prev) => prev.filter((item) => item.id !== proposalId))
            setConfirmPermanentId(null)
        } catch (err) {
            setLoadError(err.message || 'Could not permanently delete proposal.')
        } finally {
            setBinBusyId(null)
        }
    }

    return (
        <div className="app-shell">
            {builderOpen && (
                <QuoteBuilder
                    companyProfile={currentUser.company}
                    initialProposal={editingProposal}
                    onClose={closeBuilder}
                    onSave={saveProposal}
                />
            )}

            {proposalDialogOpen && (
                <ProposalDetailDialog
                    proposal={selectedProposal}
                    loading={proposalLoading}
                    error={proposalError}
                    onClose={closeProposal}
                    onProposalUpdated={handleProposalUpdated}
                    onEditDraft={openEditDraft}
                    onProposalDeleted={handleProposalDeleted}
                />
            )}

            {acceptedPopup && (
                <div className="accepted-popup-overlay" role="alertdialog" aria-modal="true" aria-labelledby="accepted-popup-title">
                    <div className="accepted-popup">
                        <div className="accepted-popup-badge">✓ Project signed up</div>
                        <h2 id="accepted-popup-title">Proposal accepted</h2>
                        <p>
                            This project has been signed up: <strong>Proposal #{acceptedPopup.id}</strong> for{' '}
                            <strong>{acceptedPopup.customer_name}</strong> ({money(acceptedPopup.pricing?.estimated_total)}).
                        </p>
                        <div className="accepted-popup-actions">
                            <button
                                type="button"
                                className="secondary-button"
                                onClick={() => {
                                    const id = acceptedPopup.id
                                    dismissAcceptedPopup()
                                    openProposal(id)
                                }}
                            >
                                View proposal
                            </button>
                            <button type="button" className="primary-button" onClick={dismissAcceptedPopup}>
                                Got it
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {rowMenu && (
                <div
                    className="row-menu-popover"
                    role="menu"
                    style={{ top: `${rowMenu.top}px`, right: `${rowMenu.right}px` }}
                >
                    <button
                        type="button"
                        role="menuitem"
                        className="row-menu-item"
                        onClick={() => {
                            const id = rowMenu.id
                            setRowMenu(null)
                            setConfirmDeleteRowId(null)
                            openProposal(id)
                        }}
                    >
                        View
                    </button>
                    {confirmDeleteRowId === rowMenu.id ? (
                        <div className="row-menu-confirm">
                            <button
                                type="button"
                                role="menuitem"
                                className="row-menu-item is-danger is-confirm"
                                disabled={deletingRowId === rowMenu.id}
                                onClick={() => deleteProposalFromRow(rowMenu.id)}
                            >
                                {deletingRowId === rowMenu.id ? 'Deleting…' : 'Confirm delete'}
                            </button>
                            <button
                                type="button"
                                className="row-menu-item"
                                disabled={deletingRowId === rowMenu.id}
                                onClick={() => setConfirmDeleteRowId(null)}
                            >
                                Cancel
                            </button>
                        </div>
                    ) : (
                        <button
                            type="button"
                            role="menuitem"
                            className="row-menu-item is-danger"
                            onClick={() => setConfirmDeleteRowId(rowMenu.id)}
                        >
                            Delete
                        </button>
                    )}
                </div>
            )}

            <aside className="sidebar">
                <div className="brand">
                    <div className="brand-mark">A</div>
                    <div>
                        <div className="brand-name">AlignSolar</div>
                        <div className="brand-caption">PROPOSAL STUDIO</div>
                    </div>
                </div>

                <div className="workspace-label">WORKSPACE</div>
                <nav className="side-nav" aria-label="Main navigation">
                    <button
                        className={`nav-item ${activeTab === 'overview' ? 'active' : ''}`}
                        type="button"
                        aria-current={activeTab === 'overview' ? 'page' : undefined}
                        onClick={() => setActiveTab('overview')}
                    >
                        <span>▦</span> Overview
                    </button>
                    <button
                        className={`nav-item ${activeTab === 'bin' ? 'active' : ''}`}
                        type="button"
                        aria-current={activeTab === 'bin' ? 'page' : undefined}
                        onClick={() => setActiveTab('bin')}
                    >
                        <span>🗑</span> Bin
                        {binRecords.length > 0 && <span className="nav-badge">{binRecords.length}</span>}
                    </button>
                    {currentUser.is_platform_owner && (
                        <button
                            className={`nav-item ${activeTab === 'owner' ? 'active' : ''}`}
                            type="button"
                            aria-current={activeTab === 'owner' ? 'page' : undefined}
                            onClick={() => setActiveTab('owner')}
                        >
                            <span>🛡</span> Owner security
                            {alertCount > 0 && <span className="nav-badge">{alertCount}</span>}
                        </button>
                    )}
                </nav>

                <div className="sidebar-bottom">
                    <div className="profile">
                        <div className="avatar">{initials}</div>
                        <div className="profile-copy">
                            <strong>{displayName}</strong>
                            <span>{companyName} · {roleLabel}</span>
                        </div>
                    </div>
                </div>
            </aside>

            <main className="main-content">
                <header className="topbar">
                    <div className="breadcrumb">
                        {companyName} <span>/</span>{' '}
                        <strong>
                            {activeTab === 'owner' ? 'Owner Security' : activeTab === 'bin' ? 'Bin' : 'Overview'}
                        </strong>
                    </div>
                    <div className="topbar-right">
                        <span className="company-pill">{roleLabel}</span>
                        <div className={`api-status ${apiStatus === 'Connected' ? 'is-connected' : ''}`}>
                            <span className="status-dot" />
                            API {apiStatus}
                        </div>
                        <button type="button" className="signout-button" onClick={handleLogout}>
                            Sign out
                        </button>
                        <div className="avatar top-avatar">{initials}</div>
                    </div>
                </header>

                <section className="page">
                    {activeTab === 'owner' && currentUser.is_platform_owner ? (
                        <>
                            <div className="welcome-row">
                                <div>
                                    <div className="eyebrow">{todayLabel()}</div>
                                    <h1>Owner security &amp; tenant control</h1>
                                    <p className="welcome-copy">
                                        Manage client companies, invite or suspend staff accounts, and review session warnings and audit logs.
                                    </p>
                                </div>
                            </div>
                            <OwnerConsole onAlertsChanged={setAlertCount} />
                        </>
                    ) : activeTab === 'bin' ? (
                        <>
                            <div className="welcome-row">
                                <div>
                                    <div className="eyebrow">{todayLabel()}</div>
                                    <h1>Deleted proposals (Bin)</h1>
                                    <p className="welcome-copy">
                                        Proposals moved to the Bin are hidden from customers and your main overview. Restore any proposal or delete it permanently.
                                    </p>
                                </div>
                            </div>

                            {loadError && <div className="panel-notice" role="alert">{loadError}</div>}

                            <article className="panel proposals-panel">
                                <div className="panel-heading">
                                    <div>
                                        <h2>Bin ({binRecords.length})</h2>
                                        <p>
                                            {binRecords.length > 0
                                                ? 'Restore a proposal back to Overview, or delete permanently when no longer needed.'
                                                : 'Your Bin is empty.'}
                                        </p>
                                    </div>
                                </div>

                                <div className="table-wrap">
                                    <table>
                                        <thead>
                                            <tr>
                                                <th scope="col">Customer</th>
                                                {currentUser.is_platform_owner && <th scope="col">Company</th>}
                                                <th scope="col">System</th>
                                                <th scope="col">Total price</th>
                                                <th scope="col">Status</th>
                                                <th scope="col">Deleted</th>
                                                <th scope="col">Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {binRecords.length === 0 ? (
                                                <tr>
                                                    <td colSpan={currentUser.is_platform_owner ? 7 : 6} className="updated-cell">
                                                        No deleted proposals in the Bin.
                                                    </td>
                                                </tr>
                                            ) : (
                                                binRecords.map((item) => {
                                                    const row = proposalToRow(item)
                                                    const busy = binBusyId === item.id
                                                    return (
                                                        <tr key={item.id}>
                                                            <td>
                                                                <div className="customer-cell">
                                                                    <div className="customer-avatar">{row.initials}</div>
                                                                    <div><strong>{row.name}</strong><span>{row.location}</span></div>
                                                                </div>
                                                            </td>
                                                            {currentUser.is_platform_owner && (
                                                                <td className="system-cell">{row.companyName || '—'}</td>
                                                            )}
                                                            <td className="system-cell">{row.system}</td>
                                                            <td className="value-cell">{row.value}</td>
                                                            <td><span className={`status-pill ${row.tone}`}>{row.status}</span></td>
                                                            <td className="updated-cell">{formatDateTime(item.deleted_at) ?? '—'}</td>
                                                            <td>
                                                                <div className="owner-inline-action">
                                                                    <button
                                                                        type="button"
                                                                        className="secondary-button"
                                                                        disabled={busy}
                                                                        onClick={() => restoreFromBin(item.id)}
                                                                    >
                                                                        Restore
                                                                    </button>
                                                                    {confirmPermanentId === item.id ? (
                                                                        <>
                                                                            <button
                                                                                type="button"
                                                                                className="proposal-action-danger is-confirm"
                                                                                disabled={busy}
                                                                                onClick={() => permanentDeleteFromBin(item.id)}
                                                                            >
                                                                                {busy ? 'Deleting…' : 'Confirm delete'}
                                                                            </button>
                                                                            <button
                                                                                type="button"
                                                                                className="secondary-button"
                                                                                disabled={busy}
                                                                                onClick={() => setConfirmPermanentId(null)}
                                                                            >
                                                                                Cancel
                                                                            </button>
                                                                        </>
                                                                    ) : (
                                                                        <button
                                                                            type="button"
                                                                            className="proposal-action-danger"
                                                                            disabled={busy}
                                                                            onClick={() => setConfirmPermanentId(item.id)}
                                                                        >
                                                                            Delete permanently
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            </td>
                                                        </tr>
                                                    )
                                                })
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </article>
                        </>
                    ) : (
                        <>
                            <div className="welcome-row">
                                <div>
                                    <div className="eyebrow">{todayLabel()}</div>
                                    <h1>{greetingForNow()}, {firstName}</h1>
                                    <p className="welcome-copy">
                                        {currentUser.is_platform_owner
                                            ? 'Viewing proposals across your platform. Use Owner security to manage client companies.'
                                            : `Isolated workspace for ${companyName}. Only your company’s proposals appear here.`}
                                    </p>
                                </div>
                                <button className="primary-button" type="button" onClick={openBuilder}>
                                    <span>＋</span> New proposal
                                </button>
                            </div>

                            {lastSaved && (
                                <div className="saved-banner" role="status">
                                    <div>
                                        <strong>
                                            {!lastSaved.emailed
                                                ? `${lastSaved.updated ? 'Draft updated' : 'Draft saved'}: proposal #${lastSaved.id} for ${lastSaved.customer}.`
                                                : lastSaved.emailStatus === 'sending'
                                                    ? `Proposal #${lastSaved.id} saved. Sending email to ${lastSaved.email || lastSaved.customer}…`
                                                    : lastSaved.emailStatus === 'failed'
                                                        ? `Proposal #${lastSaved.id} saved, but the email could not be sent.`
                                                        : `Proposal #${lastSaved.id} emailed to ${lastSaved.email || lastSaved.customer}.`}
                                        </strong>
                                        <span>
                                            Total price {money(lastSaved.total)}.{' '}
                                            {!lastSaved.emailed
                                                ? 'Not sent to the customer.'
                                                : lastSaved.emailStatus === 'failed'
                                                    ? `${lastSaved.emailError} Open the proposal to try again.`
                                                    : lastSaved.emailStatus === 'sending'
                                                        ? 'You can keep working while it sends.'
                                                        : 'Status updated to Awaiting customer.'}
                                        </span>
                                    </div>
                                    <div className="saved-banner-actions">
                                        <button className="secondary-button" type="button" onClick={() => openProposal(lastSaved.id)}>
                                            View proposal
                                        </button>
                                        <button className="icon-button" type="button" onClick={() => setLastSaved(null)} aria-label="Dismiss">×</button>
                                    </div>
                                </div>
                            )}

                            <section className="stats-grid" aria-label="Proposal summary">
                                <article className="stat-card">
                                    <div className="stat-top"><span>Saved proposals</span><span className="stat-icon lilac">▤</span></div>
                                    <strong>{stats.total}</strong>
                                    <div className="stat-foot"><span>{currentUser.is_platform_owner ? 'Across platform' : companyName}</span></div>
                                </article>
                                <article className="stat-card">
                                    <div className="stat-top"><span>Awaiting customer</span><span className="stat-icon yellow">◷</span></div>
                                    <strong>{stats.awaiting}</strong>
                                    <div className="stat-foot"><span>Marked as sent</span></div>
                                </article>
                                <article className="stat-card">
                                    <div className="stat-top"><span>Accepted</span><span className="stat-icon mint">✓</span></div>
                                    <strong>{stats.accepted}</strong>
                                    <div className="stat-foot"><span>Marked as accepted</span></div>
                                </article>
                                <article className="stat-card">
                                    <div className="stat-top"><span>Estimated customer value</span><span className="stat-icon blue">A$</span></div>
                                    <strong className="stat-value">{money(stats.value)}</strong>
                                    <div className="stat-foot"><span>Sum of estimated totals</span></div>
                                </article>
                            </section>

                            <section className="content-grid">
                                <article className="panel proposals-panel">
                                    <div className="panel-heading">
                                        <div>
                                            <h2>Recent proposals</h2>
                                            <p>
                                                {rows.length > 0
                                                    ? 'Select a proposal to view details, company profile, and its isolated customer link'
                                                    : 'No proposals saved yet. Start a new proposal to create your first quote.'}
                                            </p>
                                        </div>
                                    </div>

                                    {loadError && <div className="panel-notice" role="alert">{loadError}</div>}

                                    <div className="table-wrap">
                                        <table>
                                            <thead>
                                                <tr>
                                                    <th scope="col">Customer</th>
                                                    {currentUser.is_platform_owner && <th scope="col">Company</th>}
                                                    <th scope="col">System</th>
                                                    <th scope="col">Estimated value</th>
                                                    <th scope="col">Status</th>
                                                    <th scope="col">Created</th>
                                                    <th scope="col" className="row-actions-head">Actions</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {rows.length === 0 ? (
                                                    <tr>
                                                        <td colSpan={currentUser.is_platform_owner ? 7 : 6} className="updated-cell">
                                                            No proposals found for this workspace yet.
                                                        </td>
                                                    </tr>
                                                ) : (
                                                    rows.map((proposal) => (
                                                        <tr
                                                            key={proposal.id}
                                                            className="proposal-row is-clickable"
                                                            tabIndex={0}
                                                            aria-haspopup="dialog"
                                                            onClick={() => openProposal(proposal.id)}
                                                            onKeyDown={(event) => {
                                                                if (event.key === 'Enter' || event.key === ' ') {
                                                                    event.preventDefault()
                                                                    openProposal(proposal.id)
                                                                }
                                                            }}
                                                        >
                                                            <td>
                                                                <div className="customer-cell">
                                                                    <div className="customer-avatar">{proposal.initials}</div>
                                                                    <div><strong>{proposal.name}</strong><span>{proposal.location}</span></div>
                                                                </div>
                                                            </td>
                                                            {currentUser.is_platform_owner && (
                                                                <td className="system-cell">{proposal.companyName || '—'}</td>
                                                            )}
                                                            <td className="system-cell">{proposal.system}</td>
                                                            <td className="value-cell">{proposal.value}</td>
                                                            <td><span className={`status-pill ${proposal.tone}`}>{proposal.status}</span></td>
                                                            <td className="updated-cell">{proposal.updated}</td>
                                                            <td className="row-actions-cell" onClick={(e) => e.stopPropagation()}>
                                                                <button
                                                                    type="button"
                                                                    className="row-menu-trigger"
                                                                    aria-label={`Actions for ${proposal.name}`}
                                                                    aria-expanded={rowMenu?.id === proposal.id}
                                                                    onClick={(e) => toggleRowMenu(e, proposal.id)}
                                                                >
                                                                    ⋮
                                                                </button>
                                                            </td>
                                                        </tr>
                                                    ))
                                                )}
                                            </tbody>
                                        </table>
                                    </div>

                                    <div className="panel-footer">
                                        <span>
                                            Showing {rows.length} saved {rows.length === 1 ? 'proposal' : 'proposals'}
                                        </span>
                                    </div>
                                </article>

                                <aside className="right-column">
                                    <article className="start-card">
                                        <div className="card-spark">✳</div>
                                        <div className="eyebrow">Quick start</div>
                                        <h2>Build your next proposal</h2>
                                        <p>Six guided steps: customer and site, roof and layout, equipment, optional extras, pricing and a final preview.</p>
                                        <button className="secondary-button" type="button" onClick={openBuilder}>Start a proposal <span>→</span></button>
                                        <div className="start-card-bottom"><span>Usually takes 5–10 minutes</span></div>
                                    </article>

                                    <article className="info-card">
                                        <div className="info-icon">A$</div>
                                        <div>
                                            <div className="info-title">Incentives are estimates</div>
                                            <p>
                                                STC, battery and state rebate figures are entered by hand and shown separately from the system price.
                                                Eligibility and scheme rules are not checked yet.
                                            </p>
                                        </div>
                                    </article>

                                    <article className="info-card">
                                        <div className="info-icon">◎</div>
                                        <div>
                                            <div className="info-title">Google Maps test preview</div>
                                            <p>
                                                Satellite rooftop preview is active for testing. Automated roof measurement and panel placement can be connected later via a paid solar imagery API.
                                            </p>
                                        </div>
                                    </article>
                                </aside>
                            </section>
                        </>
                    )}

                    <footer className="page-footer">
                        <span>AlignSolar Proposal Studio</span>
                        <span>Private multi-company workspace · AUD</span>
                    </footer>
                </section>
            </main>
        </div>
    )
}

export default App
