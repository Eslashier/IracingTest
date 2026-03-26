// main/recorder.js
// ─────────────────────────────────────────────────────────────────────────────
// Gestiona la grabacion de telemetria.
//
// Responsabilidades:
//   1. Acumular muestras de telemetria en memoria (array)
//   2. Detectar cambios de vuelta y calcular estadisticas por vuelta
//   3. Al detener: guardar CSV y escribir en SQLite
//   4. Notificar al renderer cuando se completa una vuelta (via IPC)
// ─────────────────────────────────────────────────────────────────────────────

const fs      = require('fs')
const path    = require('path')
const { app } = require('electron')

const iracing  = require('./iracing')
const database = require('./database')
const config   = require('./config')

// Referencia a la ventana principal para enviar eventos al renderer.
// Se setea desde ipc-handlers.js.
let _mainWindow = null

// ── Estado interno ─────────────────────────────────────────────────────────
let _buffer      = []         // todas las muestras de la sesion actual
let _pendingLaps = []         // estadisticas de cada vuelta completada
let _interval    = null       // setInterval del muestreo
let _recording   = false

// Tracker de vuelta actual
let _lapTracker = {
  currentLap:    0,
  lapStartTime:  null,   // session_time_s al inicio de la vuelta
  fuelAtStart:   null,   // combustible al inicio de la vuelta
  samples:       [],     // muestras de esta vuelta (para calcular promedios)
}

// ID de sesion en SQLite (se obtiene al iniciar)
let _sessionDbId = null

// ── API publica ────────────────────────────────────────────────────────────
function setMainWindow(win) {
  _mainWindow = win
}

function isRecording() {
  return _recording
}

function start() {
  if (_recording) return

  const cfg = config.getConfig()

  // Limpiamos el estado de cualquier grabacion anterior
  _buffer      = []
  _pendingLaps = []
  _lapTracker  = { currentLap: 0, lapStartTime: null, fuelAtStart: null, samples: [] }

  // Creamos la sesion en SQLite ahora, antes de tener datos.
  // La completaremos (con duracion, vueltas, etc.) al terminar.
  const sessionInfo = iracing.getSessionInfo()
  console.log('[recorder] sessionInfo al iniciar:', JSON.stringify(sessionInfo)?.slice(0, 200))
  const track       = sessionInfo?.WeekendInfo?.TrackDisplayName || 'Desconocida'
  const car         = sessionInfo?.DriverInfo?.Drivers?.[0]?.CarScreenNameShort
                   || sessionInfo?.DriverInfo?.Drivers?.[0]?.CarPath
                   || 'Desconocido'
  const sessionType = sessionInfo?.SessionInfo?.Sessions?.[0]?.SessionType || 'Practice'

  _sessionDbId = database.insertSession({
    track,
    car,
    sessionType,
    startedAt: new Date().toISOString(),
  })

  // Calculamos el intervalo en ms segun la Hz configurada
  const intervalMs = Math.round(1000 / cfg.sampleRateHz)

  _recording = true
  _interval  = setInterval(_sample, intervalMs)

  console.log(`[recorder] Grabando a ${cfg.sampleRateHz}Hz (cada ${intervalMs}ms)`)
  _pushStatus('recording')
}

async function stop() {
  if (!_recording) return

  clearInterval(_interval)
  _interval  = null
  _recording = false

  console.log(`[recorder] Deteniendo. ${_buffer.length} muestras en memoria.`)

  // Guardamos CSV y actualizamos SQLite
  const csvPath = await _flush()

  _pushStatus('idle')
  return csvPath
}

// ── Muestreo ───────────────────────────────────────────────────────────────
function _sample() {
  const t = iracing.getTelemetrySnapshot()
  if (!t) return

  const row = {
    timestamp_ms:       Date.now(),
    session_time_s:     t.SessionTime        || 0,
    lap:                t.Lap                || 0,
    lap_dist_pct:       t.LapDistPct         || 0,
    speed_ms:           t.Speed              || 0,
    rpm:                t.RPM                || 0,
    gear:               t.Gear               || 0,
    throttle:           t.Throttle           || 0,
    brake:              t.Brake              || 0,
    clutch:             t.Clutch             || 0,
    steering_angle_rad: t.SteeringWheelAngle || 0,
    lat_accel:          t.LatAccel           || 0,
    lon_accel:          t.LonAccel           || 0,
    vert_accel:         t.VertAccel          || 0,
    fuel_level_l:       t.FuelLevel          || 0,
    fuel_use_per_hour:  t.FuelUsePerHour     || 0,
    on_pit_road:        t.OnPitRoad ? 1 : 0,
    yaw_rate:           t.YawRate            || 0,
    pitch:              t.Pitch              || 0,
    roll:               t.Roll               || 0,
    track_temp_c:       t.TrackTempCrew      || 0,
    air_temp_c:         t.AirTemp            || 0,
  }

  _buffer.push(row)
  _lapTracker.samples.push(row)

  // Inicializa el tracker en la primera muestra
  if (_lapTracker.currentLap === 0) {
    _lapTracker.currentLap   = row.lap
    _lapTracker.lapStartTime = row.session_time_s
    _lapTracker.fuelAtStart  = row.fuel_level_l
    return
  }

  // Detecta cambio de vuelta
  if (row.lap > _lapTracker.currentLap) {
    _onLapCompleted(row)
  }
}

function _onLapCompleted(currentRow) {
  const samples    = _lapTracker.samples
  const lapTimeMs  = Math.round((currentRow.session_time_s - _lapTracker.lapStartTime) * 1000)
  const maxSpeedMs = Math.max(...samples.map(s => s.speed_ms))
  const avgThrottle = samples.reduce((a, s) => a + s.throttle, 0) / samples.length
  const avgBrake    = samples.reduce((a, s) => a + s.brake, 0) / samples.length
  const fuelUsedL   = _lapTracker.fuelAtStart - currentRow.fuel_level_l

  const lap = {
    sessionId:   _sessionDbId,
    lapNumber:   _lapTracker.currentLap,
    lapTimeMs:   lapTimeMs > 0 ? lapTimeMs : null,
    isValid:     lapTimeMs > 10000,   // descarta vueltas de menos de 10s (probablemente invalidas)
    maxSpeedMs,
    avgThrottle,
    avgBrake,
    fuelUsedL:   fuelUsedL > 0 ? fuelUsedL : 0,
  }

  _pendingLaps.push(lap)

  // Notifica al renderer en tiempo real
  _pushLapCompleted({
    lapNumber:  lap.lapNumber,
    lapTimeMs:  lap.lapTimeMs,
    maxSpeedMs: lap.maxSpeedMs,
    fuelUsedL:  lap.fuelUsedL,
    isValid:    lap.isValid,
  })

  // Reinicia el tracker para la siguiente vuelta
  _lapTracker.currentLap   = currentRow.lap
  _lapTracker.lapStartTime = currentRow.session_time_s
  _lapTracker.fuelAtStart  = currentRow.fuel_level_l
  _lapTracker.samples      = [currentRow]
}

// ── Flush (guardar al terminar) ────────────────────────────────────────────
async function _flush() {
  if (!_buffer.length) return null

  const cfg     = config.getConfig()
  const now     = new Date()
  const dateStr = now.toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const fileName = `session_${dateStr}.csv`

  // Nos aseguramos de que la carpeta de salida exista
  fs.mkdirSync(cfg.csvOutputDir, { recursive: true })
  const csvPath = path.join(cfg.csvOutputDir, fileName)

  // Escribimos el CSV
  const headers = Object.keys(_buffer[0]).join(',')
  const rows    = _buffer.map(r => Object.values(r).join(','))
  fs.writeFileSync(csvPath, [headers, ...rows].join('\n'), 'utf-8')

  console.log(`[recorder] CSV guardado: ${csvPath}`)

  // Calculamos la mejor vuelta
  const validLaps = _pendingLaps.filter(l => l.isValid && l.lapTimeMs)
  const bestLapMs = validLaps.length
    ? Math.min(...validLaps.map(l => l.lapTimeMs))
    : null

  // Finalizamos la sesion en SQLite
  database.finalizeSession(_sessionDbId, {
    endedAt:   now.toISOString(),
    totalLaps: _pendingLaps.length,
    bestLapMs,
    csvPath,
  })

  // Guardamos todas las vueltas en SQLite
  for (const lap of _pendingLaps) {
    database.insertLap(lap)
  }

  console.log(`[recorder] Sesion ${_sessionDbId} finalizada. ${_pendingLaps.length} vueltas guardadas.`)

  // Limpiamos memoria
  _buffer      = []
  _pendingLaps = []

  return csvPath
}

// ── Helpers IPC ────────────────────────────────────────────────────────────
function _pushStatus(status) {
  _mainWindow?.webContents.send('status-update', { status })
}

function _pushLapCompleted(lap) {
  _mainWindow?.webContents.send('lap-completed', lap)
}

module.exports = { setMainWindow, start, stop, isRecording }
