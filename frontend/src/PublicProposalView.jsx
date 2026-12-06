import { useEffect, useState } from 'react'
import AgreementReviewModal, { AgreementDocIcon } from './AgreementReviewModal.jsx'
import PricingTable from './PricingTable.jsx'
import ProposalCover from './ProposalCover.jsx'
import ProposalSystemSummary from './ProposalSystemSummary.jsx'
import QuoteSummaryCard from './QuoteSummaryCard.jsx'
import RoofImageryPanel from './RoofImageryPanel.jsx'
import SavingsPanel from './SavingsPanel.jsx'
import SignaturePad, { SignatureImage } from './SignaturePad.jsx'
import { apiFetch, downloadPdf } from './lib/api.js'
import {
    CONTRACTUAL_WARRANTY_TEXT,
    CONTRACT_DOCUMENTS_TEXT,
    coolingOffDescription,
    gridApplicationContractText,
    specialConditionsText,
} from './lib/agreementTerms.js'
import {
    INVERTER_TYPES,
    SERVICE_OPTIONS,
    SHADING_LEVELS,
    SOLAR_BRANDS,
    STATES,
    STRATA_OPTIONS,
    formatBatteryCapacity,
    formatDate,
    formatDateTime,
    inferServicesFromSystem,
    labelFor,
    buildPaymentSchedule,
    money,
    normalizeSavedPricing,
    performanceFromSaved,
    roofTypeLabel,
    toNumber,
} from './lib/proposal.js'

const TABS = [
    ['progress', 'Progress'],
    ['system', 'Your system'],
    ['savings', 'Your savings'],
    ['payments', 'Payments'],
    ['documents', 'Documents'],
]

function validUntilDate(createdAt) {
    if (!createdAt) return null
    const date = new Date(createdAt)
    if (Number.isNaN(date.getTime())) return null
    date.setDate(date.getDate() + 14)
    return formatDate(date.toISOString())
}

// Stock delivery and balance come from the installer's saved schedule when set; otherwise the default split applies.
function buildPaymentMilestones(total, depositAmount, overrides) {
    const amount = Math.max(0, toNumber(total))
    if (amount <= 0) return []
    const schedule = buildPaymentSchedule({
        total: amount,
        deposit: depositAmount === null ? null : Math.min(toNumber(depositAmount), amount),
        stockDelivery: overrides?.stock_delivery,
        balance: overrides?.balance,
    })
    return [
        { step: 1, title: 'Deposit', note: 'On acceptance', amount: schedule.deposit },
        { step: 2, title: 'Stock delivery', note: 'When your equipment is delivered', amount: schedule.stockDelivery },
        { step: 3, title: 'Balance', note: 'When the installation is complete', amount: schedule.balance },
    ]
}

function SystemFlowDiagram({ mode, hasBattery, hasSolar }) {
    const isDay = mode === 'day'
    // In the day, solar powers the home and charges the battery. A battery-only proposal is
    // treated the same way because the battery is only usable alongside solar.
    const solarLit = isDay && (hasSolar || hasBattery)
    return (
        <div className={`system-diagram ${isDay ? 'is-day' : 'is-night'}`}>
            <svg viewBox="0 0 420 190" role="img" aria-label={`Solar and battery flow in ${mode} mode`}>
                <rect x="8" y="8" width="404" height="174" rx="14" className="diagram-bg" />

                {/* Connection lines */}
                <path
                    d="M 110 62 L 210 62 L 210 112"
                    className={`diagram-flow ${solarLit ? 'is-active' : ''}`}
                />
                <path
                    d="M 210 112 L 310 112"
                    className={`diagram-flow ${hasBattery ? 'is-active' : ''}`}
                />
                <path
                    d="M 210 112 L 210 154"
                    className={`diagram-flow ${!isDay || !hasBattery ? 'is-active' : ''}`}
                />

                {/* Solar Node */}
                <g transform="translate(26, 30)">
                    <rect width="88" height="60" rx="10" className={`diagram-node ${solarLit ? 'is-lit' : ''}`} />
                    <text x="44" y="27" textAnchor="middle" className="diagram-icon">{isDay ? '☀' : '☾'}</text>
                    <text x="44" y="45" textAnchor="middle" className="diagram-label">
                        {hasSolar ? 'Solar panels' : 'Solar'}
                    </text>
                </g>

                {/* Home / Inverter Hub */}
                <g transform="translate(166, 82)">
                    <rect width="88" height="58" rx="10" className="diagram-node is-lit" />
                    <text x="44" y="25" textAnchor="middle" className="diagram-icon">⌂</text>
                    <text x="44" y="43" textAnchor="middle" className="diagram-label">Your home</text>
                </g>

                {/* Battery Node */}
                <g transform="translate(306, 82)">
                    <rect width="88" height="58" rx="10" className={`diagram-node ${hasBattery ? 'is-battery' : 'is-muted'}`} />
                    <text x="44" y="25" textAnchor="middle" className="diagram-icon">⚡</text>
                    <text x="44" y="43" textAnchor="middle" className="diagram-label">
                        {hasBattery ? 'Battery' : 'Battery (opt.)'}
                    </text>
                </g>

                {/* Grid Connection */}
                <g transform="translate(150, 144)">
                    <rect width="120" height="28" rx="8" className="diagram-pill" />
                    <text x="60" y="18" textAnchor="middle" className="diagram-sub">Grid connection</text>
                </g>
            </svg>
        </div>
    )
}

function initialDepositRedirect() {
    const result = new URLSearchParams(window.location.search).get('deposit')
    if (result === 'cancelled') {
        return {
            tab: 'payments',
            notice: 'Payment was cancelled. You can try again whenever you are ready.',
            shouldRefresh: false,
            hasQuery: true,
        }
    }
    if (result === 'success') {
        return {
            tab: 'payments',
            notice: 'Confirming your payment…',
            shouldRefresh: true,
            hasQuery: true,
        }
    }
    return {
        tab: 'progress',
        notice: null,
        shouldRefresh: false,
        hasQuery: Boolean(result),
    }
}

export default function PublicProposalView({ token }) {
    const [initialDeposit] = useState(() => initialDepositRedirect())
    const [proposal, setProposal] = useState(null)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState(null)
    const [activeTab, setActiveTab] = useState(initialDeposit.tab)
    const [diagramMode, setDiagramMode] = useState('day')
    const [reviewingAgreement, setReviewingAgreement] = useState(false)
    const [signing, setSigning] = useState(false)
    const [signerName, setSignerName] = useState('')
    const [strokes, setStrokes] = useState(null)
    const [agreed, setAgreed] = useState(false)
    const [accepting, setAccepting] = useState(false)
    const [acceptError, setAcceptError] = useState(null)
    const [payingDeposit, setPayingDeposit] = useState(false)
    const [depositError, setDepositError] = useState(null)
    const [depositNotice, setDepositNotice] = useState(initialDeposit.notice)
    // The cover opens first for normal links. Payment return links skip it.
    const [coverOpen, setCoverOpen] = useState(!initialDeposit.hasQuery)

    useEffect(() => {
        let ignore = false
        fetch(`/api/public/proposals/${encodeURIComponent(token)}/`)
            .then(async (res) => {
                const data = await res.json().catch(() => null)
                if (!res.ok) throw new Error(data?.detail || 'Proposal link could not be loaded.')
                return data
            })
            .then((data) => {
                if (!ignore) {
                    setProposal(data)
                    setError(null)
                }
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
    }, [token])

    useEffect(() => {
        if (!initialDeposit.hasQuery) return
        window.history.replaceState(null, '', window.location.pathname)
        if (!initialDeposit.shouldRefresh) return
        let ignore = false
        apiFetch(`/api/public/proposals/${encodeURIComponent(token)}/deposit/refresh/`, { method: 'POST' })
            .then((updated) => {
                if (ignore) return
                setProposal(updated)
                setDepositNotice(
                    updated?.deposit?.status === 'paid'
                        ? 'Thank you, your deposit has been received.'
                        : 'Your payment is being processed. This page will show it once Stripe confirms it.',
                )
            })
            .catch(() => {
                if (!ignore) {
                    setDepositNotice('Your payment is being processed. Refresh this page in a minute to see it.')
                }
            })
        return () => {
            ignore = true
        }
    }, [token, initialDeposit])

    function openSigning() {
        setReviewingAgreement(false)
        setSignerName((current) => current || proposal?.customer_name || '')
        setStrokes(null)
        setAgreed(false)
        setAcceptError(null)
        setSigning(true)
    }

    function handleDownloadPdf() {
        if (!proposal) return
        downloadPdf(
            `/api/public/proposals/${encodeURIComponent(token)}/pdf/`,
            { filename: `AlignSolar-Proposal-${proposal.id}.pdf` },
        )
    }

    async function handleSignAgreement(event) {
        event.preventDefault()
        if (!strokes) {
            setAcceptError('Please draw your signature in the box.')
            return
        }
        setAccepting(true)
        setAcceptError(null)
        try {
            const updated = await apiFetch(`/api/public/proposals/${encodeURIComponent(token)}/accept/`, {
                method: 'POST',
                body: JSON.stringify({ signer_name: signerName.trim(), accepted_terms: agreed, strokes }),
            })
            setProposal(updated)
            setSigning(false)
            setActiveTab('progress')
        } catch (err) {
            setAcceptError(err.message || 'Could not sign the agreement right now.')
        } finally {
            setAccepting(false)
        }
    }

    async function handlePayDeposit() {
        setPayingDeposit(true)
        setDepositError(null)
        try {
            const res = await apiFetch(`/api/public/proposals/${encodeURIComponent(token)}/deposit/checkout/`, {
                method: 'POST',
            })
            if (!res?.checkout_url) throw new Error('Payment page could not be opened.')
            window.location.assign(res.checkout_url)
        } catch (err) {
            setDepositError(err.message || 'Payment could not be started right now.')
            setPayingDeposit(false)
        }
    }

    const company = proposal?.company_profile
    const system = proposal?.system_details || {}
    const roof = system.roof || {}
    const pricing = proposal?.pricing || {}
    const normalizedPricing = normalizeSavedPricing(pricing)
    const estimatedTotal = normalizedPricing.estimatedTotal
    const isAccepted = proposal?.status === 'accepted'
    const isSimpleEstimate = system.delivery_mode === 'estimate'
    const firstName = (proposal?.customer_name || 'Customer').split(/\s+/)[0]
    const referenceCode = proposal ? `AS-${String(proposal.id).padStart(4, '0')}` : ''
    const signature = proposal?.signature || null
    const deposit = proposal?.deposit || null
    const depositAmount = deposit ? toNumber(deposit.amount) : null
    const depositPaid = deposit?.status === 'paid'
    const canPayOnline = Boolean(
        isAccepted && signature && deposit && !depositPaid
        && deposit.online_payment_available && depositAmount >= 1,
    )
    const milestones = buildPaymentMilestones(
        estimatedTotal,
        depositAmount,
        normalizedPricing.paymentType === 'finance' ? null : pricing.payment_schedule,
    )
    const services = inferServicesFromSystem(system)
    const hasSolar = services.includes('solar_pv')
    const hasBattery = services.includes('battery') || toNumber(system.battery_capacity_kwh) > 0 || Boolean(system.battery_model)
    const performance = performanceFromSaved(system.performance)
    const savings = performance?.savings
    const issuedLabel = formatDate(system.valid_from) ?? formatDate(proposal?.created_at) ?? 'Not provided'
    const validUntilLabel = formatDate(system.valid_until) ?? validUntilDate(system.valid_from || proposal?.created_at) ?? '14 days'
    const coverActive = Boolean(proposal) && coverOpen
    const siteAddress = proposal
        ? `${proposal.installation_address}, ${proposal.suburb} ${labelFor(STATES, proposal.state) || proposal.state} ${proposal.postcode}`
        : ''

    return (
        <div className="public-shell">
            <main className="public-card public-studio-card">
                {!coverActive && (
                <header className="public-head">
                    <div>
                        <div className="eyebrow">Solar Proposal</div>
                        <h1>{company?.name || 'AlignSolar Proposal'}</h1>
                        {company && (
                            <p className="public-company-meta">
                                {[
                                    company.abn && `ABN ${company.abn}`,
                                    company.contact_name,
                                    company.contact_email,
                                    company.contact_phone,
                                ]
                                    .filter(Boolean)
                                    .join(' · ') || 'Solar installation proposal'}
                            </p>
                        )}
                    </div>
                    {proposal && (
                        <div className="public-head-badges">
                            <span className="company-pill">{referenceCode}</span>
                            <span className={`status-pill ${isAccepted ? 'green' : isSimpleEstimate ? 'grey' : 'amber'}`}>
                                {isAccepted ? 'Agreement accepted' : isSimpleEstimate ? 'Estimate' : 'Agreement ready to sign'}
                            </span>
                        </div>
                    )}
                </header>
                )}

                {loading && <p className="proposal-state" role="status">Loading your proposal…</p>}
                {error && <div className="quote-error" role="alert">{error}</div>}

                {coverActive && (
                    <ProposalCover
                        company={company}
                        system={system}
                        customerName={proposal.customer_name}
                        address={siteAddress}
                        referenceCode={referenceCode}
                        issuedLabel={issuedLabel}
                        validUntilLabel={validUntilLabel}
                        total={estimatedTotal}
                        depositAmount={depositAmount}
                        depositRequired={Boolean(deposit && deposit.status !== 'not_required')}
                        signed={isAccepted}
                        depositPaid={depositPaid}
                        showPath={!isSimpleEstimate}
                        onOpen={() => {
                            // Signed proposals open on progress; open ones start with the system details.
                            setActiveTab(isAccepted ? 'progress' : 'system')
                            setCoverOpen(false)
                        }}
                    />
                )}

                {proposal && !coverActive && (
                    <>
                        <div className="public-tabs" role="tablist" aria-label="Proposal sections">
                            {TABS.filter(([id]) => id !== 'savings' || hasSolar).map(([id, label]) => (
                                <button
                                    key={id}
                                    type="button"
                                    role="tab"
                                    aria-selected={activeTab === id}
                                    className={`public-tab ${activeTab === id ? 'is-active' : ''}`}
                                    onClick={() => setActiveTab(id)}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>

                        {acceptError && !signing && <div className="quote-error" role="alert">{acceptError}</div>}
                        {depositError && <div className="quote-error" role="alert">{depositError}</div>}
                        {depositNotice && <div className="auth-notice" role="status">{depositNotice}</div>}

                        {activeTab === 'progress' && (
                            <div className="public-tab-panel" role="tabpanel">
                                <div className="public-hero">
                                    <h2>
                                        Hi {firstName},{' '}
                                        {isAccepted
                                            ? 'your agreement is accepted.'
                                            : isSimpleEstimate
                                                ? 'here is your solar estimate.'
                                                : 'your agreement is ready to sign.'}
                                    </h2>
                                    <p className="public-address">
                                        {proposal.installation_address}, {proposal.suburb}{' '}
                                        {labelFor(STATES, proposal.state) || proposal.state} {proposal.postcode}
                                    </p>
                                </div>

                                {savings && (
                                    <div className="public-meta-cards">
                                        <div className="public-meta-card">
                                            <span>Estimated yearly savings</span>
                                            <strong>{money(savings.year1Savings)}</strong>
                                        </div>
                                        <div className="public-meta-card">
                                            <span>Savings over 25 years</span>
                                            <strong>{money(Math.round(savings.savings25yr))}</strong>
                                        </div>
                                    </div>
                                )}

                                <div className="public-meta-cards">
                                    <div className="public-meta-card">
                                        <span>Reference</span>
                                        <strong>{referenceCode}</strong>
                                    </div>
                                    <div className="public-meta-card">
                                        <span>Valid from / Issued</span>
                                        <strong>{issuedLabel}</strong>
                                    </div>
                                    <div className="public-meta-card">
                                        <span>Valid until</span>
                                        <strong>{validUntilLabel}</strong>
                                    </div>
                                </div>

                                <div className={`public-action-banner ${isAccepted ? 'is-accepted' : ''}`}>
                                    <div>
                                        <strong>
                                            {isAccepted
                                                ? 'Project signed up'
                                                : 'Your agreement is ready to review'}
                                        </strong>
                                        <p>
                                            {isAccepted
                                                ? 'Thank you for accepting this proposal. Our team will be in touch with next steps.'
                                                : 'Review your system inclusions, final pricing, and payment schedule below.'}
                                        </p>
                                    </div>
                                    <div className="public-banner-actions">
                                        {!isSimpleEstimate && (
                                            <button
                                                type="button"
                                                className="review-agreement-btn"
                                                onClick={() => setReviewingAgreement(true)}
                                            >
                                                <AgreementDocIcon />
                                                Review agreement
                                            </button>
                                        )}
                                        {!isAccepted && (
                                            <button
                                                type="button"
                                                className="secondary-button"
                                                onClick={() => setActiveTab('payments')}
                                            >
                                                Review pricing
                                            </button>
                                        )}
                                    </div>
                                </div>

                                {signature && (
                                    <section className="proposal-section is-wide">
                                        <h3>Signed agreement</h3>
                                        <div className="signed-block">
                                            <SignatureImage strokes={signature.strokes} label={`Signature of ${signature.signer_name}`} />
                                            <strong>{signature.signer_name}</strong>
                                            <span>Signed {formatDateTime(signature.signed_at) ?? ''}</span>
                                            <small>Document fingerprint (SHA-256): {signature.document_hash}</small>
                                        </div>
                                    </section>
                                )}

                                {signature && deposit && deposit.status !== 'not_required' && (
                                    <div className={`deposit-card ${depositPaid ? 'is-paid' : ''}`}>
                                        <div>
                                            <strong>
                                                {depositPaid
                                                    ? `Deposit of ${money(depositAmount)} received`
                                                    : `Deposit due: ${money(depositAmount)}`}
                                            </strong>
                                            <span>
                                                {depositPaid
                                                    ? `Paid ${formatDateTime(deposit.paid_at) ?? ''}. Thank you!`
                                                    : canPayOnline
                                                        ? 'Pay securely by card through Stripe to lock in your installation.'
                                                        : 'Your installer will contact you about paying the deposit.'}
                                            </span>
                                        </div>
                                        {canPayOnline && (
                                            <button type="button" className="primary-button" onClick={handlePayDeposit} disabled={payingDeposit}>
                                                {payingDeposit ? 'Opening payment…' : `Pay ${money(depositAmount)} deposit →`}
                                            </button>
                                        )}
                                    </div>
                                )}

                                {system.customer_note && (
                                    <section className="proposal-section is-wide">
                                        <h3>Note from {company?.name || 'your provider'}</h3>
                                        <p className="proposal-note">{system.customer_note}</p>
                                    </section>
                                )}

                                <section className="proposal-section is-wide">
                                    <h3>Installation progress</h3>
                                    <ol className="public-timeline">
                                        <li className={isAccepted ? 'is-done' : 'is-current'}>
                                            <strong>Agreement {isAccepted ? 'accepted' : 'awaiting signature'}</strong>
                                            <span>
                                                {signature
                                                    ? `Signed online by ${signature.signer_name}`
                                                    : isAccepted ? 'Accepted' : 'Click Sign agreement below to confirm'}
                                            </span>
                                        </li>
                                        {deposit && deposit.status !== 'not_required' && (
                                            <li className={depositPaid ? 'is-done' : isAccepted ? 'is-current' : ''}>
                                                <strong>Deposit {depositPaid ? 'paid' : 'due'}</strong>
                                                <span>{money(depositAmount)}{depositPaid ? ' received' : ' to commence work'}</span>
                                            </li>
                                        )}
                                        <li className={isAccepted && (depositPaid || !deposit || deposit.status === 'not_required') ? 'is-current' : ''}>
                                            <strong>Site review &amp; grid approval</strong>
                                            <span>Scheduled after agreement acceptance</span>
                                        </li>
                                        <li>
                                            <strong>Installation &amp; handover</strong>
                                            <span>Final balance due on completion</span>
                                        </li>
                                    </ol>
                                </section>
                            </div>
                        )}

                        {activeTab === 'system' && (
                            <div className="public-tab-panel" role="tabpanel">
                                <ProposalSystemSummary
                                    system={system}
                                    performance={performance}
                                    hasSolar={hasSolar}
                                    hasBattery={hasBattery}
                                />

                                {hasSolar && roof.show_satellite !== false && (
                                    <section className="proposal-section is-wide">
                                        <h3>Site satellite view</h3>
                                        <RoofImageryPanel
                                            address={proposal.installation_address}
                                            suburb={proposal.suburb}
                                            state={proposal.state}
                                            postcode={proposal.postcode}
                                            panelWatts={system.panel_watts}
                                            designer={roof.designer}
                                            compact
                                        />
                                    </section>
                                )}

                                {(hasSolar || hasBattery) && (
                                <section className="proposal-section is-wide">
                                    <div className="public-diagram-head">
                                        <h3>How your system works</h3>
                                        <div className="public-mode-toggle" role="group" aria-label="Time of day mode">
                                            <button
                                                type="button"
                                                className={diagramMode === 'day' ? 'is-active' : ''}
                                                onClick={() => setDiagramMode('day')}
                                            >
                                                ☀ Day
                                            </button>
                                            <button
                                                type="button"
                                                className={diagramMode === 'night' ? 'is-active' : ''}
                                                onClick={() => setDiagramMode('night')}
                                            >
                                                ☾ Night
                                            </button>
                                        </div>
                                    </div>

                                    <SystemFlowDiagram
                                        mode={diagramMode}
                                        hasBattery={hasBattery}
                                        hasSolar={hasSolar && (toNumber(system.panel_count) > 0 || toNumber(system.solar_size_kw) > 0)}
                                    />
                                    <p className="proposal-note">
                                        {diagramMode === 'day'
                                            ? (hasBattery
                                                ? 'During the day, solar powers your home first and charges your battery before exporting to the grid.'
                                                : 'During the day, solar powers your home first and exports surplus power to the grid.')
                                            : (hasBattery
                                                ? 'At night, your battery powers your home and can store off-peak grid power for later.'
                                                : 'At night, your home seamlessly draws power from the grid.')}
                                    </p>
                                </section>
                                )}

                                <section className="proposal-section is-wide">
                                    <h3>Proposed system specifications</h3>
                                    <dl className="proposal-fields">
                                        <div className="proposal-field is-wide">
                                            <dt>Selected services</dt>
                                            <dd>
                                                {services
                                                    .map((id) => SERVICE_OPTIONS.find((item) => item.id === id)?.label || id)
                                                    .join(', ')}
                                            </dd>
                                        </div>
                                        {hasSolar && (
                                            <>
                                                <div className="proposal-field">
                                                    <dt>Solar size</dt>
                                                    <dd>{system.solar_size_kw ? `${system.solar_size_kw} kW` : 'Not provided'}</dd>
                                                </div>
                                                <div className="proposal-field">
                                                    <dt>Panels</dt>
                                                    <dd>
                                                        {system.panel_count
                                                            ? `${system.panel_count}${system.panel_watts ? ` × ${system.panel_watts}W` : ' panels'}`
                                                            : 'Not provided'}
                                                    </dd>
                                                </div>
                                                <div className="proposal-field">
                                                    <dt>Solar panel</dt>
                                                    <dd>
                                                        {[labelFor(SOLAR_BRANDS, system.panel_brand) || system.panel_brand, system.panel_model]
                                                            .filter(Boolean)
                                                            .join(' · ') || 'Not provided'}
                                                    </dd>
                                                </div>
                                            </>
                                        )}
                                        {(hasSolar || hasBattery) && (
                                            <div className="proposal-field">
                                                <dt>Inverter</dt>
                                                <dd>
                                                    {[labelFor(INVERTER_TYPES, system.inverter_type), system.inverter_model]
                                                        .filter(Boolean)
                                                        .join(' · ') || 'Not provided'}
                                                </dd>
                                            </div>
                                        )}
                                        {hasBattery && (
                                            <div className="proposal-field">
                                                <dt>Battery</dt>
                                                <dd>
                                                    {[
                                                        toNumber(system.battery_capacity_kwh) > 0 ? formatBatteryCapacity(system.battery_capacity_kwh) : null,
                                                        system.battery_model || null,
                                                    ].filter(Boolean).join(' · ') || 'Battery storage'}
                                                </dd>
                                            </div>
                                        )}
                                        {(services.includes('ev_charger') || system.ev_charger_model) && (
                                            <div className="proposal-field">
                                                <dt>EV charger</dt>
                                                <dd>{system.ev_charger_model || 'Included'}</dd>
                                            </div>
                                        )}
                                        {(services.includes('heat_pump') || system.heat_pump_model) && (
                                            <div className="proposal-field">
                                                <dt>Hot water heat pump</dt>
                                                <dd>{system.heat_pump_model || 'Included'}</dd>
                                            </div>
                                        )}
                                        {(services.includes('air_con') || system.air_con_model) && (
                                            <div className="proposal-field">
                                                <dt>Air conditioning</dt>
                                                <dd>{system.air_con_model || 'Included'}</dd>
                                            </div>
                                        )}
                                        {hasSolar && (
                                            <div className="proposal-field">
                                                <dt>Roof</dt>
                                                <dd>
                                                    {[
                                                        roofTypeLabel(roof.roof_type),
                                                        labelFor(SHADING_LEVELS, roof.shading),
                                                    ]
                                                        .filter(Boolean)
                                                        .join(' · ') || 'Not provided'}
                                                </dd>
                                            </div>
                                        )}
                                    </dl>
                                </section>

                                <section className="proposal-section is-wide">
                                    <h3>What&apos;s included</h3>
                                    <PricingTable lines={pricing.line_items} />
                                </section>
                            </div>
                        )}

                        {activeTab === 'savings' && (
                            <div className="public-tab-panel" role="tabpanel">
                                <section className="proposal-section is-wide">
                                    <h3>
                                        Your generation &amp; savings
                                        <span className="estimate-tag">Estimate</span>
                                    </h3>
                                    <SavingsPanel performance={performance} audience="customer" showPayback={false} />
                                </section>
                            </div>
                        )}

                        {activeTab === 'payments' && (
                            <div className="public-tab-panel" role="tabpanel">
                                <section className="offer-agreement-card">
                                    <QuoteSummaryCard pricing={normalizedPricing} />

                                    <div className="offer-milestones-block">
                                        <h3>Payment schedule</h3>
                                        {normalizedPricing.paymentType === 'finance' && normalizedPricing.finance ? (
                                            <p className="proposal-note">
                                                This system is paid through finance: {money(normalizedPricing.finance.monthlyRepayment)} a month
                                                {normalizedPricing.finance.termMonths > 0 ? ` for ${normalizedPricing.finance.termMonths} months` : ''}.
                                                See the finance details above.
                                            </p>
                                        ) : milestones.length === 0 ? (
                                            <p className="proposal-note">Payment milestones will appear once final pricing is set.</p>
                                        ) : (
                                            <div className="milestone-list">
                                                {milestones.map((item) => (
                                                    <div className="milestone-row" key={item.step}>
                                                        <span className="milestone-step">{item.step}</span>
                                                        <div className="milestone-copy">
                                                            <strong>{item.title}</strong>
                                                            <span>{item.note}</span>
                                                        </div>
                                                        <strong className="milestone-amount">{money(item.amount)}</strong>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>

                                    {!isSimpleEstimate && (
                                        <>
                                            <details className="offer-terms-details">
                                                <summary>Approved terms for this offer</summary>
                                                <dl className="offer-terms-dl">
                                                    <div>
                                                        <dt>Contract documents</dt>
                                                        <dd>{CONTRACT_DOCUMENTS_TEXT}</dd>
                                                    </div>
                                                    <div>
                                                        <dt>Cooling-off period</dt>
                                                        <dd>{coolingOffDescription(system.sale_origin)}</dd>
                                                    </div>
                                                    <div>
                                                        <dt>Contractual warranty</dt>
                                                        <dd>{CONTRACTUAL_WARRANTY_TEXT}</dd>
                                                    </div>
                                                    <div>
                                                        <dt>Grid connection approval</dt>
                                                        <dd>{gridApplicationContractText(system.grid_application, company?.name)}</dd>
                                                    </div>
                                                    <div>
                                                        <dt>Strata approval</dt>
                                                        <dd>{labelFor(STRATA_OPTIONS, system.strata_approval) || 'Not applicable'}</dd>
                                                    </div>
                                                    <div>
                                                        <dt>Schedule 1 – Special Conditions</dt>
                                                        <dd>{specialConditionsText(system)}</dd>
                                                    </div>
                                                    <div>
                                                        <dt>Schedule 2 – Schedule of Rates</dt>
                                                        <dd>As set out in the Proposal, or if not, the rack rates and prices charged by the Retailer at the applicable time.</dd>
                                                    </div>
                                                    <div>
                                                        <dt>Schedule 3 – System Specifications</dt>
                                                        <dd>As set out in the &ldquo;System Details&rdquo; of the Proposal.</dd>
                                                    </div>
                                                </dl>
                                            </details>

                                            <div className="offer-agreement-actions">
                                                <button
                                                    type="button"
                                                    className="review-agreement-btn is-block"
                                                    onClick={() => setReviewingAgreement(true)}
                                                >
                                                    <AgreementDocIcon />
                                                    Review agreement
                                                </button>
                                                {!isAccepted && (
                                                    <button
                                                        type="button"
                                                        className="accept-agreement-btn is-block"
                                                        onClick={openSigning}
                                                    >
                                                        Accept agreement
                                                    </button>
                                                )}
                                                <p className="offer-agreement-hint">
                                                    Your electronic signature is bound to the immutable agreement PDF, including the quote,
                                                    schedules, and full terms &amp; conditions.
                                                </p>
                                            </div>
                                        </>
                                    )}
                                </section>
                            </div>
                        )}

                        {activeTab === 'documents' && (
                            <div className="public-tab-panel" role="tabpanel">
                                <section className="proposal-section is-wide">
                                    <h3>Proposal documents &amp; summary</h3>
                                    <dl className="proposal-fields">
                                        <div className="proposal-field">
                                            <dt>Proposal reference</dt>
                                            <dd>{referenceCode}</dd>
                                        </div>
                                        <div className="proposal-field">
                                            <dt>Prepared for</dt>
                                            <dd>{proposal.customer_name}</dd>
                                        </div>
                                        <div className="proposal-field is-wide">
                                            <dt>Provider contact</dt>
                                            <dd>
                                                {[
                                                    company?.name,
                                                    company?.contact_name,
                                                    company?.contact_email,
                                                    company?.contact_phone,
                                                ].filter(Boolean).join(' · ') || 'AlignSolar'}
                                            </dd>
                                        </div>
                                    </dl>
                                    <div className="public-doc-actions">
                                        {!isSimpleEstimate && (
                                            <button
                                                type="button"
                                                className="review-agreement-btn"
                                                onClick={() => setReviewingAgreement(true)}
                                            >
                                                <AgreementDocIcon />
                                                Review agreement
                                            </button>
                                        )}
                                        <button type="button" className="primary-button" onClick={handleDownloadPdf}>
                                            Download PDF
                                        </button>
                                        <button type="button" className="secondary-button" onClick={() => window.print()}>
                                            Print view
                                        </button>
                                    </div>
                                    <p className="proposal-note">
                                        Rebate estimates and system outputs depend on site inspection, DNSP approval, and eligibility rules.
                                    </p>
                                </section>
                            </div>
                        )}

                        <footer className="public-sticky-footer">
                            <div className="public-footer-price">
                                <span>Total price (after rebate)</span>
                                <strong>{money(estimatedTotal)}</strong>
                            </div>
                            <div className="public-footer-cta">
                                {!isSimpleEstimate && (
                                    <button
                                        type="button"
                                        className="review-agreement-btn"
                                        onClick={() => setReviewingAgreement(true)}
                                    >
                                        <AgreementDocIcon />
                                        Review agreement
                                    </button>
                                )}
                                {canPayOnline ? (
                                    <button type="button" className="primary-button" onClick={handlePayDeposit} disabled={payingDeposit}>
                                        {payingDeposit ? 'Opening payment…' : `Pay ${money(depositAmount)} deposit →`}
                                    </button>
                                ) : depositPaid ? (
                                    <span className="status-pill green">✓ Signed &amp; deposit paid</span>
                                ) : isAccepted ? (
                                    <span className="status-pill green">✓ Agreement {signature ? 'signed' : 'accepted'}</span>
                                ) : isSimpleEstimate ? (
                                    <span className="status-pill grey">Estimate only</span>
                                ) : (
                                    <button type="button" className="accept-agreement-btn" onClick={openSigning}>
                                        Accept agreement
                                    </button>
                                )}
                            </div>
                        </footer>
                    </>
                )}

                {reviewingAgreement && proposal && (
                    <AgreementReviewModal
                        proposal={proposal}
                        company={company}
                        system={system}
                        roof={roof}
                        normalizedPricing={normalizedPricing}
                        milestones={milestones}
                        referenceCode={referenceCode}
                        issuedDate={issuedLabel}
                        validUntil={validUntilLabel}
                        isAccepted={isAccepted}
                        isSimpleEstimate={isSimpleEstimate}
                        onClose={() => setReviewingAgreement(false)}
                        onDownloadPdf={handleDownloadPdf}
                        onAccept={openSigning}
                    />
                )}

                {signing && proposal && (
                    <div className="sign-modal-backdrop" role="presentation">
                        <form
                            className="sign-modal"
                            role="dialog"
                            aria-modal="true"
                            aria-labelledby="sign-title"
                            onSubmit={handleSignAgreement}
                        >
                            <h2 id="sign-title">Sign your agreement</h2>
                            <p>
                                You are agreeing to proposal {referenceCode} from {company?.name || 'your installer'} for{' '}
                                {money(estimatedTotal)} (including GST), with a deposit of {money(depositAmount ?? 0)}.
                            </p>
                            <label>
                                <span className="field-label">Full name<span className="required-mark" aria-hidden="true">*</span></span>
                                <input
                                    type="text"
                                    value={signerName}
                                    onChange={(e) => setSignerName(e.target.value)}
                                    autoComplete="name"
                                    minLength={2}
                                    maxLength={160}
                                    required
                                />
                            </label>
                            <div>
                                <SignaturePad onChange={setStrokes} disabled={accepting} />
                            </div>
                            <label className="sign-terms">
                                <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} required />
                                <span>
                                    I have read this proposal, including the system, price and payment schedule, and I agree
                                    to sign it electronically. I understand my electronic signature is legally binding.<span className="required-mark" aria-hidden="true">*</span>
                                </span>
                            </label>
                            {acceptError && <div className="quote-error" role="alert">{acceptError}</div>}
                            <div className="sign-modal-actions">
                                <button type="button" className="secondary-button" onClick={() => setSigning(false)} disabled={accepting}>
                                    Cancel
                                </button>
                                <button type="submit" className="primary-button" disabled={accepting || !strokes || !agreed}>
                                    {accepting ? 'Signing…' : 'Sign & accept →'}
                                </button>
                            </div>
                        </form>
                    </div>
                )}
                <p className="public-powered">
                    Powered by{' '}
                    <a href="https://www.alignsolar-au.site" target="_blank" rel="noopener noreferrer">alignsolar-au.site</a>
                </p>
            </main>
        </div>
    )
}
