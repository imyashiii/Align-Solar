import { useState } from 'react'
import { apiFetch } from './lib/api.js'

export default function LoginScreen({ initialInviteToken = '', onAuthenticated }) {
    const [mode, setMode] = useState(initialInviteToken ? 'invite' : 'login')
    const [username, setUsername] = useState('')
    const [password, setPassword] = useState('')
    const [inviteToken, setInviteToken] = useState(initialInviteToken)
    const [fullName, setFullName] = useState('')
    const [submitting, setSubmitting] = useState(false)
    const [error, setError] = useState(null)
    const [notice, setNotice] = useState(null)

    async function handleLogin(event) {
        event.preventDefault()
        setSubmitting(true)
        setError(null)
        setNotice(null)
        try {
            const user = await apiFetch('/api/auth/login/', {
                method: 'POST',
                body: JSON.stringify({ username, password }),
            })
            onAuthenticated(user)
        } catch (err) {
            setError(err instanceof TypeError ? 'Could not reach the API server.' : err.message)
        } finally {
            setSubmitting(false)
        }
    }

    async function handleAcceptInvite(event) {
        event.preventDefault()
        setSubmitting(true)
        setError(null)
        setNotice(null)
        try {
            const res = await apiFetch('/api/auth/accept-invite/', {
                method: 'POST',
                body: JSON.stringify({
                    token: inviteToken.trim(),
                    username: username.trim(),
                    full_name: fullName.trim(),
                    password,
                }),
            })
            setNotice(res.detail || 'Account activated. Please sign in.')
            setPassword('')
            setMode('login')
        } catch (err) {
            setError(err instanceof TypeError ? 'Could not reach the API server.' : err.message)
        } finally {
            setSubmitting(false)
        }
    }

    return (
        <div className="auth-shell">
            <section className="auth-card" aria-labelledby="auth-heading">
                <div className="auth-brand">
                    <div className="brand-mark">A</div>
                    <div>
                        <div className="brand-name auth-brand-name">AlignSolar</div>
                        <div className="brand-caption">PROPOSAL STUDIO</div>
                    </div>
                </div>

                <h1 id="auth-heading">
                    {mode === 'login' ? 'Sign in to your workspace' : 'Activate staff invitation'}
                </h1>
                <p className="auth-copy">
                    Private multi-company solar proposal platform. Accounts are provisioned exclusively by the platform owner; public registration is disabled.
                </p>

                <div className="auth-tabs" role="tablist">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={mode === 'login'}
                        className={`auth-tab ${mode === 'login' ? 'is-active' : ''}`}
                        onClick={() => {
                            setMode('login')
                            setError(null)
                        }}
                    >
                        Sign in
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={mode === 'invite'}
                        className={`auth-tab ${mode === 'invite' ? 'is-active' : ''}`}
                        onClick={() => {
                            setMode('invite')
                            setError(null)
                        }}
                    >
                        Use invite token
                    </button>
                </div>

                {notice && <div className="auth-notice" role="status">{notice}</div>}
                {error && <div className="quote-error" role="alert">{error}</div>}

                {mode === 'login' ? (
                    <form className="auth-form" onSubmit={handleLogin}>
                        <label>
                            Username
                            <input
                                name="username"
                                value={username}
                                onChange={(e) => setUsername(e.target.value)}
                                autoComplete="username"
                                required
                            />
                        </label>
                        <label>
                            Password
                            <input
                                name="password"
                                type="password"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                autoComplete="current-password"
                                required
                            />
                        </label>
                        <button className="primary-button auth-submit" type="submit" disabled={submitting}>
                            {submitting ? 'Signing in…' : 'Sign in'}
                        </button>
                    </form>
                ) : (
                    <form className="auth-form" onSubmit={handleAcceptInvite}>
                        <label>
                            Invite token
                            <input
                                name="inviteToken"
                                value={inviteToken}
                                onChange={(e) => setInviteToken(e.target.value)}
                                placeholder="Paste the token sent by the platform owner"
                                required
                            />
                        </label>
                        <label>
                            Choose username
                            <input
                                name="username"
                                value={username}
                                onChange={(e) => setUsername(e.target.value)}
                                autoComplete="username"
                                required
                            />
                        </label>
                        <label>
                            Full name <span className="quote-optional">(optional)</span>
                            <input
                                name="fullName"
                                value={fullName}
                                onChange={(e) => setFullName(e.target.value)}
                                autoComplete="name"
                            />
                        </label>
                        <label>
                            Password (min 8 characters)
                            <input
                                name="password"
                                type="password"
                                minLength={8}
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                autoComplete="new-password"
                                required
                            />
                        </label>
                        <button className="primary-button auth-submit" type="submit" disabled={submitting}>
                            {submitting ? 'Activating…' : 'Activate account'}
                        </button>
                    </form>
                )}
            </section>
        </div>
    )
}
