// renderer/app.js
// ─────────────────────────────────────────────────────────────────────────────
// RENDERER PROCESS — logica de la UI.
//
// Este archivo corre en el browser (Chromium). No tiene acceso a Node.js.
// Toda comunicacion con el Main Process se hace a traves de window.electronAPI
// que definimos en preload.js.
//
// Regla: este archivo solo maneja el DOM y llama a electronAPI.
// Nunca escribe archivos, nunca toca SQLite, nunca accede a iRacing directamente.
// ─────────────────────────────────────────────────────────────────────────────

// ── Estado local de la UI ────────────────────────────────────────────────────
let isRecording = false

// ── Referencias al DOM ───────────────────────────────────────────────────────
const statusDot  = document.getElementById('statusDot')
const statusText = document.getElementById('statusText')
const btnRecord  = document.getElementById('btnRecord')

// ── Navegacion entre tabs ────────────────────────────────────────────────────
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    // Desactiva todos los tabs
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'))
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'))

    // Activa el tab clickeado
    btn.classList.add('active')
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active')

    // Si navegamos a sesiones, las recargamos
    if (btn.dataset.tab === 'sessions') loadSessions()
  })
})

// ── Boton de grabacion ────────────────────────────────────────────────────────
btnRecord.addEventListener('click', async () => {
  if (!isRecording) {
    await window.electronAPI.startRecording()
  } else {
    await window.electronAPI.stopRecording()
  }
})

// ── Eventos PUSH desde el Main Process ───────────────────────────────────────
// El Main nos notifica cuando cambia el estado de conexion / grabacion.
window.electronAPI.onStatusUpdate((data) => {
  // data = { status: 'connected' | 'disconnected' | 'recording' | 'idle' }
  updateStatusUI(data.status)
})

// El Main envia telemetria en vivo a ~10Hz para las tarjetas del dashboard.
window.electronAPI.onTelemetryLive((t) => {
  document.getElementById('statLap').textContent   = t.lap
  document.getElementById('statSpeed').textContent = `${t.speed.toFixed(0)} km/h`
  document.getElementById('statRpm').textContent   = t.rpm.toLocaleString()
  document.getElementById('statFuel').textContent  = `${t.fuel} L`
})

// El Main nos notifica cuando se completa una vuelta durante la grabacion.
window.electronAPI.onLapCompleted((lap) => {
  // lap = { lapNumber, lapTimeMs, maxSpeedMs, fuelUsedL, isValid }
  appendLapRow(lap)
})

// ── Funciones de UI ───────────────────────────────────────────────────────────
function updateStatusUI(status) {
  // Limpia clases anteriores del dot
  statusDot.className = 'status-dot'

  switch (status) {
    case 'connected':
      statusDot.classList.add('connected')
      statusText.textContent = 'Conectado a iRacing'
      btnRecord.disabled = false
      btnRecord.textContent = 'Iniciar grabacion'
      btnRecord.className = 'btn btn-primary'
      isRecording = false
      break

    case 'recording':
      statusDot.classList.add('recording')
      statusText.textContent = 'Grabando...'
      btnRecord.disabled = false
      btnRecord.textContent = 'Detener grabacion'
      btnRecord.className = 'btn btn-danger'
      isRecording = true
      break

    case 'idle':
      statusDot.classList.add('connected')
      statusText.textContent = 'Conectado (no grabando)'
      btnRecord.disabled = false
      btnRecord.textContent = 'Iniciar grabacion'
      btnRecord.className = 'btn btn-primary'
      isRecording = false
      break

    case 'disconnected':
    default:
      statusDot.classList.add('disconnected')
      statusText.textContent = 'Desconectado'
      btnRecord.disabled = true
      btnRecord.textContent = 'Iniciar grabacion'
      btnRecord.className = 'btn btn-primary'
      isRecording = false
      break
  }
}

// Agrega una fila a la tabla de vueltas en tiempo real
function appendLapRow(lap) {
  const tbody = document.getElementById('lapsLiveBody')

  // Limpia el mensaje "Sin datos aun" la primera vez
  if (tbody.querySelector('.empty-row')) {
    tbody.innerHTML = ''
  }

  const lapTimeStr = lap.lapTimeMs ? formatLapTime(lap.lapTimeMs) : 'Incompleta'
  const speedStr   = lap.maxSpeedMs ? `${(lap.maxSpeedMs * 3.6).toFixed(0)} km/h` : '—'
  const fuelStr    = lap.fuelUsedL  ? `${lap.fuelUsedL.toFixed(2)} L` : '—'
  const validStr   = lap.isValid ? '✓' : '✗'

  const tr = document.createElement('tr')
  tr.innerHTML = `
    <td>${lap.lapNumber}</td>
    <td>${lapTimeStr}</td>
    <td>${speedStr}</td>
    <td>${fuelStr}</td>
    <td style="color: ${lap.isValid ? 'var(--success)' : 'var(--danger)'}">${validStr}</td>
  `
  tbody.appendChild(tr)
}

// Carga y muestra las sesiones guardadas desde SQLite
async function loadSessions() {
  const sessions = await window.electronAPI.getSessions()
  const tbody = document.getElementById('sessionsBody')

  if (!sessions.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-row">Sin sesiones guardadas</td></tr>'
    return
  }

  tbody.innerHTML = sessions.map(s => `
    <tr data-id="${s.id}">
      <td>${new Date(s.started_at).toLocaleString('es')}</td>
      <td>${s.track}</td>
      <td>${s.car}</td>
      <td>${s.session_type}</td>
      <td>${s.total_laps}</td>
      <td>${s.best_lap_ms ? formatLapTime(s.best_lap_ms) : '—'}</td>
    </tr>
  `).join('')
}

// ── Config ────────────────────────────────────────────────────────────────────
async function loadConfig() {
  const config = await window.electronAPI.getConfig()
  document.getElementById('inputHz').value       = config.sampleRateHz
  document.getElementById('inputDir').value      = config.csvOutputDir
  document.getElementById('inputAutoStart').checked = config.autoStartOnConnect
  document.getElementById('inputAutoStop').checked  = config.autoStopOnSessionEnd
}

document.getElementById('configForm').addEventListener('submit', async (e) => {
  e.preventDefault()
  await window.electronAPI.setConfig({
    sampleRateHz:        parseInt(document.getElementById('inputHz').value),
    csvOutputDir:        document.getElementById('inputDir').value,
    autoStartOnConnect:  document.getElementById('inputAutoStart').checked,
    autoStopOnSessionEnd: document.getElementById('inputAutoStop').checked,
  })
  const feedback = document.getElementById('configSaved')
  feedback.textContent = 'Guardado correctamente'
  setTimeout(() => { feedback.textContent = '' }, 2000)
})

// ── Helpers ───────────────────────────────────────────────────────────────────
// Convierte milisegundos a formato de tiempo de vuelta: M:SS.mmm
function formatLapTime(ms) {
  const minutes = Math.floor(ms / 60000)
  const seconds = Math.floor((ms % 60000) / 1000)
  const millis  = ms % 1000
  return `${minutes}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`
}

// ── Inicializacion ────────────────────────────────────────────────────────────
// Cuando el DOM esta listo, cargamos la configuracion guardada.
loadConfig()
