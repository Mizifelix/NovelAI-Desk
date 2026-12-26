// Store vector strokes, not 30 full-screen RGBA copies. Older strokes are baked once.
export function installBrush(canvas) {
  const ctx = canvas.getContext('2d')
  const base = document.createElement('canvas')
  const under = base.getContext('2d')
  const brush = document.querySelector('#brush')
  const eraser = document.querySelector('#eraser')
  const undo = document.querySelector('#undo')
  const redo = document.querySelector('#redo')
  const clear = document.querySelector('#clear')
  const size = document.querySelector('#brushSize')
  const past = [], future = []
  let drawing
  const mode = erase => {
    brush.classList.toggle('active', !erase)
    eraser.classList.toggle('active', erase)
  }
  brush.onclick = () => mode(false)
  eraser.onclick = () => mode(true)

  function line(context, stroke, from = 0) {
    if (stroke.clear) return context.clearRect(0, 0, canvas.width, canvas.height)
    const { points, width, erase } = stroke
    context.globalCompositeOperation = erase ? 'destination-out' : 'source-over'
    context.lineWidth = width
    context.lineCap = context.lineJoin = 'round'
    context.strokeStyle = '#ff5475'
    context.beginPath()
    context.moveTo(...points[from])
    for (let i = from; i < points.length; i++) context.lineTo(...points[i])
    context.stroke()
  }
  function refresh() {
    undo.disabled = !past.length
    redo.disabled = !future.length
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.globalCompositeOperation = 'source-over'
    ctx.drawImage(base, 0, 0)
    for (const step of past) line(ctx, step)
  }
  function record(step) {
    past.push(step)
    if (past.length > 30) line(under, past.shift())
    future.length = 0
    refresh()
  }
  undo.onclick = () => { future.push(past.pop()); refresh() }
  redo.onclick = () => { past.push(future.pop()); refresh() }
  clear.onclick = () => record({ clear:true })

  const point = e => {
    const r = canvas.getBoundingClientRect()
    return [(e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height]
  }
  canvas.onpointerdown = e => {
    if (!e.isPrimary) return
    canvas.setPointerCapture(e.pointerId)
    drawing = {
      points: [point(e)], erase: eraser.classList.contains('active'),
      width: size.value * canvas.width / canvas.getBoundingClientRect().width
    }
    line(ctx, drawing)
  }
  canvas.onpointermove = e => {
    if (!drawing || !e.isPrimary) return
    drawing.points.push(point(e))
    line(ctx, drawing, drawing.points.length - 2)
  }
  canvas.onlostpointercapture = e => {
    if (!drawing || !e.isPrimary) return
    record(drawing)
    drawing = null
  }
  return (width, height) => {
    const scale = Math.min(1, 2048 / Math.max(width, height))
    canvas.width = base.width = Math.max(1, Math.round(width * scale))
    canvas.height = base.height = Math.max(1, Math.round(height * scale))
    past.length = future.length = 0
    refresh()
  }
}
