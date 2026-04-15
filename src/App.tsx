import { useState, useRef, useCallback, useEffect } from 'react'
import { PrinterModel, Rotation, MODEL_CONFIGS } from './types'
import { WebBluetoothTransport } from './printer/transport'
import { PrinterClient } from './printer/client'
import {
  sleep,
  renderHtmlToCanvas,
  renderImageToCanvas,
  rotateCanvas,
  applyThreshold,
} from './utils'

const MODELS: PrinterModel[] = ['b1', 'b1-pro', 'n1']

export function App() {
  // --- printer state ---
  const [model, setModel] = useState<PrinterModel>('b1')
  const [connected, setConnected] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [deviceName, setDeviceName] = useState('')
  const [showAllDevices, setShowAllDevices] = useState(false)

  // --- file state ---
  const [fileType, setFileType] = useState<'html' | 'image' | null>(null)
  const [fileName, setFileName] = useState('')
  const [htmlContent, setHtmlContent] = useState<string | null>(null)
  const [imageFile, setImageFile] = useState<File | null>(null)

  // --- label size (html only; images auto-size) ---
  const [labelWidth, setLabelWidth] = useState(384)
  const [labelHeight, setLabelHeight] = useState(240)

  // --- print settings ---
  const [density, setDensity] = useState(3)
  const [rotation, setRotation] = useState<Rotation>(0)
  const [threshold, setThreshold] = useState(128)
  const [copies, setCopies] = useState(1)

  // --- image override ---
  const [imgOverride, setImgOverride] = useState(false)
  const [overrideW, setOverrideW] = useState(384)
  const [overrideH, setOverrideH] = useState(240)
  const [lockAspect, setLockAspect] = useState(true)
  const [alignH, setAlignH] = useState<'left' | 'center' | 'right'>('center')
  const [alignV, setAlignV] = useState<'top' | 'center' | 'bottom'>('center')
  const [padTop, setPadTop] = useState(0)
  const [padRight, setPadRight] = useState(0)
  const [padBottom, setPadBottom] = useState(0)
  const [padLeft, setPadLeft] = useState(0)

  // --- preview state ---
  const [previewReady, setPreviewReady] = useState(false)
  const [rendering, setRendering] = useState(false)

  // --- print state ---
  const [printing, setPrinting] = useState(false)
  const [logs, setLogs] = useState<string[]>([
    'Welcome to NiimFree. Select a model, connect, load a file and print.',
  ])

  // --- refs ---
  const transportRef = useRef<WebBluetoothTransport | null>(null)
  const stopPrintRef = useRef(false)
  /** Raw rendered canvas (no rotation/threshold). Source of truth for re-renders. */
  const rawCanvasRef = useRef<HTMLCanvasElement | null>(null)
  /** The visible preview canvas in the DOM. */
  const previewCanvasRef = useRef<HTMLCanvasElement>(null)
  const logEndRef = useRef<HTMLDivElement>(null)

  const config = MODEL_CONFIGS[model]

  const addLog = useCallback((msg: string) => {
    const ts = new Date().toLocaleTimeString()
    setLogs(prev => [...prev.slice(-99), `[${ts}] ${msg}`])
  }, [])

  // Auto-scroll log
  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [logs])

  const doRenderImage = async (file: File) => {
    setRendering(true)
    try {
      const raw = document.createElement('canvas')
      if (imgOverride) {
        const canvasW = Math.min(config.maxWidth, padLeft + overrideW + padRight)
        const canvasH = Math.max(1, padTop + overrideH + padBottom)
        raw.width = canvasW
        raw.height = canvasH
        const ctx = raw.getContext('2d')!
        ctx.fillStyle = 'white'
        ctx.fillRect(0, 0, canvasW, canvasH)

        let x: number
        if (alignH === 'left') x = padLeft
        else if (alignH === 'right') x = canvasW - overrideW - padRight
        else x = Math.floor((canvasW - overrideW) / 2)
        x = Math.max(0, Math.min(canvasW - overrideW, x))

        let y: number
        if (alignV === 'top') y = padTop
        else if (alignV === 'bottom') y = canvasH - overrideH - padBottom
        else y = Math.floor((canvasH - overrideH) / 2)
        y = Math.max(0, Math.min(canvasH - overrideH, y))

        const url = URL.createObjectURL(file)
        await new Promise<void>((resolve, reject) => {
          const img = new Image()
          img.onload = () => { ctx.drawImage(img, x, y, overrideW, overrideH); URL.revokeObjectURL(url); resolve() }
          img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Failed to load image')) }
          img.src = url
        })
      } else {
        await renderImageToCanvas(file, raw, config.maxWidth)
      }
      rawCanvasRef.current = raw
      setLabelWidth(raw.width)
      setLabelHeight(raw.height)
      drawPreview(raw, 'image')
      setPreviewReady(true)
      addLog(`Rendered: ${raw.width}×${raw.height} px`)
    } catch (e) {
      addLog(`Render error: ${(e as Error).message}`)
    } finally {
      setRendering(false)
    }
  }

  // Clamp label width/height and density when model changes;
  // re-render image so its dimensions match the new printer's maxWidth.
  useEffect(() => {
    setLabelWidth(prev => Math.min(prev, config.maxWidth))
    setLabelHeight(config.defaultHeight)
    setDensity(prev => Math.min(prev, config.maxDensity))
    if (fileType === 'image' && imageFile) {
      doRenderImage(imageFile)
    }
  }, [model]) // eslint-disable-line react-hooks/exhaustive-deps

  // Re-render image when any override setting changes.
  useEffect(() => {
    if (fileType === 'image' && imageFile) {
      doRenderImage(imageFile)
    }
  }, [imgOverride, overrideW, overrideH, alignH, alignV, padTop, padRight, padBottom, padLeft]) // eslint-disable-line react-hooks/exhaustive-deps

  // Re-draw preview when rotation or threshold changes.
  // ft is passed explicitly to avoid stale-closure bugs when fileType changes.
  const drawPreview = useCallback((raw: HTMLCanvasElement, ft: 'html' | 'image' | null) => {
    const previewCanvas = previewCanvasRef.current
    if (!previewCanvas) return

    // Threshold only for images — HTML content is already precise B&W
    let work = ft === 'image' ? applyThreshold(raw, threshold) : raw
    work = rotateCanvas(work, rotation)

    const MAX_W = previewCanvas.parentElement?.clientWidth ?? 700
    const MAX_H = 480
    const scale = Math.min(MAX_W / work.width, MAX_H / work.height, 3)
    const dw = Math.max(1, Math.round(work.width * scale))
    const dh = Math.max(1, Math.round(work.height * scale))

    previewCanvas.width = dw
    previewCanvas.height = dh
    const ctx = previewCanvas.getContext('2d')!
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(work, 0, 0, dw, dh)
  }, [rotation, threshold])

  useEffect(() => {
    if (previewReady && rawCanvasRef.current) {
      drawPreview(rawCanvasRef.current, fileType)
    }
  }, [rotation, threshold, previewReady, fileType, drawPreview])

  // --- handlers ---

  const handleConnect = async () => {
    if (!('bluetooth' in navigator)) {
      addLog('ERROR: Web Bluetooth not available. Use Chrome or Edge and serve from localhost.')
      return
    }
    setConnecting(true)
    addLog('Opening Bluetooth device picker…')
    try {
      const transport = new WebBluetoothTransport()
      const name = await transport.connect(showAllDevices, () => {
        setConnected(false)
        setDeviceName('')
        addLog('Printer disconnected.')
        transportRef.current = null
      })
      transportRef.current = transport
      setConnected(true)
      setDeviceName(name)
      addLog(`Connected to: ${name}`)
    } catch (e) {
      addLog(`Connection failed: ${(e as Error).message}`)
    } finally {
      setConnecting(false)
    }
  }

  const handleDisconnect = async () => {
    await transportRef.current?.disconnect()
    transportRef.current = null
    setConnected(false)
    setDeviceName('')
    addLog('Disconnected.')
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setFileName(file.name)
    setPreviewReady(false)
    rawCanvasRef.current = null

    const lower = file.name.toLowerCase()
    if (lower.endsWith('.html') || lower.endsWith('.htm')) {
      const text = await file.text()
      setHtmlContent(text)
      setImageFile(null)
      setFileType('html')
      addLog(`Loaded HTML: ${file.name} — set dimensions and click Render.`)
    } else if (/\.(png|jpe?g|gif|bmp|webp|svg)$/i.test(lower)) {
      setHtmlContent(null)
      setImageFile(file)
      setFileType('image')
      addLog(`Loaded image: ${file.name} — auto-rendering…`)
      await doRenderImage(file)
    } else {
      addLog(`Unsupported file type: ${file.name}`)
    }
  }

  const handleRenderHtml = async () => {
    if (!htmlContent) { addLog('No HTML loaded.'); return }
    if (labelWidth < 1 || labelHeight < 1) { addLog('Invalid dimensions.'); return }
    if (labelWidth > config.maxWidth) {
      addLog(`Width ${labelWidth}px exceeds ${config.name} max (${config.maxWidth}px).`)
      return
    }
    setRendering(true)
    addLog(`Rendering HTML at ${labelWidth}×${labelHeight} px…`)
    try {
      const raw = document.createElement('canvas')
      await renderHtmlToCanvas(htmlContent, raw, labelWidth, labelHeight)
      rawCanvasRef.current = raw
      drawPreview(raw, 'html')
      setPreviewReady(true)
      addLog(`Rendered: ${labelWidth}×${labelHeight} px`)
    } catch (e) {
      addLog(`Render error: ${(e as Error).message}`)
    } finally {
      setRendering(false)
    }
  }

  const handlePrint = async () => {
    if (!connected || !transportRef.current) { addLog('Not connected.'); return }
    if (!rawCanvasRef.current) { addLog('No image rendered.'); return }

    let printCanvas = rawCanvasRef.current
    if (fileType === 'image') printCanvas = applyThreshold(printCanvas, threshold)
    printCanvas = rotateCanvas(printCanvas, rotation)

    if (printCanvas.width > config.maxWidth) {
      addLog(`Error: canvas width ${printCanvas.width}px exceeds ${config.name} max ${config.maxWidth}px.`)
      return
    }

    stopPrintRef.current = false
    setPrinting(true)
    addLog(`Starting print on ${config.name} — density ${density}, ${copies} copy(ies)…`)

    try {
      const client = new PrinterClient(transportRef.current)
      for (let copy = 1; copy <= copies; copy++) {
        if (stopPrintRef.current) {
          addLog(`Stopped after ${copy - 1} of ${copies} copy(ies).`)
          break
        }
        if (copies > 1) addLog(`Copy ${copy}/${copies}`)
        await client.printImage(printCanvas, model, density, addLog)
        if (copy < copies) await sleep(1000)
      }
      if (!stopPrintRef.current) addLog(`Done! Printed ${copies} copy(ies).`)
    } catch (e) {
      addLog(`Print error: ${(e as Error).message}`)
    } finally {
      stopPrintRef.current = false
      setPrinting(false)
    }
  }

  // Derived label dimensions after rotation for display
  const dispW = rotation === 90 || rotation === 270
    ? rawCanvasRef.current?.height ?? labelHeight
    : rawCanvasRef.current?.width ?? labelWidth
  const dispH = rotation === 90 || rotation === 270
    ? rawCanvasRef.current?.width ?? labelWidth
    : rawCanvasRef.current?.height ?? labelHeight

  const btSupported = 'bluetooth' in navigator

  return (
    <div className="min-h-screen bg-base-200 flex flex-col">
      {/* ── Header ── */}
      <header className="navbar bg-base-100 shadow-sm px-4 gap-3">
        <span className="text-xl font-bold tracking-tight text-primary">NiimFree</span>
        <span className="text-sm text-base-content/50 hidden sm:inline">
          Supports Niimbot B1 / B1 Pro / N1
        </span>
        {!btSupported && (
          <span className="badge badge-warning ml-auto text-xs">Web Bluetooth unavailable</span>
        )}
      </header>

      <div className="flex flex-col lg:flex-row gap-4 p-4 flex-1">
        {/* ── Left: Controls ── */}
        <aside className="card bg-base-100 shadow w-full lg:w-72 xl:w-80 flex-shrink-0 self-start">
          <div className="card-body p-4 gap-4">

            {/* Model */}
            <div>
              <label className="label pb-1 pt-0">
                <span className="label-text font-semibold">Printer model</span>
              </label>
              <div className="join w-full">
                {MODELS.map(m => (
                  <button
                    key={m}
                    className={`join-item btn btn-sm flex-1 ${model === m ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setModel(m)}
                  >
                    {MODEL_CONFIGS[m].name}
                  </button>
                ))}
              </div>
              <p className="text-xs text-base-content/50 mt-1">
                Max width: {config.maxWidth} px
              </p>
            </div>

            {/* Connection */}
            <div>
              <label className="label pb-1 pt-0">
                <span className="label-text font-semibold">Bluetooth</span>
                <span className={`badge badge-sm ${connected ? 'badge-success' : 'badge-ghost'}`}>
                  {connected ? `● ${deviceName}` : '○ disconnected'}
                </span>
              </label>
              {connected ? (
                <button className="btn btn-sm btn-outline btn-error w-full" onClick={handleDisconnect}>
                  Disconnect
                </button>
              ) : connecting ? (
                <div className="flex justify-center items-center gap-2 py-1 text-sm text-primary">
                  <span className="loading loading-spinner loading-sm" />
                  Connecting…
                </div>
              ) : (
                <button
                  className="btn btn-sm btn-primary w-full"
                  onClick={handleConnect}
                  disabled={!btSupported}
                >
                  Connect to printer
                </button>
              )}
              <label className="label cursor-pointer justify-start gap-2 pt-1 pb-0">
                <input
                  type="checkbox"
                  className="checkbox checkbox-xs"
                  checked={showAllDevices}
                  onChange={e => setShowAllDevices(e.target.checked)}
                  disabled={connected || connecting}
                />
                <span className="label-text text-xs text-base-content/60">Show all devices</span>
              </label>
              {!btSupported && (
                <p className="text-xs text-error mt-1">
                  Web Bluetooth requires Chrome/Edge served from localhost or HTTPS.
                </p>
              )}
            </div>

            <div className="divider my-0" />

            {/* File */}
            <div>
              <label className="label pb-1 pt-0">
                <span className="label-text font-semibold">Label file</span>
                <span className="label-text-alt text-base-content/50">.html · image</span>
              </label>
              <input
                type="file"
                accept=".html,.htm,.png,.jpg,.jpeg,.gif,.bmp,.webp,.svg"
                className="file-input file-input-bordered file-input-sm w-full"
                onChange={handleFileChange}
              />
              {fileName && (
                <p className="text-xs text-base-content/50 mt-1 truncate">{fileName}</p>
              )}
            </div>

            {/* HTML dimensions */}
            {fileType === 'html' && (
              <div>
                <label className="label pb-1 pt-0">
                  <span className="label-text font-semibold">Canvas size (px)</span>
                </label>
                <div className="flex gap-2">
                  <div className="flex-1">
                    <p className="text-xs text-base-content/50 mb-0.5">Width (max {config.maxWidth})</p>
                    <input
                      type="number"
                      className="input input-sm input-bordered w-full"
                      value={labelWidth}
                      min={1}
                      max={config.maxWidth}
                      onChange={e => setLabelWidth(Math.min(Number(e.target.value), config.maxWidth))}
                    />
                  </div>
                  <div className="flex-1">
                    <p className="text-xs text-base-content/50 mb-0.5">Height</p>
                    <input
                      type="number"
                      className="input input-sm input-bordered w-full"
                      value={labelHeight}
                      min={1}
                      onChange={e => setLabelHeight(Math.max(1, Number(e.target.value)))}
                    />
                  </div>
                </div>
                <button
                  className={`btn btn-sm btn-secondary w-full mt-2 ${rendering ? 'loading' : ''}`}
                  onClick={handleRenderHtml}
                  disabled={rendering}
                >
                  {rendering ? 'Rendering…' : 'Render to canvas'}
                </button>
              </div>
            )}

            <div className="divider my-0" />

            {/* Density */}
            <div>
              <label className="label pb-0 pt-0">
                <span className="label-text font-semibold">Density</span>
                <span className="label-text-alt">{density} / {config.maxDensity}</span>
              </label>
              <input
                type="range"
                min={1} max={config.maxDensity}
                value={density}
                className="range range-primary range-sm"
                step={1}
                onChange={e => setDensity(Number(e.target.value))}
              />
              <div className="flex justify-between px-0.5 text-xs text-base-content/40 mt-0.5 select-none">
                {Array.from({ length: config.maxDensity }, (_, i) => <span key={i}>{i + 1}</span>)}
              </div>
            </div>

            {/* Threshold — images only */}
            {fileType === 'image' && (
              <div>
                <label className="label pb-0 pt-0">
                  <span className="label-text font-semibold">Threshold</span>
                  <span className="label-text-alt">{threshold}</span>
                </label>
                <input
                  type="range"
                  min={1} max={254}
                  value={threshold}
                  className="range range-secondary range-sm"
                  onChange={e => setThreshold(Number(e.target.value))}
                />
                <div className="flex justify-between px-0.5 text-xs text-base-content/40 mt-0.5 select-none">
                  <span>light</span><span>dark</span>
                </div>
              </div>
            )}

            {/* Image overrides — images only */}
            {fileType === 'image' && (
              <div>
                <label className="label pb-1 pt-0 cursor-pointer">
                  <span className="label-text font-semibold">Override size & scaling</span>
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm checkbox-primary"
                    checked={imgOverride}
                    onChange={e => {
                      const on = e.target.checked
                      if (on) {
                        setOverrideW(labelWidth)
                        setOverrideH(labelHeight)
                      }
                      setImgOverride(on)
                    }}
                  />
                </label>
                {imgOverride && (
                  <div className="flex flex-col gap-3 mt-2">
                    {/* Width */}
                    <div>
                      <div className="flex justify-between text-xs text-base-content/50 mb-0.5">
                        <span>Width</span><span>{overrideW} px</span>
                      </div>
                      <input
                        type="range" min={1} max={config.maxWidth}
                        value={overrideW}
                        className="range range-primary range-sm"
                        onChange={e => {
                          const w = Number(e.target.value)
                          setOverrideW(w)
                          if (lockAspect && overrideW > 0) {
                            setOverrideH(Math.max(1, Math.round(w * overrideH / overrideW)))
                          }
                        }}
                      />
                    </div>
                    {/* Lock aspect ratio */}
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        className="checkbox checkbox-xs checkbox-primary"
                        checked={lockAspect}
                        onChange={e => setLockAspect(e.target.checked)}
                      />
                      <span className="text-xs text-base-content/50">Lock aspect ratio</span>
                    </label>
                    {/* Height */}
                    {!lockAspect && <div>
                      <div className="flex justify-between text-xs text-base-content/50 mb-0.5">
                        <span>Height</span><span>{overrideH} px</span>
                      </div>
                      <input
                        type="range" min={1} max={800}
                        value={overrideH}
                        className="range range-primary range-sm"
                        onChange={e => {
                          const h = Number(e.target.value)
                          setOverrideH(h)
                          if (lockAspect && overrideH > 0) {
                            setOverrideW(Math.max(1, Math.min(config.maxWidth, Math.round(h * overrideW / overrideH))))
                          }
                        }}
                      />
                    </div>}
                    {/* H alignment */}
                    <div>
                      <p className="text-xs text-base-content/50 mb-1">Horizontal</p>
                      <div className="join w-full">
                        {(['left', 'center', 'right'] as const).map(a => (
                          <button
                            key={a}
                            className={`join-item btn btn-xs flex-1 ${alignH === a ? 'btn-primary' : 'btn-outline'}`}
                            onClick={() => setAlignH(a)}
                          >
                            {a === 'left' ? '⬅ Left' : a === 'center' ? '↔ Center' : 'Right ➡'}
                          </button>
                        ))}
                      </div>
                    </div>
                    {/* V alignment */}
                    <div>
                      <p className="text-xs text-base-content/50 mb-1">Vertical</p>
                      <div className="join w-full">
                        {(['top', 'center', 'bottom'] as const).map(a => (
                          <button
                            key={a}
                            className={`join-item btn btn-xs flex-1 ${alignV === a ? 'btn-primary' : 'btn-outline'}`}
                            onClick={() => setAlignV(a)}
                          >
                            {a === 'top' ? '⬆ Top' : a === 'center' ? '↕ Mid' : 'Bot ⬇'}
                          </button>
                        ))}
                      </div>
                    </div>
                    {/* Padding */}
                    <div>
                      <p className="text-xs text-base-content/50 mb-1">Padding (px)</p>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                        {([
                          ['Top', padTop, setPadTop],
                          ['Right', padRight, setPadRight],
                          ['Bottom', padBottom, setPadBottom],
                          ['Left', padLeft, setPadLeft],
                        ] as [string, number, (v: number) => void][]).map(([label, val, set]) => (
                          <div key={label}>
                            <div className="flex justify-between text-xs text-base-content/40 mb-0.5">
                              <span>{label}</span><span>{val}</span>
                            </div>
                            <input
                              type="range" min={0} max={200}
                              value={val}
                              className="range range-xs w-full"
                              onChange={e => set(Number(e.target.value))}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Rotation */}
            <div>
              <label className="label pb-1 pt-0">
                <span className="label-text font-semibold">Rotation</span>
                <span className="label-text-alt">(clockwise)</span>
              </label>
              <div className="join w-full">
                {([0, 90, 180, 270] as Rotation[]).map(r => (
                  <button
                    key={r}
                    className={`join-item btn btn-xs flex-1 ${rotation === r ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setRotation(r)}
                  >
                    {r}°
                  </button>
                ))}
              </div>
            </div>

            {/* Copies */}
            <div>
              <label className="label pb-1 pt-0">
                <span className="label-text font-semibold">Copies</span>
              </label>
              <input
                type="number"
                className="input input-sm input-bordered w-full"
                value={copies}
                min={1} max={99}
                onChange={e => setCopies(Math.max(1, Math.min(99, Number(e.target.value))))}
                onKeyDown={e => { if (e.key === 'Enter') handlePrint() }}
              />
            </div>

            {/* Print button */}
            <div className="flex gap-2">
              {printing ? (
                <div className="flex justify-center items-center gap-2 flex-1 py-1 text-sm text-primary">
                  <span className="loading loading-spinner loading-sm" />
                  Printing…
                </div>
              ) : (
                <button
                  className="btn btn-primary flex-1"
                  onClick={handlePrint}
                  disabled={!connected || !previewReady}
                >
                  🖨  Print
                </button>
              )}
              {printing && copies > 1 && (
                <button
                  className="btn btn-error"
                  onClick={() => { stopPrintRef.current = true }}
                >
                  Stop
                </button>
              )}
            </div>
            {(!connected || !previewReady) && !printing && (
              <p className="text-xs text-base-content/40 text-center -mt-2">
                {!connected && !previewReady
                  ? 'Connect and load a file to enable'
                  : !connected
                  ? 'Connect to printer to enable'
                  : 'Render a file to enable'}
              </p>
            )}

          </div>
        </aside>

        {/* ── Right: Preview + Log ── */}
        <div className="flex flex-col gap-4 flex-1 min-w-0">

          {/* Canvas preview */}
          <div className="card bg-base-100 shadow flex-1">
            <div className="card-body p-4">
              <div className="flex items-center justify-between mb-3">
                <h2 className="card-title text-base">Preview</h2>
                {previewReady && (
                  <span className="text-xs text-base-content/50 font-mono">
                    {dispW} × {dispH} px
                    {rotation !== 0 ? ` (rotated ${rotation}°)` : ''}
                  </span>
                )}
              </div>

              <div className="flex justify-center items-center bg-base-200 rounded-xl overflow-auto"
                   style={{ minHeight: '260px' }}>
                {previewReady ? (
                  <canvas
                    ref={previewCanvasRef}
                    className="border border-base-300"
                    style={{ imageRendering: 'pixelated', maxWidth: '100%' }}
                  />
                ) : (
                  <div className="text-center text-base-content/30 py-12 select-none">
                    <div className="text-5xl mb-3">🖨</div>
                    <div className="text-sm">
                      {rendering ? 'Rendering…' : 'Load a file to see a preview'}
                    </div>
                  </div>
                )}
              </div>

              {previewReady && (
                <p className="text-xs text-base-content/40 mt-2 text-center">
                  {fileType === 'image'
                    ? 'Black pixels will be printed as ink. Adjust threshold to control detail.'
                    : 'Black pixels will be printed as ink.'}
                </p>
              )}
            </div>
          </div>

          {/* Log */}
          <div className="card bg-base-100 shadow">
            <div className="card-body p-4">
              <div className="flex items-center justify-between mb-2">
                <h2 className="card-title text-base">Log</h2>
                <button className="btn btn-xs btn-ghost" onClick={() => setLogs([])}>
                  Clear
                </button>
              </div>
              <div
                className="bg-base-200 rounded-lg p-3 h-36 overflow-y-auto font-mono text-xs space-y-0.5 leading-tight"
              >
                {logs.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
                <div ref={logEndRef} />
              </div>
            </div>
          </div>

        </div>
      </div>

      {/* Footer */}
      <footer className="text-center text-xs text-base-content/30 py-3 px-4">
        NiimFree · Requires Chrome/Edge on localhost or HTTPS
      </footer>
    </div>
  )
}
