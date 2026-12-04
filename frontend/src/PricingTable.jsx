// Displays what items are included in the proposal without exposing individual item pricing.
export default function PricingTable({ lines }) {
    if (!lines || lines.length === 0) {
        return (
            <p className="pricing-empty">
                No included items recorded for this proposal.
            </p>
        )
    }

    return (
        <div className="pricing-table-wrap">
            <table className="pricing-table">
                <thead>
                    <tr>
                        <th scope="col">Included item</th>
                        <th scope="col" className="num">Qty</th>
                    </tr>
                </thead>
                <tbody>
                    {lines.map((line, index) => (
                        <tr key={`${line.label}-${index}`}>
                            <td>
                                {line.label}
                                {line.kind === 'optional' && <span className="line-tag">Optional</span>}
                            </td>
                            <td className="num">{line.quantity ?? 1}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    )
}
