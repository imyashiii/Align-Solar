import { useEffect, useRef, useState } from 'react'
import PricingTable from './PricingTable.jsx'
import QuoteSummaryCard from './QuoteSummaryCard.jsx'
import RoofImageryPanel from './RoofImageryPanel.jsx'
import SavingsPanel from './SavingsPanel.jsx'
import { SignatureImage } from './SignaturePad.jsx'
import { apiFetch, downloadPdf, waitForEmailResult } from './lib/api.js'
import { specialConditionsText } from './lib/agreementTerms.js'
import {
    CER_ZONE_OPTIONS,
    DELIVERY_MODES,
    GRID_APPLICATION_OPTIONS,
    INVERTER_TYPES,
    OCCUPANCY_OPTIONS,
    PHASE_OPTIONS,
    PROPERTY_TYPES,
    REGION_OPTIONS,
    SALE_ORIGINS,
    SERVICE_OPTIONS,
    SHADING_LEVELS,
    SOLAR_BRANDS,
    STATES,
    STOREY_OPTIONS,
    STRATA_OPTIONS,
    cerZoneForPostcode,
    describeSwitchboard,
    formatAUD,
    formatBatteryCapacity,
    formatDate,
    formatDateTime,
    getStatusDisplay,
    inferServicesFromSystem,
    labelFor,
    normalizeSavedPricing,
    performanceFromSaved,
    roofTypeLabel,
} from './lib/proposal.js'

function DetailField({ label, value, wide = false, strong = false }) {
    const missing = value === null || value === undefined || String(value).trim() === ''
    const className = ['proposal-field', wide && 'is-wide', strong && 'is-strong'].filter(Boolean).join(' ')

    return (
        <div className={className}>
            <dt>{label}</dt>
            <dd className={missing ? 'is-missing' : undefined}>{missing ? 'Not provided' : value}</dd>
        </div>
    )
}

function Section({ title, tag, wide = false, children, label }) {
    return (
        <section className={`proposal-section ${wide ? 'is-wide' : ''}`} aria-label={label ?? title}>
            <h3>
                {title}
                {tag && <span className="estimate-tag">{tag}</span>}
            </h3>
            {children}
        </section>
    )
}

function withUnit(value, unit) {
    return value ? `${value} ${unit}` : null
}

function ProposalDetails({ proposal, onProposalUpdated, onEditDraft, onProposalDeleted }) {
    const [updating, setUpdating] = useState(false)
    const [confirmingDelete, setConfirmingDelete] = useState(false)
    const [editingLink, setEditingLink] = useState(false)
    const [linkSlug, setLinkSlug] = useState(proposal.share_token || '')
    const [actionError, setActionError] = useState(null)
    const [emailNotice, setEmailNotice] = useState(null)
    const [downloadingPdf, setDownloadingPdf] = useState(false)
    const [copied, setCopied] = useState(false)

    const company = proposal.company_profile || {}
    const system = proposal.system_details || {}
    const roof = system.roof || {}
    const pricing = proposal.pricing || {}
    const normalizedPricing = normalizeSavedPricing(pricing)
    const status = getStatusDisplay(proposal.status)
    const customerLink = proposal.share_token ? `${window.location.origin}/p/${proposal.share_token}` : null
    const signature = proposal.signature || null
    const deposit = proposal.deposit || null
    const isSigned = Boolean(signature)
    const depositLabel = !deposit
        ? null
        : deposit.status === 'paid'
            ? `${formatAUD(deposit.amount)} paid ${formatDateTime(deposit.paid_at) ?? ''}`.trim()
            : deposit.status === 'not_required'
                ? 'No deposit required'
                : deposit.status === 'pending'
                    ? `${formatAUD(deposit.amount)} · customer started payment, not confirmed yet`
                    : `${formatAUD(deposit.amount)} · not paid yet${deposit.online_payment_available ? '' : ' (online payment not set up)'}`

    async function updateStatus(nextStatus) {
        setUpdating(true)
        setActionError(null)
        try {
            const updated = await apiFetch(`/api/quotes/${proposal.id}/`, {
                method: 'PATCH',
                body: JSON.stringify({ status: nextStatus }),
            })
            onProposalUpdated?.(updated)
        } catch (err) {
            setActionError(err.message)
        } finally {
            setUpdating(false)
        }
    }

    async function rotateLink() {
        setUpdating(true)
        setActionError(null)
        setEmailNotice(null)
        setCopied(false)
        try {
            const updated = await apiFetch(`/api/quotes/${proposal.id}/rotate-share-token/`, {
                method: 'POST',
            })
            setLinkSlug(updated.share_token || '')
            setEditingLink(false)
            onProposalUpdated?.(updated)
        } catch (err) {
            setActionError(err.message)
        } finally {
            setUpdating(false)
        }
    }

    async function saveCustomLink(event) {
        event.preventDefault()
        setUpdating(true)
        setActionError(null)
        setEmailNotice(null)
        setCopied(false)
        try {
            const updated = await apiFetch(`/api/quotes/${proposal.id}/`, {
                method: 'PATCH',
                body: JSON.stringify({ share_token: linkSlug.trim(), share_enabled: true }),
            })
            setLinkSlug(updated.share_token || '')
            setEditingLink(false)
            setEmailNotice('Customer link updated.')
            onProposalUpdated?.(updated)
        } catch (err) {
            setActionError(err.message)
        } finally {
            setUpdating(false)
        }
    }

    function copyLink() {
        if (!customerLink) return
        navigator.clipboard?.writeText(customerLink)
        setCopied(true)
    }

    async function sendEmailToCustomer() {
        setUpdating(true)
        setActionError(null)
        setEmailNotice(null)
        try {
            const res = await apiFetch(`/api/quotes/${proposal.id}/send-email/`, {
                method: 'POST',
            })
            if (res.proposal) onProposalUpdated?.(res.proposal)
            setEmailNotice(res.detail || `Proposal emailed to ${proposal.customer_email}.`)
            setUpdating(false)
            if (res.proposal?.email_status === 'sending') {
                const result = await waitForEmailResult(proposal.id)
                if (result) onProposalUpdated?.(result)
                if (result?.email_status === 'sent') {
                    setEmailNotice(`Proposal emailed to ${result.customer_email}.`)
                } else if (result?.email_status === 'failed') {
                    setEmailNotice(null)
                    setActionError(result.email_error || 'The email could not be sent.')
                }
            }
        } catch (err) {
            setActionError(err.message)
            setUpdating(false)
        }
    }

    async function deleteProposal() {
        setUpdating(true)
        setActionError(null)
        try {
            await apiFetch(`/api/quotes/${proposal.id}/`, { method: 'DELETE' })
            onProposalDeleted?.(proposal.id)
        } catch (err) {
            setActionError(err.message)
        } finally {
            setUpdating(false)
        }
    }

    async function handleDownloadPdf() {
        setDownloadingPdf(true)
        setActionError(null)
        try {
            await downloadPdf(`/api/quotes/${proposal.id}/pdf/`, {
                filename: `AlignSolar-Proposal-${proposal.id}.pdf`,
            })
        } catch (err) {
            setActionError(err.message)
        } finally {
            setDownloadingPdf(false)
        }
    }

    return (
        <>
            <div className="proposal-meta">
                <span className={`status-pill ${status.tone}`}>{status.label}</span>
                <span>Created {formatDateTime(proposal.created_at) ?? 'Not provided'}</span>
                {company.name && <span>Company: {company.name}</span>}
            </div>

            {emailNotice && <div className="auth-notice" role="status">{emailNotice}</div>}
            {actionError && <div className="quote-error" role="alert">{actionError}</div>}

            <div className="proposal-sections">
                <Section title="Company profile" wide>
                    <dl className="proposal-fields">
                        <DetailField label="Company name" value={company.name} />
                        <DetailField label="ABN" value={company.abn} />
                        <DetailField label="Contact name" value={company.contact_name} />
                        <DetailField label="Contact email" value={company.contact_email} />
                        <DetailField label="Contact phone" value={company.contact_phone} />
                        <DetailField
                            label="Office location"
                            value={[company.address, company.suburb, company.state, company.postcode].filter(Boolean).join(', ') || null}
                        />
                    </dl>
                </Section>

                <Section title="Customer">
                    <dl className="proposal-fields">
                        <DetailField label="Name" value={proposal.customer_name} />
                        <DetailField label="Email" value={proposal.customer_email} />
                        <DetailField label="Phone" value={proposal.customer_phone} />
                        <DetailField label="Average monthly bill" value={formatAUD(proposal.monthly_bill)} />
                    </dl>
                </Section>

                <Section title="Installation site">
                    <dl className="proposal-fields">
                        <DetailField label="Address" value={proposal.installation_address} wide />
                        <DetailField label="Suburb" value={proposal.suburb} />
                        <DetailField label="State" value={labelFor(STATES, proposal.state) ? `${proposal.state}, ${labelFor(STATES, proposal.state)}` : proposal.state} />
                        <DetailField label="Postcode" value={proposal.postcode} />
                        <DetailField label="Electrical phase" value={labelFor(PHASE_OPTIONS, system.electrical_phase)} />
                        <DetailField label="Storey" value={labelFor(STOREY_OPTIONS, system.storeys)} />
                        <DetailField label="Property type" value={labelFor(PROPERTY_TYPES, system.property_type)} />
                        <DetailField label="Region" value={labelFor(REGION_OPTIONS, system.region)} />
                        <DetailField label="Occupancy" value={labelFor(OCCUPANCY_OPTIONS, system.occupancy)} />
                    </dl>
                </Section>

                {inferServicesFromSystem(system).includes('solar_pv') && (
                    <Section title="Roof and layout">
                        <dl className="proposal-fields">
                            <DetailField label="Roof type" value={roofTypeLabel(roof.roof_type)} />
                            <DetailField label="Shading" value={labelFor(SHADING_LEVELS, roof.shading)} />
                            <DetailField label="Usable roof area" value={withUnit(roof.usable_area_m2, 'm²')} />
                            <DetailField label="Panels fitted" value={system.panel_count || null} />
                            <DetailField
                                label="CER rebate zone"
                                value={
                                    !roof.cer_zone || roof.cer_zone === 'auto'
                                        ? `Automatic · Zone ${cerZoneForPostcode(proposal.postcode, proposal.state)}`
                                        : labelFor(CER_ZONE_OPTIONS, roof.cer_zone)
                                }
                            />
                            <DetailField label="Layout notes" value={roof.layout_notes} wide />
                        </dl>
                        {roof.show_satellite !== false && (
                            <RoofImageryPanel
                                address={proposal.installation_address}
                                suburb={proposal.suburb}
                                state={proposal.state}
                                postcode={proposal.postcode}
                                panelWatts={system.panel_watts}
                                designer={roof.designer}
                                compact
                            />
                        )}
                    </Section>
                )}

                {/* Without solar there is no Roof and layout card beside System, so System spans the row. */}
                <Section title="System" wide={!inferServicesFromSystem(system).includes('solar_pv')}>
                    <dl className="proposal-fields">
                        <DetailField
                            label="Services"
                            value={inferServicesFromSystem(system)
                                .map((id) => SERVICE_OPTIONS.find((s) => s.id === id)?.label || id)
                                .join(', ')}
                            wide
                        />
                        {inferServicesFromSystem(system).includes('solar_pv') && (
                            <>
                                <DetailField label="Solar size" value={withUnit(system.solar_size_kw, 'kW')} />
                                <DetailField label="Panel wattage" value={system.panel_watts ? withUnit(system.panel_watts, 'W each') : null} />
                                <DetailField label="Solar brand" value={labelFor(SOLAR_BRANDS, system.panel_brand) || system.panel_brand} />
                                <DetailField label="Panel model" value={system.panel_model} />
                            </>
                        )}
                        {['solar_pv', 'battery'].some((id) => inferServicesFromSystem(system).includes(id)) && (
                            <>
                                <DetailField label="Inverter type" value={labelFor(INVERTER_TYPES, system.inverter_type)} />
                                <DetailField label="Inverter model" value={system.inverter_model} />
                            </>
                        )}
                        <DetailField label="Battery" value={formatBatteryCapacity(system.battery_capacity_kwh)} />
                        <DetailField label="Battery model" value={system.battery_model} />
                        {system.ev_charger_model && (
                            <DetailField label="EV charger" value={system.ev_charger_model} />
                        )}
                        {system.heat_pump_model && (
                            <DetailField label="Hot water heat pump" value={system.heat_pump_model} />
                        )}
                        {system.air_con_model && (
                            <DetailField label="Air conditioning" value={system.air_con_model} />
                        )}
                        <DetailField
                            label="Switchboard upgrade"
                            value={describeSwitchboard(system.site_work?.switchboard)}
                        />
                        <DetailField
                            label="Sub-board upgrade"
                            value={describeSwitchboard(system.site_work?.subboard)}
                        />
                    </dl>
                </Section>

                <Section title="What's included" wide label="What's included">
                    <PricingTable lines={pricing.line_items} />
                </Section>

                <Section title="Quote summary" tag="Estimates" wide>
                    <QuoteSummaryCard pricing={normalizedPricing} />
                </Section>

                {inferServicesFromSystem(system).includes('solar_pv') && (
                    <Section title="Generation & savings" tag="Estimates" wide>
                        {system.performance ? (
                            <SavingsPanel performance={performanceFromSaved(system.performance)} />
                        ) : (
                            <p className="proposal-note">
                                This proposal was saved before savings estimates were added. Edit and save it to calculate them.
                            </p>
                        )}
                    </Section>
                )}

                <Section title="Customer signature & deposit" wide>
                    {isSigned ? (
                        <div className="signed-block">
                            <SignatureImage strokes={signature.strokes} label={`Signature of ${signature.signer_name}`} />
                            <dl className="proposal-fields">
                                <DetailField label="Signed by" value={signature.signer_name} strong />
                                <DetailField label="Signed at" value={formatDateTime(signature.signed_at)} />
                                <DetailField label="IP address" value={signature.ip_address} />
                                <DetailField label="Deposit" value={depositLabel} />
                                <DetailField label="Browser" value={signature.user_agent} wide />
                                <DetailField label="Document fingerprint (SHA-256)" value={signature.document_hash} wide />
                            </dl>
                            <p className="proposal-note">
                                This proposal is locked because the customer has signed it. Create a new proposal if the system or price needs to change.
                            </p>
                        </div>
                    ) : (
                        <dl className="proposal-fields">
                            <DetailField label="Signature" value="Not signed yet" />
                            <DetailField label="Deposit" value={depositLabel} />
                        </dl>
                    )}
                </Section>

                <Section title="Agreement details & notes" wide>
                    <dl className="proposal-fields">
                        <DetailField label="Customer receives" value={labelFor(DELIVERY_MODES, system.delivery_mode) || 'Quote and agreement'} />
                        <DetailField label="Sale origin" value={labelFor(SALE_ORIGINS, system.sale_origin)} />
                        <DetailField label="Grid application" value={labelFor(GRID_APPLICATION_OPTIONS, system.grid_application)} />
                        <DetailField label="Strata approval" value={labelFor(STRATA_OPTIONS, system.strata_approval)} />
                        <DetailField label="Agreement valid from" value={formatDate(system.valid_from) || formatDate(proposal.created_at)} />
                        <DetailField label="Agreement valid to" value={formatDate(system.valid_until)} />
                        <DetailField label="Special conditions (Schedule 1)" value={specialConditionsText(system)} wide />
                        <DetailField label="Note for customer" value={system.customer_note} wide />
                        <DetailField label="Internal note (team only)" value={system.internal_note} wide />
                    </dl>
                </Section>

                <Section title="Customer link & proposal status" wide>
                    <p className="proposal-note">
                        Customer links are isolated from staff logins and grant read-only access only to this proposal.
                    </p>
                    {proposal.email_status && (
                        <p className="proposal-note" role="status">
                            {proposal.email_status === 'sending' && 'Email: sending…'}
                            {proposal.email_status === 'sent' && `Email: sent to ${proposal.customer_email} ${formatDateTime(proposal.email_sent_at) ?? ''}`}
                            {proposal.email_status === 'failed' && `Email: not sent. ${proposal.email_error}`}
                        </p>
                    )}
                    {customerLink && !editingLink && (
                        <div className="owner-invite-box">
                            <code>{customerLink}</code>
                            <button type="button" className="secondary-button" onClick={copyLink}>
                                {copied ? 'Copied' : 'Copy link'}
                            </button>
                            <button
                                type="button"
                                className="secondary-button"
                                onClick={() => {
                                    setLinkSlug(proposal.share_token || '')
                                    setEditingLink(true)
                                }}
                                disabled={updating}
                            >
                                Edit link
                            </button>
                            <button type="button" className="secondary-button" onClick={rotateLink} disabled={updating}>
                                Rotate link
                            </button>
                        </div>
                    )}
                    {editingLink && (
                        <form className="owner-invite-box" onSubmit={saveCustomLink}>
                            <div className="link-edit-row">
                                <span className="link-edit-prefix">{window.location.origin}/p/</span>
                                <input
                                    aria-label="Custom customer link slug"
                                    value={linkSlug}
                                    onChange={(e) => setLinkSlug(e.target.value)}
                                    minLength={4}
                                    maxLength={64}
                                    required
                                />
                            </div>
                            <button type="submit" className="secondary-button" disabled={updating}>
                                {updating ? 'Saving…' : 'Save link'}
                            </button>
                            <button
                                type="button"
                                className="secondary-button"
                                onClick={() => setEditingLink(false)}
                                disabled={updating}
                            >
                                Cancel
                            </button>
                        </form>
                    )}
                    <div className="proposal-actions">
                        <button
                            type="button"
                            className="proposal-action-email"
                            disabled={updating || !proposal.customer_email}
                            onClick={sendEmailToCustomer}
                        >
                            {updating ? 'Sending…' : 'Email to customer'}
                        </button>
                        <button
                            type="button"
                            disabled={updating || downloadingPdf}
                            onClick={handleDownloadPdf}
                        >
                            {downloadingPdf ? 'Preparing PDF…' : 'Download PDF'}
                        </button>
                        <button
                            type="button"
                            className="proposal-action-edit"
                            disabled={updating || isSigned}
                            title={isSigned ? 'Signed proposals cannot be edited' : undefined}
                            onClick={() => onEditDraft?.(proposal)}
                        >
                            Edit proposal
                        </button>
                        {!confirmingDelete ? (
                            <button
                                type="button"
                                className="proposal-action-danger"
                                disabled={updating}
                                onClick={() => setConfirmingDelete(true)}
                            >
                                Delete proposal
                            </button>
                        ) : (
                            <>
                                <button
                                    type="button"
                                    className="proposal-action-danger is-confirm"
                                    disabled={updating}
                                    onClick={deleteProposal}
                                >
                                    {updating ? 'Deleting…' : 'Confirm delete'}
                                </button>
                                <button
                                    type="button"
                                    disabled={updating}
                                    onClick={() => setConfirmingDelete(false)}
                                >
                                    Cancel
                                </button>
                            </>
                        )}
                        {!isSigned && (
                            <>
                                <button type="button" disabled={updating || proposal.status === 'draft'} onClick={() => updateStatus('draft')}>
                                    Mark as draft
                                </button>
                                <button type="button" disabled={updating || proposal.status === 'sent'} onClick={() => updateStatus('sent')}>
                                    Mark as sent
                                </button>
                                <button type="button" disabled={updating || proposal.status === 'accepted'} onClick={() => updateStatus('accepted')}>
                                    Mark as accepted
                                </button>
                            </>
                        )}
                    </div>
                </Section>
            </div>
        </>
    )
}

export default function ProposalDetailDialog({
    proposal,
    loading,
    error,
    onClose,
    onProposalUpdated,
    onEditDraft,
    onProposalDeleted,
}) {
    const closeButtonRef = useRef(null)
    const pressedOnBackdrop = useRef(false)
    const titleId = 'proposal-detail-title'

    useEffect(() => {
        const previouslyFocused = document.activeElement
        const previousOverflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        closeButtonRef.current?.focus()

        function handleKeyDown(event) {
            if (event.key === 'Escape') {
                event.preventDefault()
                onClose()
            }
        }

        document.addEventListener('keydown', handleKeyDown)
        return () => {
            document.removeEventListener('keydown', handleKeyDown)
            document.body.style.overflow = previousOverflow
            previouslyFocused?.focus?.()
        }
    }, [onClose])

    const title = proposal?.customer_name || (loading ? 'Loading proposal…' : 'Proposal unavailable')

    return (
        <div
            className="proposal-overlay"
            onMouseDown={(event) => {
                pressedOnBackdrop.current = event.target === event.currentTarget
            }}
            onClick={(event) => {
                if (pressedOnBackdrop.current && event.target === event.currentTarget) onClose()
            }}
        >
            <section
                className="proposal-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                aria-busy={loading}
            >
                <header className="proposal-dialog-head">
                    <div>
                        <div className="proposal-eyebrow">Proposal details</div>
                        <h2 id={titleId}>{title}</h2>
                        {proposal && <p>Proposal #{proposal.id}</p>}
                    </div>
                    <div className="dialog-head-actions">
                        {proposal && (
                            <button
                                type="button"
                                className="secondary-button"
                                onClick={() => downloadPdf(`/api/quotes/${proposal.id}/pdf/`, {
                                    filename: `AlignSolar-Proposal-${proposal.id}.pdf`,
                                })}
                            >
                                Download PDF
                            </button>
                        )}
                        <button
                            ref={closeButtonRef}
                            type="button"
                            className="proposal-close"
                            onClick={onClose}
                            aria-label="Close proposal details"
                        >
                            ×
                        </button>
                    </div>
                </header>

                <div className="proposal-dialog-body">
                    {loading && <p className="proposal-state" role="status">Loading proposal…</p>}
                    {error && <p className="proposal-state is-error" role="alert">{error}</p>}
                    {proposal && (
                        <ProposalDetails
                            proposal={proposal}
                            onProposalUpdated={onProposalUpdated}
                            onEditDraft={onEditDraft}
                            onProposalDeleted={onProposalDeleted}
                        />
                    )}
                </div>
            </section>
        </div>
    )
}
