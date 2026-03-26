// main/iracing-worker.js
const { parentPort } = require('worker_threads')

process.on('uncaughtException', (err) => {
  parentPort.postMessage({ type: 'error', message: 'uncaughtException: ' + err.message })
  process.exit(1)
})

process.on('unhandledRejection', (err) => {
  parentPort.postMessage({ type: 'error', message: 'unhandledRejection: ' + String(err) })
  process.exit(1)
})

const { IRacingSDK } = require('irsdk-node')

const TELEM_VARS = [
  'SessionTime', 'Lap', 'LapDistPct',
  'Speed', 'RPM', 'Gear',
  'Throttle', 'Brake', 'Clutch', 'SteeringWheelAngle',
  'LatAccel', 'LonAccel', 'VertAccel',
  'FuelLevel', 'FuelUsePerHour',
  'OnPitRoad', 'YawRate', 'Pitch', 'Roll',
  'TrackTempCrew', 'AirTemp',
]

let sdk            = null
let connected      = false
let running        = true
let lastSessionVer = -1

parentPort.on('message', (msg) => {
  if (msg === 'stop') {
    running = false
    try { sdk?.stopSDK() } catch {}
    process.exit(0)
  }
})

// ── Polling loop ────────────────────────────────────────────────────────────
// Usa setTimeout recursivo a 16ms — controlado y no agresivo.
function pollLoop() {
  if (!running) return

  if (!connected) {
    setTimeout(pollLoop, 2000)
    return
  }

  try {
    const hasData = sdk.waitForData(16)

    if (hasData) {
      // Telemetria — JSON.parse/stringify garantiza que solo viajan datos planos
      const snap = {}
      for (const name of TELEM_VARS) {
        const v = sdk.getTelemetryVariable(name)
        snap[name] = v ? v.value : null
      }
      try {
        parentPort.postMessage({ type: 'telemetry', data: JSON.parse(JSON.stringify(snap)) })
      } catch (serErr) {
        parentPort.postMessage({ type: 'error', message: 'Error serializando telemetria: ' + serErr.message })
      }
    }
  } catch (err) {
    // iRacing se cerro
    connected = false
    try { sdk?.stopSDK() } catch {}
    sdk = null
    parentPort.postMessage({ type: 'disconnected' })
  }

  setTimeout(pollLoop, 16)
}

// ── Esperar que iRacing arranque ────────────────────────────────────────────
async function waitForSim() {
  while (running) {
    try {
      const simRunning = await IRacingSDK.IsSimRunning()

      if (simRunning && !connected) {
        sdk = new IRacingSDK({ useTelemVariableCache: true })
        sdk.startSDK()

        // Esperamos 500ms a que el SDK inicialice completamente
        await sleep(500)

        connected = true
        parentPort.postMessage({ type: 'connected' })
        console.log('[iracing-worker] Conectado. Esperando sesion activa...')
        pollLoop()
        return
      }
    } catch (err) {
      parentPort.postMessage({ type: 'error', message: 'waitForSim: ' + err.message })
    }

    await sleep(2000)
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

waitForSim()
