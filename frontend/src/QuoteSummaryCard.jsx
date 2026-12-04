import { formatTenure, money } from './lib/proposal.js'

export default function QuoteSummaryCard({ pricing }) {
    const subtotal = pricing.systemPrice || 0
    const discount = pricing.discount || 0
    const solarStc = pricing.solarStc || 0
    const batteryIncentive = pricing.batteryIncentive || 0
    const stateRebate = pricing.stateRebate || 0
    const govLoan = pricing.govLoan || 0
    const gstIncluded = pricing.gstIncluded ?? Number((subtotal / 11).toFixed(2))
    const totalInclLoan = pricing.totalInclLoan ?? Math.max(0, subtotal - solarStc - batteryIncentive - stateRebate - discount)
    const payable = pricing.estimatedTotal ?? Math.max(0, totalInclLoan - govLoan)
    const depositDue = pricing.depositDue ?? (payable > 0 ? Math.min(200, payable) : 0)

    return (
        <div className="quote-summary-card">
            <div className="quote-summary-heading">Quote summary</div>
            <div className="quote-summary-rows">
                <div className="quote-summary-row">
                    <span>Subtotal</span>
                    <strong>{money(subtotal)}</strong>
                </div>
                {solarStc > 0 && (
                    <div className="quote-summary-row is-rebate">
                        <span>Federal Solar STCs</span>
                        <strong>−{money(solarStc)}</strong>
                    </div>
                )}
                {batteryIncentive > 0 && (
                    <div className="quote-summary-row is-rebate">
                        <span>Federal Battery STCs</span>
                        <strong>−{money(batteryIncentive)}</strong>
                    </div>
                )}
                {stateRebate > 0 && (
                    <div className="quote-summary-row is-rebate">
                        <span>
                            State rebate
                            <small>(subject to approval)</small>
                        </span>
                        <strong>−{money(stateRebate)}</strong>
                    </div>
                )}
                {discount > 0 && (
                    <div className="quote-summary-row is-rebate">
                        <span>Discount</span>
                        <strong>−{money(discount)}</strong>
                    </div>
                )}
                <div className="quote-summary-row is-muted">
                    <span>GST included (10%)</span>
                    <strong>{money(gstIncluded)}</strong>
                </div>
            </div>

            <div className="quote-summary-payable">
                <span>PRICE PAYABLE TO RETAILER</span>
                <strong>{money(payable)}</strong>
            </div>

            {govLoan > 0 && (
                <div className="quote-summary-loan-box">
                    <div className="quote-summary-row">
                        <span>Total including government loan principal</span>
                        <strong>{money(totalInclLoan)}</strong>
                    </div>
                    <div className="quote-summary-row">
                        <span>
                            State interest-free loan (subject to approval)
                            <small>Repayable government finance</small>
                        </span>
                        <strong>−{money(govLoan)}</strong>
                    </div>
                    <div className="quote-summary-row is-divider">
                        <span>Price payable to retailer</span>
                        <strong>{money(payable)}</strong>
                    </div>
                </div>
            )}

            {pricing.paymentType === 'finance' && pricing.finance && (
                <div className="quote-summary-loan-box">
                    <div className="quote-summary-row">
                        <span>Payment method</span>
                        <strong>Finance</strong>
                    </div>
                    <div className="quote-summary-row">
                        <span>Monthly repayment</span>
                        <strong>{money(pricing.finance.monthlyRepayment)}/month</strong>
                    </div>
                    <div className="quote-summary-row">
                        <span>Tenure</span>
                        <strong>{formatTenure(pricing.finance.termMonths) ?? 'Not provided'}</strong>
                    </div>
                </div>
            )}

            <p className="quote-summary-deposit">
                Deposit due to commence work: <strong>{money(depositDue)}</strong>. The remaining balance is handled separately under the customer agreement.
            </p>
        </div>
    )
}
