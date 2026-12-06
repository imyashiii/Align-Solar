import {
    AGREEMENT_INTRO,
    AGREEMENT_SECTIONS,
    CONTRACTUAL_WARRANTY_TEXT,
    CONTRACT_DOCUMENTS_TEXT,
    coolingOffDescription,
    gridApplicationContractText,
    specialConditionsText,
} from './lib/agreementTerms.js'
import {
    INVERTER_TYPES,
    SERVICE_OPTIONS,
    SOLAR_BRANDS,
    STATES,
    STRATA_OPTIONS,
    formatBatteryCapacity,
    formatDateTime,
    inferServicesFromSystem,
    labelFor,
    money,
    roofTypeLabel,
} from './lib/proposal.js'
import { SignatureImage } from './SignaturePad.jsx'

export function AgreementDocIcon() {
    return (
        <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M5 2.75h6.5L15.25 6.5v10.75a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V3.75a1 1 0 0 1 1-1Z" strokeLinejoin="round" />
            <path d="M11.25 2.75V6.75H15.25M7 10h6M7 13h6M7 16h4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    )
}

export default function AgreementReviewModal({
    proposal,
    company,
    system,
    roof,
    normalizedPricing,
    milestones,
    referenceCode,
    issuedDate,
    validUntil,
    isAccepted,
    isSimpleEstimate,
    onClose,
    onDownloadPdf,
    onAccept,
}) {
    const propertyAddress = [
        proposal.installation_address,
        proposal.suburb,
        labelFor(STATES, proposal.state) || proposal.state,
        proposal.postcode,
    ]
        .filter(Boolean)
        .join(', ')

    const retailerAddress = [
        company?.address,
        company?.suburb,
        company?.state,
        company?.postcode,
    ]
        .filter(Boolean)
        .join(', ')

    const incentivesTotal = normalizedPricing.solarStc + normalizedPricing.batteryIncentive + normalizedPricing.stateRebate

    return (
        <div className="proposal-overlay" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
            <section
                className="proposal-dialog agreement-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="agreement-modal-title"
            >
                <header className="proposal-dialog-head">
                    <div>
                        <div className="proposal-eyebrow">Sales and installation agreement · {referenceCode}</div>
                        <h2 id="agreement-modal-title">Full agreement terms &amp; contract details</h2>
                        <p>
                            Issued {issuedDate || '—'} · Valid until {validUntil || '14 days'}
                        </p>
                    </div>
                    <button type="button" className="proposal-close" onClick={onClose} aria-label="Close agreement review">
                        ×
                    </button>
                </header>

                <div className="proposal-dialog-body agreement-modal-body">
                    <div className="agreement-parties-grid">
                        <div className="proposal-section">
                            <h3>Retailer</h3>
                            <dl className="agreement-kv-list">
                                <div>
                                    <dt>Business</dt>
                                    <dd>{company?.name || 'Solar Retailer'}</dd>
                                </div>
                                {company?.abn && (
                                    <div>
                                        <dt>ABN</dt>
                                        <dd>{company.abn}</dd>
                                    </div>
                                )}
                                {retailerAddress && (
                                    <div>
                                        <dt>Address</dt>
                                        <dd>{retailerAddress}</dd>
                                    </div>
                                )}
                                {(company?.contact_email || company?.contact_phone) && (
                                    <div>
                                        <dt>Contact</dt>
                                        <dd>{[company.contact_name, company.contact_email, company.contact_phone].filter(Boolean).join(' · ')}</dd>
                                    </div>
                                )}
                            </dl>
                        </div>

                        <div className="proposal-section">
                            <h3>Owner &amp; installation Property</h3>
                            <dl className="agreement-kv-list">
                                <div>
                                    <dt>Owner</dt>
                                    <dd>{proposal.customer_name || 'Customer'}</dd>
                                </div>
                                <div>
                                    <dt>Property</dt>
                                    <dd>{propertyAddress || 'Not provided'}</dd>
                                </div>
                                <div>
                                    <dt>Execution</dt>
                                    <dd>Electronic Signature Process</dd>
                                </div>
                                <div>
                                    <dt>Total Price Payable</dt>
                                    <dd><strong>{money(normalizedPricing.estimatedTotal)}</strong> (incl. GST)</dd>
                                </div>
                            </dl>
                        </div>
                    </div>

                    <div className="agreement-document">
                        <div className="agreement-section-intro">
                            <h3>Full agreement terms</h3>
                            <h4>Interpretation</h4>
                            <p>{AGREEMENT_INTRO}</p>
                        </div>

                        {AGREEMENT_SECTIONS.map((section) => (
                            <article className="agreement-clause" key={section.id}>
                                <h4>{section.title}</h4>
                                {section.lead && <p className="agreement-clause-lead">{section.lead}</p>}
                                {section.paragraphs.map((text, idx) => (
                                    <p key={idx}>{text}</p>
                                ))}
                            </article>
                        ))}

                        <article className="agreement-clause agreement-details-box">
                            <h4>Contract details</h4>
                            <dl className="agreement-details-dl">
                                <div>
                                    <dt>Contract documents</dt>
                                    <dd>{CONTRACT_DOCUMENTS_TEXT}</dd>
                                </div>
                                <div>
                                    <dt>Cooling-off period</dt>
                                    <dd>{coolingOffDescription(system.sale_origin)}</dd>
                                </div>
                                <div>
                                    <dt>Contractual Warranty</dt>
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
                                    <dt>Pricing &amp; milestones</dt>
                                    <dd>
                                        System Price: {money(normalizedPricing.systemPrice)}
                                        {incentivesTotal > 0 ? ` · Incentives/Rebates: −${money(incentivesTotal)}` : ''}
                                        {normalizedPricing.discount > 0 ? ` · Discount: −${money(normalizedPricing.discount)}` : ''}
                                        {' · '}Total Price Payable: {money(normalizedPricing.estimatedTotal)}
                                        {milestones.length > 0 && (
                                            <ul className="agreement-milestone-bullets">
                                                {milestones.map((m) => (
                                                    <li key={m.step}>
                                                        {m.step}. {m.title} ({m.note}): <strong>{money(m.amount)}</strong>
                                                    </li>
                                                ))}
                                            </ul>
                                        )}
                                    </dd>
                                </div>
                            </dl>
                        </article>

                        <article className="agreement-clause">
                            <h4>Schedule 1 - Special Conditions</h4>
                            <p>{specialConditionsText(system)}</p>
                        </article>

                        <article className="agreement-clause">
                            <h4>Schedule 2 - Schedule of Rates</h4>
                            <p>As set out in the Proposal, or if not, the rack rates and prices charged by the Retailer at the applicable time.</p>
                        </article>

                        <article className="agreement-clause">
                            <h4>Schedule 3 - System Specifications</h4>
                            <p>
                                As set out in the &ldquo;System Details&rdquo; of the Proposal:{' '}
                                {[
                                    `Services: ${inferServicesFromSystem(system).map((id) => SERVICE_OPTIONS.find((s) => s.id === id)?.label || id).join(', ')}`,
                                    system.solar_size_kw ? `${system.solar_size_kw} kW solar` : null,
                                    system.panel_count
                                        ? `${system.panel_count}${system.panel_watts ? ` × ${system.panel_watts}W` : ' panels'}${[labelFor(SOLAR_BRANDS, system.panel_brand) || system.panel_brand, system.panel_model].filter(Boolean).length ? ` ${[labelFor(SOLAR_BRANDS, system.panel_brand) || system.panel_brand, system.panel_model].filter(Boolean).join(' ')}` : ''}`
                                        : null,
                                    ['solar_pv', 'battery'].some((id) => inferServicesFromSystem(system).includes(id))
                                        && (system.inverter_model || system.inverter_type)
                                        ? `Inverter:${[labelFor(INVERTER_TYPES, system.inverter_type), system.inverter_model].filter(Boolean).join(' · ')}`
                                        : null,
                                    system.battery_capacity_kwh || system.battery_model
                                        ? `Battery: ${formatBatteryCapacity(system.battery_capacity_kwh)}${system.battery_model ? ` (${system.battery_model})` : ''}`
                                        : null,
                                    system.ev_charger_model ? `EV charger: ${system.ev_charger_model}` : null,
                                    system.heat_pump_model ? `Heat pump: ${system.heat_pump_model}` : null,
                                    system.air_con_model ? `Air con: ${system.air_con_model}` : null,
                                    roof.roof_type ? `Roof: ${roofTypeLabel(roof.roof_type)}` : null,
                                ]
                                    .filter(Boolean)
                                    .join(' · ') || 'See System Details tab.'}
                            </p>
                        </article>

                        {proposal.signature && (
                            <article className="agreement-clause agreement-signature-record">
                                <h4>Execution record</h4>
                                <SignatureImage strokes={proposal.signature.strokes} label={`Signature of ${proposal.signature.signer_name}`} />
                                <p>
                                    Signed electronically by <strong>{proposal.signature.signer_name}</strong> on{' '}
                                    {formatDateTime(proposal.signature.signed_at) || '—'} · Document SHA-256:{' '}
                                    <code>{proposal.signature.document_hash}</code>
                                </p>
                            </article>
                        )}
                    </div>
                </div>

                <footer className="agreement-modal-footer">
                    <button type="button" className="secondary-button" onClick={onClose}>
                        Close
                    </button>
                    <button type="button" className="secondary-button" onClick={onDownloadPdf}>
                        Download agreement PDF
                    </button>
                    {!isAccepted && !isSimpleEstimate && (
                        <button type="button" className="primary-button accept-agreement-btn" onClick={onAccept}>
                            Accept agreement
                        </button>
                    )}
                </footer>
            </section>
        </div>
    )
}
