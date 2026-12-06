import { useState } from 'react'
import { apiFetch } from './lib/api.js'

export default function LoginScreen({ initialMode = 'login', initialInviteToken = '', onBack, onAuthenticated }) {
    const [mode, setMode] = useState(initialMode)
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

    async function handleCreateAccount(event) {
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
            setNotice(res.detail || 'Account created. Please sign in.')
            setPassword('')
            setMode('login')
        } catch (err) {
            setError(err instanceof TypeError ? 'Could not reach the API server.' : err.message)
        } finally {
            setSubmitting(false)
        }
    }

    function switchMode(nextMode) {
        setMode(nextMode)
        setError(null)
        setNotice(null)
    }

    const isLogin = mode === 'login'

    return (
        <div className="auth-shell">
            <section className="auth-card" aria-labelledby="auth-heading">
                {onBack && (
                    <button type="button" className="auth-back" onClick={onBack}>
                        <span aria-hidden="true">←</span> Back to home
                    </button>
                )}

                <div className="auth-brand">
                    <div className="brand-mark">A</div>
                    <div>
                        <div className="brand-name auth-brand-name">AlignSolar</div>
                        <div className="brand-caption">PROPOSAL STUDIO</div>
                    </div>
                </div>

                <h1 id="auth-heading">
                    {isLogin ? 'Sign in to your workspace' : 'Create your account'}
                </h1>
                <p className="auth-copy">
                    {isLogin
                        ? 'Private workspace for solar proposals. Accounts are created by invitation, so there is no public sign-up.'
                        : 'AlignSolar accounts are opened from an invitation. Paste your invite token, then choose a username and password.'}
                </p>

                <div className="auth-tabs" role="tablist">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={isLogin}
                        className={`auth-tab ${isLogin ? 'is-active' : ''}`}
                        onClick={() => switchMode('login')}
                    >
                        Sign in
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={!isLogin}
                        className={`auth-tab ${!isLogin ? 'is-active' : ''}`}
                        onClick={() => switchMode('signup')}
                    >
                        Create account
                    </button>
                </div>

                {notice && <div className="auth-notice" role="status">{notice}</div>}
                {error && <div className="quote-error" role="alert">{error}</div>}

                {isLogin ? (
                    <form className="auth-form" onSubmit={handleLogin}>
                        <label>
                            <span className="field-label">Username<span className="required-mark" aria-hidden="true">*</span></span>
                            <input
                                name="username"
                                value={username}
                                onChange={(e) => setUsername(e.target.value)}
                                autoComplete="username"
                                required
                            />
                        </label>
                        <label>
                            <span className="field-label">Password<span className="required-mark" aria-hidden="true">*</span></span>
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
                    <form className="auth-form" onSubmit={handleCreateAccount}>
                        <label>
                            <span className="field-label">Invite token<span className="required-mark" aria-hidden="true">*</span></span>
                            <input
                                name="inviteToken"
                                value={inviteToken}
                                onChange={(e) => setInviteToken(e.target.value)}
                                placeholder="Paste the token from your invitation"
                                required
                            />
                        </label>
                        <label>
                            <span className="field-label">Choose username<span className="required-mark" aria-hidden="true">*</span></span>
                            <input
                                name="username"
                                value={username}
                                onChange={(e) => setUsername(e.target.value)}
                                autoComplete="username"
                                required
                            />
                        </label>
                        <label>
                            <span className="field-label">Full name<span className="required-mark" aria-hidden="true">*</span></span>
                            <input
                                name="fullName"
                                value={fullName}
                                onChange={(e) => setFullName(e.target.value)}
                                autoComplete="name"
                                pattern=".*\S.*"
                                title="Enter your full name"
                                required
                            />
                        </label>
                        <label>
                            <span className="field-label">Password (min 8 characters)<span className="required-mark" aria-hidden="true">*</span></span>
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
                            {submitting ? 'Creating account…' : 'Create account'}
                        </button>
                        <p className="auth-hint">
                            No invite token yet? Contact AlignSolar to start your free trial.
                        </p>
                    </form>
                )}
            </section>
        </div>
    )
}
