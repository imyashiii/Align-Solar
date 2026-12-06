import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
    generatePanelsForZone,
    longestEdgeAngleDeg,
    summariseDesignerZones,
} from './lib/roofGeometry.js'

const DEFAULT_CENTER = [-37.8136, 144.9631]

const SATELLITE_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
const STREET_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'

const AU_STREET_TYPES = {
    tce: 'Terrace',
    ter: 'Terrace',
    st: 'Street',
    rd: 'Road',
    ave: 'Avenue',
    av: 'Avenue',
    dr: 'Drive',
    ct: 'Court',
    crt: 'Court',
    cres: 'Crescent',
    cr: 'Crescent',
    pl: 'Place',
    pde: 'Parade',
    ln: 'Lane',
    cl: 'Close',
    cct: 'Circuit',
    blvd: 'Boulevard',
    bvd: 'Boulevard',
    hwy: 'Highway',
    gr: 'Grove',
    gve: 'Grove',
    espl: 'Esplanade',
    prom: 'Promenade',
}

function expandAuStreetAbbreviations(text) {
    return String(text || '').replace(/\b([A-Za-z]{2,5})\b\.?/g, (match, word) => {
        const expanded = AU_STREET_TYPES[word.toLowerCase()]
        return expanded || match
    })
}

async function geocodeViaArcGis(query) {
    const url = `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?f=json&countryCode=AUS&maxLocations=1&SingleLine=${encodeURIComponent(query)}`
    const response = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!response.ok) return null
    const data = await response.json().catch(() => null)
    const loc = data?.candidates?.[0]?.location
    const lat = Number(loc?.y)
    const lng = Number(loc?.x)
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
    return [lat, lng]
}

async function geocodeViaNominatim(query) {
    const url = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=au&limit=1&q=${encodeURIComponent(query)}`
    const response = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!response.ok) return null
    const results = await response.json().catch(() => [])
    if (!Array.isArray(results) || results.length === 0) return null
    const lat = Number(results[0].lat)
    const lng = Number(results[0].lon)
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
    return [lat, lng]
}

async function geocodeViaPhoton(query) {
    const url = `https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(query)}`
    const response = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!response.ok) return null
    const data = await response.json().catch(() => null)
    const coords = data?.features?.[0]?.geometry?.coordinates
    if (!Array.isArray(coords) || coords.length < 2) return null
    const lng = Number(coords[0])
    const lat = Number(coords[1])
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
    return [lat, lng]
}

async function geocodeAddress(query) {
    const trimmed = String(query || '').trim()
    if (!trimmed) return null
    const expanded = expandAuStreetAbbreviations(trimmed)
    const candidates = expanded !== trimmed ? [trimmed, expanded] : [trimmed]

    for (const candidate of candidates) {
        try {
            const arcgis = await geocodeViaArcGis(candidate)
            if (arcgis) return arcgis
        } catch {
            // Try next geocoder provider.
        }
    }
    for (const candidate of candidates) {
        try {
            const osm = await geocodeViaNominatim(candidate)
            if (osm) return osm
        } catch {
            // Try next geocoder provider.
        }
        try {
            const photon = await geocodeViaPhoton(candidate)
            if (photon) return photon
        } catch {
            // Try next candidate.
        }
    }
    return null
}

function createZone(points) {
    return {
        id: `zone-${Math.random().toString(36).slice(2, 9)}`,
        points,
        orientation: 'portrait',
        rotationDeg: longestEdgeAngleDeg(points),
        rowSpacingMm: 20,
        colSpacingMm: 20,
        excludedKeys: [],
    }
}

export default function RoofImageryPanel({
    address = '',
    suburb = '',
    state = '',
    postcode = '',
    panelWatts = 0,
    designer = null,
    onLayoutChange,
    editable = false,
    compact = false,
    showSatellite = true,
    onShowSatelliteChange = null,
}) {
    const mapContainerRef = useRef(null)
    const mapRef = useRef(null)
    const tileLayerRef = useRef(null)
    const overlayGroupRef = useRef(null)

    const zones = useMemo(() => designer?.zones || [], [designer])
    const [selectedZoneId, setSelectedZoneId] = useState(() => zones[0]?.id || null)
    const [drawing, setDrawing] = useState(false)
    const [draftPoints, setDraftPoints] = useState([])
    const baseLayer = showSatellite ? 'satellite' : 'street'
    const [searchText, setSearchText] = useState(() =>
        [address, suburb, state, postcode].filter(Boolean).join(', '),
    )
    const [locating, setLocating] = useState(false)
    const [locateNote, setLocateNote] = useState('')
    const hasAutoCenteredRef = useRef(Boolean(designer?.center))

    const effectiveSelectedId = zones.some((z) => z.id === selectedZoneId)
        ? selectedZoneId
        : (zones[0]?.id || null)
    const selectedZone = zones.find((z) => z.id === effectiveSelectedId) || null
    const summary = useMemo(() => summariseDesignerZones(zones), [zones])
    const previewKw = panelWatts > 0
        ? Number(((summary.totalPanels * Number(panelWatts)) / 1000).toFixed(2))
        : null

    const emitChange = (nextZones, nextCenter, nextZoom) => {
        if (!onLayoutChange) return
        const nextSummary = summariseDesignerZones(nextZones)
        const map = mapRef.current
        const center = nextCenter || (map ? [map.getCenter().lat, map.getCenter().lng] : designer?.center || DEFAULT_CENTER)
        const zoom = nextZoom ?? (map ? map.getZoom() : designer?.zoom || 19)
        onLayoutChange({
            designer: {
                center,
                zoom,
                zones: nextZones,
            },
            panelCount: nextSummary.totalPanels,
            usableAreaM2: nextSummary.totalAreaM2,
        })
    }

    // Initialize Leaflet map once.
    useEffect(() => {
        if (!mapContainerRef.current || mapRef.current) return undefined

        const initialCenter = designer?.center || DEFAULT_CENTER
        const initialZoom = designer?.zoom || 19
        const map = L.map(mapContainerRef.current, {
            center: initialCenter,
            zoom: initialZoom,
            maxZoom: 22,
            minZoom: 4,
            zoomControl: true,
        })

        // Esri has no zoom-19 imagery for most regional addresses and returns a
        // "Map data not yet available" tile. Capping the native zoom at 18 makes
        // Leaflet enlarge the zoom-18 tile instead, so zooming in always shows imagery.
        const tileLayer = L.tileLayer(SATELLITE_URL, {
            maxNativeZoom: 18,
            maxZoom: 22,
            attribution: 'Imagery © Esri',
        }).addTo(map)

        const overlayGroup = L.layerGroup().addTo(map)

        mapRef.current = map
        tileLayerRef.current = tileLayer
        overlayGroupRef.current = overlayGroup

        return () => {
            map.remove()
            mapRef.current = null
            tileLayerRef.current = null
            overlayGroupRef.current = null
        }
        // Only initialize once on mount.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    // Switch base layer between Satellite and Street.
    useEffect(() => {
        const tileLayer = tileLayerRef.current
        if (!tileLayer) return
        tileLayer.setUrl(baseLayer === 'satellite' ? SATELLITE_URL : STREET_URL)
    }, [baseLayer])

    // Auto-geocode address if no saved center yet.
    useEffect(() => {
        if (hasAutoCenteredRef.current) return
        const full = [address, suburb, state, postcode].filter(Boolean).join(', ')
        if (!full.trim()) return

        let cancelled = false
        geocodeAddress(`${full}, Australia`)
            .then(async (coords) => {
                if (coords || cancelled) return coords ? { coords, zoom: 20 } : null
                const fallback = [suburb, state, postcode].filter(Boolean).join(', ')
                if (!fallback) return null
                const subCoords = await geocodeAddress(`${fallback}, Australia`)
                return subCoords ? { coords: subCoords, zoom: 16 } : null
            })
            .then((hit) => {
                if (cancelled || !hit?.coords || !mapRef.current) return
                hasAutoCenteredRef.current = true
                mapRef.current.setView(hit.coords, hit.zoom)
                setLocateNote(hit.zoom < 19 ? 'Centered on suburb — zoom in and drag to the exact roof.' : '')
            })
            .catch(() => {
                if (!cancelled) setLocateNote('Could not auto-locate address; use Search or drag the map.')
            })

        return () => {
            cancelled = true
        }
    }, [address, suburb, state, postcode])

    // Map click handler while drawing a roof polygon.
    useEffect(() => {
        const map = mapRef.current
        if (!map) return undefined
        const container = map.getContainer()
        container.style.cursor = drawing ? 'crosshair' : ''

        if (!editable || !drawing) return undefined

        function handleClick(event) {
            const { lat, lng } = event.latlng
            setDraftPoints((prev) => [...prev, [lat, lng]])
        }

        map.on('click', handleClick)
        return () => {
            map.off('click', handleClick)
            container.style.cursor = ''
        }
    }, [editable, drawing])

    // Render roof zones, panels, and in-progress draft polygon on Leaflet overlay group.
    useEffect(() => {
        const group = overlayGroupRef.current
        if (!group) return
        group.clearLayers()

        for (const zone of zones) {
            const isSelected = editable && zone.id === effectiveSelectedId
            if (zone.points?.length >= 3) {
                const roofPoly = L.polygon(zone.points, {
                    color: isSelected ? '#9fe870' : '#ffffff',
                    weight: isSelected ? 2.5 : 1.5,
                    fillColor: '#9fe870',
                    fillOpacity: isSelected ? 0.14 : 0.06,
                    interactive: editable,
                })
                if (editable) {
                    roofPoly.on('click', (e) => {
                        if (drawing) return
                        L.DomEvent.stopPropagation(e)
                        setSelectedZoneId(zone.id)
                    })
                }
                roofPoly.addTo(group)

                const { panels } = generatePanelsForZone(zone)
                for (const panel of panels) {
                    if (!editable && panel.excluded) continue
                    const panelPoly = L.polygon(panel.corners, {
                        color: panel.excluded ? '#ffffff' : '#0f172a',
                        weight: 1,
                        dashArray: panel.excluded ? '3 3' : undefined,
                        fillColor: panel.excluded ? '#ffffff' : '#1d4ed8',
                        fillOpacity: panel.excluded ? 0.12 : 0.78,
                        interactive: editable,
                    })
                    if (editable) {
                        panelPoly.on('click', (e) => {
                            if (drawing) return
                            L.DomEvent.stopPropagation(e)
                            const nextZones = zones.map((z) => {
                                if (z.id !== zone.id) return z
                                const excluded = new Set(z.excludedKeys || [])
                                if (excluded.has(panel.key)) excluded.delete(panel.key)
                                else excluded.add(panel.key)
                                return { ...z, excludedKeys: [...excluded] }
                            })
                            setSelectedZoneId(zone.id)
                            emitChange(nextZones)
                        })
                    }
                    panelPoly.addTo(group)
                }
            }
        }

        if (editable && drawing && draftPoints.length > 0) {
            if (draftPoints.length >= 2) {
                L.polyline(draftPoints, {
                    color: '#9fe870',
                    weight: 2.5,
                    dashArray: '5 4',
                }).addTo(group)
            }
            for (const pt of draftPoints) {
                L.circleMarker(pt, {
                    radius: 5,
                    color: '#132a20',
                    weight: 2,
                    fillColor: '#9fe870',
                    fillOpacity: 1,
                }).addTo(group)
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [zones, effectiveSelectedId, editable, drawing, draftPoints])

    async function handleSearchLocate(event) {
        event.preventDefault()
        if (!searchText.trim()) return
        setLocating(true)
        setLocateNote('')
        try {
            const q = searchText.toLowerCase().includes('australia')
                ? searchText
                : `${searchText}, Australia`
            let coords = await geocodeAddress(q)
            let targetZoom = 20
            if (!coords) {
                const fallback = [suburb, state, postcode].filter(Boolean).join(', ')
                if (fallback) {
                    coords = await geocodeAddress(`${fallback}, Australia`)
                    targetZoom = 16
                }
            }
            if (coords && mapRef.current) {
                hasAutoCenteredRef.current = true
                mapRef.current.setView(coords, targetZoom)
                if (targetZoom < 19) {
                    setLocateNote('Centered on suburb — zoom in to locate the exact house.')
                }
            } else {
                setLocateNote('Address not found — try street & suburb, or drag the map manually.')
            }
        } catch {
            setLocateNote('Search unavailable — drag and zoom the map to the roof.')
        } finally {
            setLocating(false)
        }
    }

    function finishDrawingRoof() {
        if (draftPoints.length < 3) return
        const created = createZone(draftPoints)
        const nextZones = [...zones, created]
        setSelectedZoneId(created.id)
        setDrawing(false)
        setDraftPoints([])
        emitChange(nextZones)
    }

    function updateSelectedZone(patch) {
        if (!selectedZone) return
        const nextZones = zones.map((z) => (z.id === selectedZone.id ? { ...z, ...patch } : z))
        emitChange(nextZones)
    }

    function deleteSelectedZone() {
        if (!selectedZone) return
        const nextZones = zones.filter((z) => z.id !== selectedZone.id)
        setSelectedZoneId(nextZones[0]?.id || null)
        emitChange(nextZones)
    }

    const siteLabel = [address, suburb, state, postcode].filter(Boolean).join(', ')

    return (
        <figure className={`roof-map ${compact ? 'is-compact' : ''}`}>
            {editable && (
                <div className="roof-search-row">
                    <input
                        type="text"
                        value={searchText}
                        placeholder="Search street, suburb, postcode…"
                        aria-label="Locate roof address on map"
                        onChange={(e) => setSearchText(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault()
                                handleSearchLocate(e)
                            }
                        }}
                    />
                    <button type="button" className="roof-map-btn" onClick={handleSearchLocate} disabled={locating}>
                        {locating ? 'Locating…' : 'Locate'}
                    </button>
                </div>
            )}

            <div className="roof-map-toolbar">
                <div className="roof-map-controls">
                    {editable && !drawing && (
                        <button
                            type="button"
                            className="roof-map-btn is-primary"
                            onClick={() => {
                                setDrawing(true)
                                setDraftPoints([])
                            }}
                        >
                            + Draw roof
                        </button>
                    )}
                    {editable && drawing && (
                        <>
                            <button
                                type="button"
                                className="roof-map-btn is-primary"
                                disabled={draftPoints.length < 3}
                                onClick={finishDrawingRoof}
                            >
                                Finish roof ({draftPoints.length})
                            </button>
                            <button
                                type="button"
                                className="roof-map-btn"
                                disabled={draftPoints.length === 0}
                                onClick={() => setDraftPoints((prev) => prev.slice(0, -1))}
                            >
                                Undo
                            </button>
                            <button
                                type="button"
                                className="roof-map-btn"
                                onClick={() => {
                                    setDrawing(false)
                                    setDraftPoints([])
                                }}
                            >
                                Cancel
                            </button>
                        </>
                    )}
                    <span className="roof-map-badge is-live">
                        {summary.totalPanels} panels · {summary.totalAreaM2} m²
                        {previewKw ? ` · ${previewKw} kW` : ''}
                    </span>
                </div>

                {/* Only the proposal builder can switch this; customer and installer views have no toggle. */}
                {editable && onShowSatelliteChange && (
                    <div className="roof-map-controls">
                        <button
                            type="button"
                            role="switch"
                            aria-checked={showSatellite}
                            className={`roof-map-btn ${showSatellite ? 'is-active' : ''}`}
                            onClick={() => onShowSatelliteChange(!showSatellite)}
                        >
                            Satellite {showSatellite ? 'on' : 'off'}
                        </button>
                    </div>
                )}
            </div>

            {locateNote && <div className="roof-map-note">{locateNote}</div>}

            {editable && drawing && (
                <div className="roof-map-note">
                    Click around the roof corners on the satellite map (3+ points), then click <strong>Finish roof</strong>.
                </div>
            )}

            <div className="roof-map-frame-wrap">
                <div
                    ref={mapContainerRef}
                    className={`roof-leaflet-canvas ${compact ? 'is-compact' : ''}`}
                    aria-label="Interactive roof layout map"
                />
            </div>

            {editable && zones.length > 0 && selectedZone && (
                <div className="roof-designer-controls">
                    <div className="roof-zone-tabs">
                        {zones.map((z, idx) => (
                            <button
                                key={z.id}
                                type="button"
                                className={`roof-map-btn ${z.id === selectedZone.id ? 'is-active' : ''}`}
                                onClick={() => setSelectedZoneId(z.id)}
                            >
                                Roof {idx + 1} ({generatePanelsForZone(z).activeCount})
                            </button>
                        ))}
                        <button type="button" className="roof-map-btn is-danger" onClick={deleteSelectedZone}>
                            Delete roof
                        </button>
                    </div>

                    <div className="roof-designer-grid">
                        <label>
                            Panel layout
                            <div className="roof-map-controls">
                                <button
                                    type="button"
                                    className={`roof-map-btn ${selectedZone.orientation === 'portrait' ? 'is-active' : ''}`}
                                    onClick={() => updateSelectedZone({ orientation: 'portrait', excludedKeys: [] })}
                                >
                                    Portrait
                                </button>
                                <button
                                    type="button"
                                    className={`roof-map-btn ${selectedZone.orientation === 'landscape' ? 'is-active' : ''}`}
                                    onClick={() => updateSelectedZone({ orientation: 'landscape', excludedKeys: [] })}
                                >
                                    Landscape
                                </button>
                            </div>
                        </label>

                        <label>
                            Rotation ({selectedZone.rotationDeg}°)
                            <div className="roof-rotation-row">
                                <input
                                    type="range"
                                    min="0"
                                    max="179"
                                    step="0.5"
                                    value={selectedZone.rotationDeg}
                                    onChange={(e) => updateSelectedZone({ rotationDeg: Number(e.target.value), excludedKeys: [] })}
                                />
                                <button
                                    type="button"
                                    className="roof-map-btn"
                                    onClick={() => updateSelectedZone({ rotationDeg: longestEdgeAngleDeg(selectedZone.points), excludedKeys: [] })}
                                >
                                    Align
                                </button>
                            </div>
                        </label>

                        <label>
                            Row gap (mm)
                            <input
                                type="number"
                                min="0"
                                max="500"
                                step="5"
                                value={selectedZone.rowSpacingMm}
                                onChange={(e) => updateSelectedZone({ rowSpacingMm: Number(e.target.value) || 0, excludedKeys: [] })}
                            />
                        </label>

                        <label>
                            Col gap (mm)
                            <input
                                type="number"
                                min="0"
                                max="500"
                                step="5"
                                value={selectedZone.colSpacingMm}
                                onChange={(e) => updateSelectedZone({ colSpacingMm: Number(e.target.value) || 0, excludedKeys: [] })}
                            />
                        </label>
                    </div>

                    <p className="roof-designer-hint">
                        Click any individual panel on the map to remove or restore it.
                        {selectedZone.excludedKeys?.length > 0 && (
                            <>
                                {' '}
                                <button
                                    type="button"
                                    className="roof-restore-link"
                                    onClick={() => updateSelectedZone({ excludedKeys: [] })}
                                >
                                    Restore {selectedZone.excludedKeys.length} hidden panel(s)
                                </button>
                            </>
                        )}
                    </p>
                </div>
            )}

            <figcaption>
                <strong>Site:</strong> {siteLabel || 'Enter installation address in Step 1'}.
                {editable && ' Draw roof outlines to place panels automatically, or enter counts manually.'}
            </figcaption>
        </figure>
    )
}
