import { useEffect, useRef, useState } from 'react'
import './SignaturePad.css'

const PAD_ASPECT = 3 // width : height

function paint(canvas, strokes) {
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    const { width, height } = canvas
    ctx.clearRect(0, 0, width, height)
    ctx.lineWidth = Math.max(2, width / 260)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#15231c'
    for (const stroke of strokes) {
        if (stroke.length === 0) continue
        ctx.beginPath()
        ctx.moveTo(stroke[0][0] * width, stroke[0][1] * height)
        if (stroke.length === 1) {
            ctx.lineTo(stroke[0][0] * width + 0.1, stroke[0][1] * height + 0.1)
        }
        for (let i = 1; i < stroke.length; i += 1) {
            ctx.lineTo(stroke[i][0] * width, stroke[i][1] * height)
        }
        ctx.stroke()
    }
}

// Draw-to-sign pad. Reports strokes as arrays of [x, y] points normalised to
// 0..1, which the backend stores and the PDF redraws as vector lines.
export default function SignaturePad({ onChange, disabled = false }) {
    const canvasRef = useRef(null)
    const strokesRef = useRef([])
    const drawingRef = useRef(false)
    const [hasInk, setHasInk] = useState(false)

    const redraw = () => paint(canvasRef.current, strokesRef.current)

    // Keep the canvas bitmap matched to its on-screen size for crisp lines.
    useEffect(() => {
        const canvas = canvasRef.current
        if (!canvas) return undefined
        const resize = () => {
            const rect = canvas.getBoundingClientRect()
            const ratio = window.devicePixelRatio || 1
            canvas.width = Math.round(rect.width * ratio)
            canvas.height = Math.round((rect.width / PAD_ASPECT) * ratio)
            paint(canvas, strokesRef.current)
        }
        resize()
        const observer = new ResizeObserver(resize)
        observer.observe(canvas)
        return () => observer.disconnect()
    }, [])

    function pointFrom(event) {
        const rect = canvasRef.current.getBoundingClientRect()
        const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
        const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
        return [Number(x.toFixed(4)), Number(y.toFixed(4))]
    }

    function emit() {
        const strokes = strokesRef.current.filter((s) => s.length > 0)
        const points = strokes.reduce((sum, s) => sum + s.length, 0)
        setHasInk(points > 0)
        onChange?.(points >= 8 ? strokes : null)
    }

    function handleDown(event) {
        if (disabled) return
        event.preventDefault()
        canvasRef.current.setPointerCapture(event.pointerId)
        drawingRef.current = true
        if (strokesRef.current.length >= 60) return
        strokesRef.current.push([pointFrom(event)])
        redraw()
    }

    function handleMove(event) {
        if (!drawingRef.current || disabled) return
        event.preventDefault()
        const stroke = strokesRef.current[strokesRef.current.length - 1]
        if (!stroke || stroke.length >= 1500) return
        const next = pointFrom(event)
        const last = stroke[stroke.length - 1]
        if (Math.abs(next[0] - last[0]) + Math.abs(next[1] - last[1]) < 0.003) return
        stroke.push(next)
        redraw()
    }

    function handleUp() {
        if (!drawingRef.current) return
        drawingRef.current = false
        emit()
    }

    function clear() {
        strokesRef.current = []
        redraw()
        emit()
    }

    return (
        <div className={`signature-pad ${disabled ? 'is-disabled' : ''}`}>
            <canvas
                ref={canvasRef}
                className="signature-pad-canvas"
                onPointerDown={handleDown}
                onPointerMove={handleMove}
                onPointerUp={handleUp}
                onPointerCancel={handleUp}
                aria-label="Signature pad. Draw your signature with your mouse, finger or stylus."
                role="img"
            />
            {!hasInk && <span className="signature-pad-hint" aria-hidden="true">Sign here</span>}
            <div className="signature-pad-footer">
                <span>Draw your signature above</span>
                <button type="button" className="signature-pad-clear" onClick={clear} disabled={disabled || !hasInk}>
                    Clear
                </button>
            </div>
        </div>
    )
}

// Read-only rendering of saved strokes.
export function SignatureImage({ strokes, label = 'Customer signature' }) {
    if (!Array.isArray(strokes) || strokes.length === 0) return null
    const w = 300
    const h = w / PAD_ASPECT
    return (
        <svg className="signature-image" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
            {strokes.map((stroke, i) => (
                <polyline
                    key={i}
                    points={stroke.map(([x, y]) => `${(x * w).toFixed(1)},${(y * h).toFixed(1)}`).join(' ')}
                />
            ))}
        </svg>
    )
}
