import { useEffect, useRef, useState } from 'react'
import './LandingPage.css'

const PRODUCT_ITEMS = [
    {
        label: 'Proposal builder',
        description: 'Six guided steps, from the customer and site to a final preview.',
        href: '#how-it-works',
    },
    {
        label: 'Roof and layout',
        description: 'Satellite roof preview for planning panel placement.',
        href: '#features',
    },
    {
        label: 'Savings estimates',
        description: 'Production and savings shown next to the system price.',
        href: '#features',
    },
    {
        label: 'Customer links',
        description: 'Private proposal pages for review, signature and deposit.',
        href: '#features',
    },
]

const SOLUTION_ITEMS = [
    {
        label: 'Solar installers',
        description: 'Quote faster from the first site visit.',
        href: '#features',
    },
    {
        label: 'Sales teams',
        description: 'Keep every proposal status in one overview.',
        href: '#how-it-works',
    },
    {
        label: 'Multi-company operators',
        description: 'Run separate, isolated workspaces for each company.',
        href: '#workspaces',
    },
]

const FEATURES = [
    {
        id: 'roof',
        title: 'Roof and layout',
        body: 'Plan panel placement on a satellite roof preview before you price anything. Automated roof measurement is still in testing.',
    },
    {
        id: 'pricing-build',
        title: 'Equipment and pricing',
        body: 'Add panels, inverters, batteries and optional extras. Rebate and STC estimates are entered by hand and shown apart from the system price.',
    },
    {
        id: 'savings',
        title: 'Savings at a glance',
        body: 'Monthly production and savings estimates sit beside the price, so your customer sees the value in the same place.',
    },
    {
        id: 'sign-off',
        title: 'Sign-off and deposit',
        body: 'Customers review the proposal on a private link, sign on screen and can pay a deposit online once the proposal is signed.',
    },
]

const STEPS = [
    {
        title: 'Enter the customer and site',
        body: 'Add the customer details and the property they want to fit a system to.',
    },
    {
        title: 'Design the system and price it',
        body: 'Build the array, choose equipment, and review the pricing and estimates before you send anything.',
    },
    {
        title: 'Send the link and follow it through',
        body: 'Proposals move from Draft to Awaiting customer, then to Accepted or Signed, so you always know where each one stands.',
    },
]

const PREVIEW_MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']
const PREVIEW_BARS = [42, 50, 62, 74, 86, 92, 96, 90, 76, 60, 46, 38]

function NavDropdown({ label, items }) {
    const [open, setOpen] = useState(false)
    const wrapRef = useRef(null)

    useEffect(() => {
        if (!open) return undefined
        function handlePointerDown(event) {
            if (!wrapRef.current?.contains(event.target)) setOpen(false)
        }
        function handleKeyDown(event) {
            if (event.key === 'Escape') setOpen(false)
        }
        document.addEventListener('mousedown', handlePointerDown)
        document.addEventListener('keydown', handleKeyDown)
        return () => {
            document.removeEventListener('mousedown', handlePointerDown)
            document.removeEventListener('keydown', handleKeyDown)
        }
    }, [open])

    return (
        <div className="lp-dropdown" ref={wrapRef}>
            <button
                type="button"
                className="lp-nav-link"
                aria-expanded={open}
                onClick={() => setOpen((current) => !current)}
            >
                {label}
                <span className="lp-caret" aria-hidden="true">▾</span>
            </button>
            {open && (
                <div className="lp-dropdown-menu">
                    {items.map((item) => (
                        <a key={item.label} className="lp-dropdown-item" href={item.href} onClick={() => setOpen(false)}>
                            <strong>{item.label}</strong>
                            <span>{item.description}</span>
                        </a>
                    ))}
                </div>
            )}
        </div>
    )
}

export default function LandingPage({ onSignIn, onStartTrial }) {
    const [menuOpen, setMenuOpen] = useState(false)

    function closeMenu() {
        setMenuOpen(false)
    }

    return (
        <div className="lp-shell" id="top">
            <header className="lp-header">
                <div className="lp-container lp-header-inner">
                    <a className="lp-brand" href="#top" aria-label="AlignSolar home" onClick={closeMenu}>
                        <span className="lp-brand-mark">A</span>
                        <span className="lp-brand-name">AlignSolar</span>
                    </a>

                    <nav className={`lp-nav ${menuOpen ? 'is-open' : ''}`} aria-label="Site">
                        <NavDropdown label="Product" items={PRODUCT_ITEMS} />
                        <NavDropdown label="Solutions" items={SOLUTION_ITEMS} />
                        <a className="lp-nav-link" href="#pricing" onClick={closeMenu}>Pricing</a>
                        <div className="lp-nav-mobile-actions">
                            <button type="button" className="lp-text-button" onClick={() => { closeMenu(); onSignIn() }}>
                                Log in
                            </button>
                            <button type="button" className="lp-cta" onClick={() => { closeMenu(); onStartTrial() }}>
                                Start free trial
                            </button>
                        </div>
                    </nav>

                    <div className="lp-header-actions">
                        <button type="button" className="lp-text-button" onClick={onSignIn}>Log in</button>
                        <button type="button" className="lp-cta" onClick={onStartTrial}>
                            Start free trial <span aria-hidden="true">→</span>
                        </button>
                        <button
                            type="button"
                            className="lp-menu-toggle"
                            aria-expanded={menuOpen}
                            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
                            onClick={() => setMenuOpen((current) => !current)}
                        >
                            <span aria-hidden="true">{menuOpen ? '✕' : '☰'}</span>
                        </button>
                    </div>
                </div>
            </header>

            <main>
                <section className="lp-hero">
                    <div className="lp-container lp-hero-inner">
                        <a className="lp-announce" href="#features">
                            <span className="lp-announce-tag">New</span>
                            Satellite roof preview is now in testing
                            <span aria-hidden="true">→</span>
                        </a>

                        <h1>
                            Solar proposals your customers can review and sign <span>online.</span>
                        </h1>
                        <p className="lp-hero-sub">
                            Design the system, price it with rebates shown separately, and send a private link.
                            Your customer reviews the proposal, signs it and can pay a deposit.
                        </p>

                        <div className="lp-hero-actions">
                            <button type="button" className="lp-cta lp-cta-large" onClick={onStartTrial}>
                                Start free trial <span aria-hidden="true">→</span>
                            </button>
                            <a className="lp-ghost-button" href="#features">See how it works</a>
                        </div>

                        <p className="lp-trust">
                            <span className="lp-trust-check" aria-hidden="true">✓</span>
                            Invitation-based accounts · One private workspace per company · Prices in AUD
                        </p>

                        <div className="lp-preview" aria-hidden="true">
                            <div className="lp-preview-bar">
                                <span /><span /><span />
                                <strong>Overview</strong>
                            </div>
                            <div className="lp-preview-body">
                                <div className="lp-preview-stats">
                                    <div><small>Saved proposals</small><strong>24</strong></div>
                                    <div><small>Awaiting customer</small><strong>6</strong></div>
                                    <div><small>Accepted</small><strong>9</strong></div>
                                    <div><small>Estimated value</small><strong>A$1.2M</strong></div>
                                </div>
                                <div className="lp-preview-chart">
                                    <div className="lp-preview-chart-head">
                                        <span>Monthly production</span>
                                        <em>Example figures</em>
                                    </div>
                                    <div className="lp-preview-bars">
                                        {PREVIEW_BARS.map((height, index) => (
                                            <div key={index} className="lp-preview-bar-col">
                                                <div className="lp-preview-bar-fill" style={{ height: `${height}%` }} />
                                                <span>{PREVIEW_MONTHS[index]}</span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </section>

                <section className="lp-section" id="features">
                    <div className="lp-container">
                        <div className="lp-section-head">
                            <p className="lp-eyebrow">Everything in one proposal</p>
                            <h2>From the roof to the signature, without switching tools.</h2>
                        </div>
                        <div className="lp-feature-grid">
                            {FEATURES.map((feature, index) => (
                                <article key={feature.id} id={feature.id} className="lp-feature-card">
                                    <span className="lp-feature-index">0{index + 1}</span>
                                    <h3>{feature.title}</h3>
                                    <p>{feature.body}</p>
                                </article>
                            ))}
                        </div>
                    </div>
                </section>

                <section className="lp-section lp-section-muted" id="how-it-works">
                    <div className="lp-container">
                        <div className="lp-section-head">
                            <p className="lp-eyebrow">How it works</p>
                            <h2>Three steps from first call to a signed proposal.</h2>
                        </div>
                        <ol className="lp-steps">
                            {STEPS.map((step, index) => (
                                <li key={step.title} className="lp-step">
                                    <span className="lp-step-number">{index + 1}</span>
                                    <h3>{step.title}</h3>
                                    <p>{step.body}</p>
                                </li>
                            ))}
                        </ol>
                    </div>
                </section>

                <section className="lp-workspaces" id="workspaces">
                    <div className="lp-container lp-workspaces-inner">
                        <div>
                            <p className="lp-eyebrow lp-eyebrow-light">Built for teams</p>
                            <h2>Each company gets its own workspace.</h2>
                            <p>
                                Proposals, customer details and staff accounts stay separate between companies.
                                People join by invitation, so only the staff you add can see your work.
                            </p>
                        </div>
                        <ul className="lp-workspace-points">
                            <li><strong>Isolated data</strong><span>Each company sees only its own proposals.</span></li>
                            <li><strong>Invitation-only access</strong><span>Accounts are created from an invite token.</span></li>
                            <li><strong>Bin and recovery</strong><span>Deleted proposals can be restored before they are removed for good.</span></li>
                        </ul>
                    </div>
                </section>

                <section className="lp-section" id="pricing">
                    <div className="lp-container">
                        <div className="lp-section-head">
                            <p className="lp-eyebrow">Pricing</p>
                            <h2>Start with a trial, then set up your company plan.</h2>
                            <p className="lp-section-sub">
                                Plans are confirmed when your workspace is set up. Pricing is not shown here until it is final.
                            </p>
                        </div>
                        <div className="lp-plan-grid">
                            <article className="lp-plan">
                                <p className="lp-plan-name">Free trial</p>
                                <p className="lp-plan-copy">Explore the workspace and build a proposal for a real customer before you commit.</p>
                                <button type="button" className="lp-cta" onClick={onStartTrial}>Start free trial</button>
                            </article>
                            <article className="lp-plan is-featured">
                                <p className="lp-plan-name">Company plan</p>
                                <p className="lp-plan-copy">A private workspace for your team, with staff accounts added by invitation.</p>
                                <button type="button" className="lp-ghost-button" onClick={onStartTrial}>Get started</button>
                            </article>
                        </div>
                    </div>
                </section>

                <section className="lp-final">
                    <div className="lp-container lp-final-inner">
                        <h2>Ready to send your next proposal?</h2>
                        <p>Start a free trial, or sign in if your company has already set up a workspace.</p>
                        <div className="lp-hero-actions">
                            <button type="button" className="lp-cta lp-cta-large" onClick={onStartTrial}>
                                Start free trial <span aria-hidden="true">→</span>
                            </button>
                            <button type="button" className="lp-ghost-button" onClick={onSignIn}>Log in</button>
                        </div>
                    </div>
                </section>
            </main>

            <footer className="lp-footer">
                <div className="lp-container lp-footer-inner">
                    <div className="lp-footer-brand">
                        <span className="lp-brand-mark">A</span>
                        <div>
                            <strong>AlignSolar</strong>
                            <span>Proposal Studio</span>
                        </div>
                    </div>
                    <nav className="lp-footer-links" aria-label="Footer">
                        <a href="#features">Product</a>
                        <a href="#workspaces">Solutions</a>
                        <a href="#pricing">Pricing</a>
                        <button type="button" onClick={onSignIn}>Log in</button>
                    </nav>
                    <p className="lp-footer-note">© 2026 AlignSolar · Private multi-company workspace · AUD</p>
                </div>
            </footer>
        </div>
    )
}
