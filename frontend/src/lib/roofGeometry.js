// Pure geo-coordinate geometry helpers for placing real-dimension solar panels on Leaflet maps.

const METERS_PER_DEG_LAT = 111319.9
export const DEFAULT_PANEL_WIDTH_MM = 1134
export const DEFAULT_PANEL_HEIGHT_MM = 1762

function metersPerDegLng(lat) {
    return METERS_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180)
}

export function polygonCentroid(points) {
    if (!points || points.length === 0) return { lat: -37.8136, lng: 144.9631 }
    let latSum = 0
    let lngSum = 0
    for (const [lat, lng] of points) {
        latSum += lat
        lngSum += lng
    }
    return { lat: latSum / points.length, lng: lngSum / points.length }
}

export function latLngToMeters(lat, lng, originLat, originLng) {
    return {
        x: (lng - originLng) * metersPerDegLng(originLat),
        y: (lat - originLat) * METERS_PER_DEG_LAT,
    }
}

export function metersToLatLng(x, y, originLat, originLng) {
    return [
        originLat + y / METERS_PER_DEG_LAT,
        originLng + x / metersPerDegLng(originLat),
    ]
}

export function polygonAreaM2(points) {
    if (!points || points.length < 3) return 0
    const origin = polygonCentroid(points)
    const xy = points.map(([lat, lng]) => latLngToMeters(lat, lng, origin.lat, origin.lng))
    let area = 0
    for (let i = 0; i < xy.length; i += 1) {
        const j = (i + 1) % xy.length
        area += xy[i].x * xy[j].y - xy[j].x * xy[i].y
    }
    return Number((Math.abs(area) / 2).toFixed(1))
}

export function longestEdgeAngleDeg(points) {
    if (!points || points.length < 2) return 0
    const origin = polygonCentroid(points)
    const xy = points.map(([lat, lng]) => latLngToMeters(lat, lng, origin.lat, origin.lng))
    let bestLen = -1
    let bestDeg = 0
    for (let i = 0; i < xy.length; i += 1) {
        const j = (i + 1) % xy.length
        const dx = xy[j].x - xy[i].x
        const dy = xy[j].y - xy[i].y
        const len = dx * dx + dy * dy
        if (len > bestLen) {
            bestLen = len
            let deg = (Math.atan2(dy, dx) * 180) / Math.PI
            deg = ((deg % 180) + 180) % 180
            bestDeg = Math.round(deg * 10) / 10
        }
    }
    return bestDeg
}

function rotatePoint(x, y, rad) {
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    return {
        x: x * cos - y * sin,
        y: x * sin + y * cos,
    }
}

function pointInPolygon(px, py, vertices) {
    let inside = false
    for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
        const xi = vertices[i].x
        const yi = vertices[i].y
        const xj = vertices[j].x
        const yj = vertices[j].y
        const intersects = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi
        if (intersects) inside = !inside
    }
    return inside
}

export function generatePanelsForZone(zone) {
    const points = zone?.points || []
    if (points.length < 3) {
        return { panels: [], activeCount: 0, areaM2: 0 }
    }

    const origin = polygonCentroid(points)
    const areaM2 = polygonAreaM2(points)
    const xy = points.map(([lat, lng]) => latLngToMeters(lat, lng, origin.lat, origin.lng))

    const rotDeg = Number(zone.rotationDeg) || 0
    const rad = (rotDeg * Math.PI) / 180
    const aligned = xy.map((pt) => rotatePoint(pt.x, pt.y, -rad))

    let minU = Infinity
    let maxU = -Infinity
    let minV = Infinity
    let maxV = -Infinity
    for (const pt of aligned) {
        if (pt.x < minU) minU = pt.x
        if (pt.x > maxU) maxU = pt.x
        if (pt.y < minV) minV = pt.y
        if (pt.y > maxV) maxV = pt.y
    }

    const baseW = (Number(zone.panelWidthMm) || DEFAULT_PANEL_WIDTH_MM) / 1000
    const baseH = (Number(zone.panelHeightMm) || DEFAULT_PANEL_HEIGHT_MM) / 1000
    const isLandscape = zone.orientation === 'landscape'
    const panelW = isLandscape ? baseH : baseW
    const panelH = isLandscape ? baseW : baseH
    const colGap = Math.max(0, Number(zone.colSpacingMm ?? 20)) / 1000
    const rowGap = Math.max(0, Number(zone.rowSpacingMm ?? 20)) / 1000
    const stepU = panelW + colGap
    const stepV = panelH + rowGap

    const excludedSet = new Set(zone.excludedKeys || [])
    const panels = []
    let activeCount = 0

    // Safety cap to prevent freezing if someone draws a giant polygon across a suburb.
    const maxCols = 80
    const maxRows = 80
    let rowIdx = 0
    for (let v = minV; v + panelH <= maxV + 0.001 && rowIdx < maxRows; v += stepV, rowIdx += 1) {
        let colIdx = 0
        for (let u = minU; u + panelW <= maxU + 0.001 && colIdx < maxCols; u += stepU, colIdx += 1) {
            const c1 = { x: u, y: v }
            const c2 = { x: u + panelW, y: v }
            const c3 = { x: u + panelW, y: v + panelH }
            const c4 = { x: u, y: v + panelH }
            const center = { x: u + panelW / 2, y: v + panelH / 2 }

            if (
                pointInPolygon(c1.x, c1.y, aligned) &&
                pointInPolygon(c2.x, c2.y, aligned) &&
                pointInPolygon(c3.x, c3.y, aligned) &&
                pointInPolygon(c4.x, c4.y, aligned) &&
                pointInPolygon(center.x, center.y, aligned)
            ) {
                const key = `r${rowIdx}-c${colIdx}`
                const excluded = excludedSet.has(key)
                const corners = [c1, c2, c3, c4].map((corner) => {
                    const world = rotatePoint(corner.x, corner.y, rad)
                    return metersToLatLng(world.x, world.y, origin.lat, origin.lng)
                })
                panels.push({ key, corners, excluded })
                if (!excluded) activeCount += 1
            }
        }
    }

    return { panels, activeCount, areaM2 }
}

export function summariseDesignerZones(zones = []) {
    let totalPanels = 0
    let totalAreaM2 = 0
    for (const zone of zones) {
        const res = generatePanelsForZone(zone)
        totalPanels += res.activeCount
        totalAreaM2 += res.areaM2
    }
    return {
        totalPanels,
        totalAreaM2: Number(totalAreaM2.toFixed(1)),
    }
}
