import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from './lib/api.js'
import { STATES, formatDateTime } from './lib/proposal.js'

const EMPTY_COMPANY = {
    name: '',
    abn: '',
    contact_name: '',
    contact_email: '',
    contact_phone: '',
    address: '',
    suburb: '',
    state: 'NSW',
    postcode: '',
}

const EMPTY_USER = {
    username: '',
    email: '',
    full_name: '',
    company: '',
    role: 'staff',
    password: '',
}

const EMPTY_INVITE = {
    company: '',
    email: '',
    full_name: '',
    role: 'staff',
}

export default function OwnerConsole({ onAlertsChanged }) {
    const [alerts, setAlerts] = useState([])
    const [companies, setCompanies] = useState([])
    const [users, setUsers] = useState([])
    const [invites, setInvites] = useState([])
    const [auditLogs, setAuditLogs] = useState([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState(null)
    const [notice, setNotice] = useState(null)

    const [companyForm, setCompanyForm] = useState(EMPTY_COMPANY)
    const [userForm, setUserForm] = useState(EMPTY_USER)
    const [inviteForm, setInviteForm] = useState(EMPTY_INVITE)
    const [createdInviteLink, setCreatedInviteLink] = useState('')
    const [reasonMap, setReasonMap] = useState({})
    const [busyId, setBusyId] = useState(null)

    const fetchOwnerSnapshot = useCallback(async () => {
        const [alertsData, companiesData, usersData, invitesData, logsData] = await Promise.all([
            apiFetch('/api/owner/security/alerts/'),
            apiFetch('/api/owner/companies/'),
            apiFetch('/api/owner/users/'),
            apiFetch('/api/owner/invites/'),
            apiFetch('/api/owner/security/audit-logs/'),
        ])
        return { alertsData, companiesData, usersData, invitesData, logsData }
    }, [])

    const applyOwnerSnapshot = useCallback(
        ({ alertsData, companiesData, usersData, invitesData, logsData }) => {
            setAlerts(alertsData)
            setCompanies(companiesData)
            setUsers(usersData)
            setInvites(invitesData)
            setAuditLogs(logsData)
            onAlertsChanged?.(alertsData.filter((a) => !a.acknowledged).length)

            const firstClientCompany = companiesData.find((c) => !c.is_owner_company) || companiesData[0]
            if (firstClientCompany) {
                setUserForm((prev) => (prev.company ? prev : { ...prev, company: String(firstClientCompany.id) }))
                setInviteForm((prev) => (prev.company ? prev : { ...prev, company: String(firstClientCompany.id) }))
            }
        },
        [onAlertsChanged],
    )

    const loadAll = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            const snapshot = await fetchOwnerSnapshot()
            applyOwnerSnapshot(snapshot)
        } catch (err) {
            setError(err.message)
        } finally {
            setLoading(false)
        }
    }, [applyOwnerSnapshot, fetchOwnerSnapshot])

    useEffect(() => {
        let ignore = false
        fetchOwnerSnapshot()
            .then((snapshot) => {
                if (ignore) return
                applyOwnerSnapshot(snapshot)
                setError(null)
            })
            .catch((err) => {
                if (!ignore) setError(err.message)
            })
            .finally(() => {
                if (!ignore) setLoading(false)
            })
        return () => {
            ignore = true
        }
    }, [applyOwnerSnapshot, fetchOwnerSnapshot])

    function getReason(key, fallback) {
        const val = (reasonMap[key] || '').trim()
        return val.length >= 3 ? val : fallback
    }

    async function handleAcknowledge(alertId) {
        setBusyId(`alert-${alertId}`)
        setError(null)
        try {
            await apiFetch(`/api/owner/security/alerts/${alertId}/acknowledge/`, { method: 'POST' })
            await loadAll()
        } catch (err) {
            setError(err.message)
        } finally {
            setBusyId(null)
        }
    }

    async function handleCreateCompany(event) {
        event.preventDefault()
        setBusyId('create-company')
        setError(null)
        setNotice(null)
        try {
            const created = await apiFetch('/api/owner/companies/', {
                method: 'POST',
                body: JSON.stringify(companyForm),
            })
            setCompanyForm(EMPTY_COMPANY)
            setNotice(`Created client company "${created.name}".`)
            await loadAll()
        } catch (err) {
            setError(err.message)
        } finally {
            setBusyId(null)
        }
    }

    async function handleCompanyToggle(company) {
        const action = company.is_suspended ? 'unblock' : 'suspend'
        const reason = getReason(
            `company-${company.id}`,
            company.is_suspended ? 'Unblocked by platform owner' : 'Suspended by platform owner',
        )
        setBusyId(`company-${company.id}`)
        setError(null)
        setNotice(null)
        try {
            await apiFetch(`/api/owner/companies/${company.id}/${action}/`, {
                method: 'POST',
                body: JSON.stringify({ reason }),
            })
            setReasonMap((prev) => ({ ...prev, [`company-${company.id}`]: '' }))
            setNotice(`Company "${company.name}" ${action}ed.`)
            await loadAll()
        } catch (err) {
            setError(err.message)
        } finally {
            setBusyId(null)
        }
    }

    async function handleCreateUser(event) {
        event.preventDefault()
        setBusyId('create-user')
        setError(null)
        setNotice(null)
        try {
            const created = await apiFetch('/api/owner/users/', {
                method: 'POST',
                body: JSON.stringify({
                    ...userForm,
                    company: Number(userForm.company),
                }),
            })
            setUserForm((prev) => ({ ...EMPTY_USER, company: prev.company }))
            setNotice(`Created ${created.role} account "${created.username}".`)
            await loadAll()
        } catch (err) {
            setError(err.message)
        } finally {
            setBusyId(null)
        }
    }

    async function handleCreateInvite(event) {
        event.preventDefault()
        setBusyId('create-invite')
        setError(null)
        setNotice(null)
        setCreatedInviteLink('')
        try {
            const created = await apiFetch('/api/owner/invites/', {
                method: 'POST',
                body: JSON.stringify({
                    ...inviteForm,
                    company: Number(inviteForm.company),
                }),
            })
            const link = `${window.location.origin}/?invite=${encodeURIComponent(created.invite_token)}`
            setCreatedInviteLink(link)
            setInviteForm((prev) => ({ ...EMPTY_INVITE, company: prev.company }))
            setNotice(`Created one-time invite for ${created.email}.`)
            await loadAll()
        } catch (err) {
            setError(err.message)
        } finally {
            setBusyId(null)
        }
    }

    async function handleUserAction(user, action) {
        const key = `user-${user.id}`
        const reason = getReason(
            key,
            action === 'unblock'
                ? 'Unblocked by platform owner'
                : action === 'suspend'
                    ? 'Suspended by platform owner'
                    : 'Forced logout by platform owner',
        )
        setBusyId(key)
        setError(null)
        setNotice(null)
        try {
            const res = await apiFetch(`/api/owner/users/${user.id}/${action}/`, {
                method: 'POST',
                body: JSON.stringify({ reason }),
            })
            setReasonMap((prev) => ({ ...prev, [key]: '' }))
            if (action === 'revoke-sessions') {
                const count = res?.revoked_sessions ?? 0
                setNotice(
                    count > 0
                        ? `Logged out ${count} active session(s) for "${user.username}".`
                        : `No active sessions to log out for "${user.username}".`,
                )
            } else {
                setNotice(`Updated "${user.username}" (${action}).`)
            }
            await loadAll()
        } catch (err) {
            setError(err.message)
        } finally {
            setBusyId(null)
        }
    }

    async function handleAlertForceLogout(alert) {
        if (!alert.user) return
        setBusyId(`alert-logout-${alert.id}`)
        setError(null)
        setNotice(null)
        try {
            const res = await apiFetch(`/api/owner/users/${alert.user}/revoke-sessions/`, {
                method: 'POST',
                body: JSON.stringify({ reason: `Forced logout from security alert #${alert.id}` }),
            })
            const count = res?.revoked_sessions ?? 0
            setNotice(
                count > 0
                    ? `Logged out ${count} active session(s) for "${alert.username_snapshot}".`
                    : `No active sessions remaining for "${alert.username_snapshot}".`,
            )
            await loadAll()
        } catch (err) {
            setError(err.message)
        } finally {
            setBusyId(null)
        }
    }

    return (
        <div className="owner-console">
            {error && <div className="panel-notice" role="alert">{error}</div>}
            {notice && <div className="saved-banner" role="status"><span>{notice}</span></div>}

            <section className="panel owner-panel">
                <div className="panel-heading">
                    <div>
                        <h2>Security warnings & alerts</h2>
                        <p>
                            Owner-only alerts. Active session counts (&gt;2) and IP/device changes are warning signals only, not proof of password sharing.
                        </p>
                    </div>
                    <button type="button" className="secondary-button" onClick={loadAll} disabled={loading}>
                        Refresh
                    </button>
                </div>

                {alerts.length === 0 ? (
                    <div className="owner-empty">No security alerts recorded.</div>
                ) : (
                    <div className="owner-alert-list">
                        {alerts.map((alert) => (
                            <article
                                key={alert.id}
                                className={`owner-alert-item ${alert.severity === 'critical' ? 'is-critical' : 'is-warning'} ${alert.acknowledged ? 'is-ack' : ''}`}
                            >
                                <div className="owner-alert-top">
                                    <div>
                                        <span className={`status-pill ${alert.severity === 'critical' ? 'danger' : 'amber'}`}>
                                            {alert.severity === 'critical' ? 'Auto-suspended' : 'Session warning'}
                                        </span>
                                        <strong className="owner-alert-title">
                                            {alert.company_name || 'Platform'} · {alert.username_snapshot}
                                            {alert.session_count ? ` · ${alert.session_count} active sessions` : ''}
                                        </strong>
                                    </div>
                                    <span className="owner-time">{formatDateTime(alert.created_at)}</span>
                                </div>
                                <p className="owner-alert-reason">{alert.reason}</p>
                                {alert.signal_note && <p className="owner-alert-note">{alert.signal_note}</p>}
                                {(!alert.acknowledged || alert.user) && (
                                    <div className="owner-alert-actions">
                                        {alert.user && (
                                            <button
                                                type="button"
                                                className="secondary-button"
                                                disabled={busyId === `alert-logout-${alert.id}`}
                                                onClick={() => handleAlertForceLogout(alert)}
                                            >
                                                Force logout
                                            </button>
                                        )}
                                        {!alert.acknowledged && (
                                            <button
                                                type="button"
                                                className="secondary-button"
                                                disabled={busyId === `alert-${alert.id}`}
                                                onClick={() => handleAcknowledge(alert.id)}
                                            >
                                                Acknowledge
                                            </button>
                                        )}
                                    </div>
                                )}
                            </article>
                        ))}
                    </div>
                )}
            </section>

            <div className="owner-grid">
                <section className="panel owner-panel">
                    <div className="panel-heading">
                        <div>
                            <h2>Client companies</h2>
                            <p>Only the platform owner can create, suspend, or unblock client companies.</p>
                        </div>
                    </div>
                    <form className="owner-form" onSubmit={handleCreateCompany}>
                        <div className="owner-form-grid">
                            <input
                                placeholder="Company name *"
                                value={companyForm.name}
                                onChange={(e) => setCompanyForm({ ...companyForm, name: e.target.value })}
                                required
                            />
                            <input
                                placeholder="ABN (optional)"
                                value={companyForm.abn}
                                onChange={(e) => setCompanyForm({ ...companyForm, abn: e.target.value })}
                            />
                            <input
                                placeholder="Contact name"
                                value={companyForm.contact_name}
                                onChange={(e) => setCompanyForm({ ...companyForm, contact_name: e.target.value })}
                            />
                            <input
                                type="email"
                                placeholder="Contact email"
                                value={companyForm.contact_email}
                                onChange={(e) => setCompanyForm({ ...companyForm, contact_email: e.target.value })}
                            />
                            <input
                                placeholder="Contact phone"
                                value={companyForm.contact_phone}
                                onChange={(e) => setCompanyForm({ ...companyForm, contact_phone: e.target.value })}
                            />
                            <select
                                value={companyForm.state}
                                onChange={(e) => setCompanyForm({ ...companyForm, state: e.target.value })}
                            >
                                {STATES.map(([code, label]) => (
                                    <option key={code} value={code}>{label}</option>
                                ))}
                            </select>
                        </div>
                        <button className="primary-button" type="submit" disabled={busyId === 'create-company'}>
                            Add client company
                        </button>
                    </form>

                    <div className="table-wrap">
                        <table>
                            <thead>
                                <tr>
                                    <th scope="col">Company</th>
                                    <th scope="col">Members</th>
                                    <th scope="col">Proposals</th>
                                    <th scope="col">Status</th>
                                    <th scope="col">Owner control</th>
                                </tr>
                            </thead>
                            <tbody>
                                {companies.map((company) => (
                                    <tr key={company.id}>
                                        <td>
                                            <strong>{company.name}</strong>
                                            <div className="owner-sub">{company.contact_email || 'No contact email'}</div>
                                        </td>
                                        <td>{company.member_count}</td>
                                        <td>{company.proposal_count}</td>
                                        <td>
                                            <span className={`status-pill ${company.is_suspended ? 'danger' : 'green'}`}>
                                                {company.is_suspended ? 'Suspended' : company.is_owner_company ? 'Owner' : 'Active'}
                                            </span>
                                        </td>
                                        <td>
                                            {!company.is_owner_company ? (
                                                <div className="owner-inline-action">
                                                    <input
                                                        placeholder="Reason…"
                                                        aria-label={`Reason for ${company.name}`}
                                                        value={reasonMap[`company-${company.id}`] || ''}
                                                        onChange={(e) => setReasonMap({ ...reasonMap, [`company-${company.id}`]: e.target.value })}
                                                    />
                                                    <button
                                                        type="button"
                                                        className="secondary-button"
                                                        disabled={busyId === `company-${company.id}`}
                                                        onClick={() => handleCompanyToggle(company)}
                                                    >
                                                        {company.is_suspended ? 'Unblock' : 'Suspend'}
                                                    </button>
                                                </div>
                                            ) : (
                                                <span className="owner-sub">Protected</span>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </section>

                <section className="panel owner-panel">
                    <div className="panel-heading">
                        <div>
                            <h2>Create or invite staff</h2>
                            <p>Public sign-up is disabled. Provision staff accounts directly or issue a one-time invite link.</p>
                        </div>
                    </div>

                    <form className="owner-form" onSubmit={handleCreateUser}>
                        <div className="owner-form-title">Create user directly</div>
                        <div className="owner-form-grid">
                            <select
                                value={userForm.company}
                                onChange={(e) => setUserForm({ ...userForm, company: e.target.value })}
                                required
                            >
                                <option value="">Select company…</option>
                                {companies.map((c) => (
                                    <option key={c.id} value={c.id}>{c.name}</option>
                                ))}
                            </select>
                            <select
                                value={userForm.role}
                                onChange={(e) => setUserForm({ ...userForm, role: e.target.value })}
                            >
                                <option value="staff">Staff</option>
                                <option value="company_admin">Company Admin</option>
                            </select>
                            <input
                                placeholder="Username *"
                                value={userForm.username}
                                onChange={(e) => setUserForm({ ...userForm, username: e.target.value })}
                                required
                            />
                            <input
                                type="email"
                                placeholder="Email *"
                                value={userForm.email}
                                onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                                required
                            />
                            <input
                                placeholder="Full name"
                                value={userForm.full_name}
                                onChange={(e) => setUserForm({ ...userForm, full_name: e.target.value })}
                            />
                            <input
                                type="password"
                                placeholder="Initial password (min 8) *"
                                minLength={8}
                                value={userForm.password}
                                onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                                required
                            />
                        </div>
                        <button className="primary-button" type="submit" disabled={busyId === 'create-user'}>
                            Create staff account
                        </button>
                    </form>

                    <form className="owner-form owner-form-divider" onSubmit={handleCreateInvite}>
                        <div className="owner-form-title">Or generate invite link ({invites.filter((i) => i.is_active).length} active)</div>
                        <div className="owner-form-grid">
                            <select
                                value={inviteForm.company}
                                onChange={(e) => setInviteForm({ ...inviteForm, company: e.target.value })}
                                required
                            >
                                <option value="">Select company…</option>
                                {companies.map((c) => (
                                    <option key={c.id} value={c.id}>{c.name}</option>
                                ))}
                            </select>
                            <select
                                value={inviteForm.role}
                                onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value })}
                            >
                                <option value="staff">Staff</option>
                                <option value="company_admin">Company Admin</option>
                            </select>
                            <input
                                type="email"
                                placeholder="Invite email *"
                                value={inviteForm.email}
                                onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                                required
                            />
                            <input
                                placeholder="Full name"
                                value={inviteForm.full_name}
                                onChange={(e) => setInviteForm({ ...inviteForm, full_name: e.target.value })}
                            />
                        </div>
                        <button className="secondary-button" type="submit" disabled={busyId === 'create-invite'}>
                            Create invite link
                        </button>
                        {createdInviteLink && (
                            <div className="owner-invite-box">
                                <code>{createdInviteLink}</code>
                                <button
                                    type="button"
                                    className="secondary-button"
                                    onClick={() => navigator.clipboard?.writeText(createdInviteLink)}
                                >
                                    Copy
                                </button>
                            </div>
                        )}
                    </form>
                </section>
            </div>

            <section className="panel owner-panel">
                <div className="panel-heading">
                    <div>
                        <h2>User accounts & active sessions</h2>
                        <p>Owner accounts are protected from suspension. Client accounts can be suspended, unblocked, or have sessions revoked here.</p>
                    </div>
                </div>
                <div className="table-wrap">
                    <table>
                        <thead>
                            <tr>
                                <th scope="col">User</th>
                                <th scope="col">Company</th>
                                <th scope="col">Role</th>
                                <th scope="col">Active sessions</th>
                                <th scope="col">Status</th>
                                <th scope="col">Owner control</th>
                            </tr>
                        </thead>
                        <tbody>
                            {users.map((u) => (
                                <tr key={u.id}>
                                    <td>
                                        <strong>{u.username}</strong>
                                        <div className="owner-sub">{u.full_name || u.email}</div>
                                    </td>
                                    <td>{u.company_name || 'Platform'}</td>
                                    <td>{u.role}</td>
                                    <td>{u.active_session_count}</td>
                                    <td>
                                        <span className={`status-pill ${u.is_suspended ? 'danger' : 'green'}`}>
                                            {u.is_suspended ? 'Suspended' : 'Active'}
                                        </span>
                                    </td>
                                    <td>
                                        {u.is_platform_owner ? (
                                            u.active_session_count > 1 ? (
                                                <button
                                                    type="button"
                                                    className="secondary-button"
                                                    disabled={busyId === `user-${u.id}`}
                                                    onClick={() => handleUserAction(u, 'revoke-sessions')}
                                                >
                                                    Log out other devices
                                                </button>
                                            ) : (
                                                <span className="owner-sub">Protected owner account</span>
                                            )
                                        ) : (
                                            <div className="owner-inline-action">
                                                <input
                                                    placeholder="Reason…"
                                                    aria-label={`Reason for ${u.username}`}
                                                    value={reasonMap[`user-${u.id}`] || ''}
                                                    onChange={(e) => setReasonMap({ ...reasonMap, [`user-${u.id}`]: e.target.value })}
                                                />
                                                <button
                                                    type="button"
                                                    className="secondary-button"
                                                    disabled={busyId === `user-${u.id}`}
                                                    onClick={() => handleUserAction(u, u.is_suspended ? 'unblock' : 'suspend')}
                                                >
                                                    {u.is_suspended ? 'Unblock' : 'Suspend'}
                                                </button>
                                                <button
                                                    type="button"
                                                    className="secondary-button"
                                                    disabled={busyId === `user-${u.id}`}
                                                    onClick={() => handleUserAction(u, 'revoke-sessions')}
                                                >
                                                    Force logout
                                                </button>
                                            </div>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </section>

            <section className="panel owner-panel">
                <div className="panel-heading">
                    <div>
                        <h2>Security audit log</h2>
                        <p>Immutable record of logins, session warnings, suspensions, unblocks, and owner recovery actions.</p>
                    </div>
                </div>
                <div className="table-wrap">
                    <table>
                        <thead>
                            <tr>
                                <th scope="col">Time</th>
                                <th scope="col">Event</th>
                                <th scope="col">Actor</th>
                                <th scope="col">Target / Company</th>
                                <th scope="col">Reason</th>
                                <th scope="col">IP</th>
                            </tr>
                        </thead>
                        <tbody>
                            {auditLogs.map((log) => (
                                <tr key={log.id}>
                                    <td>{formatDateTime(log.created_at)}</td>
                                    <td><code>{log.event_type}</code></td>
                                    <td>{log.actor_label || 'system'}</td>
                                    <td>{[log.target_username, log.target_company_name].filter(Boolean).join(' · ') || '—'}</td>
                                    <td className="owner-reason-cell">{log.reason}</td>
                                    <td>{log.ip_address || '—'}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </section>
        </div>
    )
}
