// main/iracing-process.js
// ─────────────────────────────────────────────────────────────────────────────
// Corre como proceso hijo separado via child_process.fork().
// Completamente aislado de Electron — si crashea, no mata la app.
//
// Comunicacion con el proceso padre via process.send() / process.on('message')
// ─────────────────────────────────────────────────────────────────────────────

process.on('uncaughtException', (err) => {
  process.send({ type: 'error', message: 'uncaughtException: ' + err.message })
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
let lastSessionTick = -1

process.on('message', (msg) => {
  if (msg === 'stop') {
    running = false
    try { sdk?.stopSDK() } catch {}
    process.exit(0)
  }
})

function pollLoop() {
  if (!running) return

  if (!connected) {
    setTimeout(pollLoop, 2000)
    return
  }

  try {
    const hasData = sdk.waitForData(16)

    if (hasData) {
      const all = sdk.getTelemetry()
      const snap = {}
      for (const name of TELEM_VARS) {
        const entry = all ? all[name] : undefined
        // getTelemetry() retorna TelemetryVariable objects con .value
        snap[name] = entry !== undefined && entry !== null
          ? (entry.value !== undefined ? entry.value : entry)
          : null
      }
      process.send({ type: 'telemetry', data: snap })

      // SessionInfo cambia poco — la enviamos solo cuando cambia el tick de sesion
      try {
        const sessionTick = snap.SessionTick || 0
        if (Math.floor(sessionTick / 60) !== lastSessionTick) {
          lastSessionTick = Math.floor(sessionTick / 60)
          const session = sdk.getSessionData()
          if (session) {
            process.send({
              type: 'sessionInfo',
              data: {
                WeekendInfo: session.WeekendInfo || {},
                DriverInfo:  session.DriverInfo  || {},
                SessionInfo: session.SessionInfo || {},
              },
            })
          }
        }
      } catch {}
    }
  } catch (err) {
    connected = false
    try { sdk?.stopSDK() } catch {}
    sdk = null
    process.send({ type: 'disconnected' })
    waitForSim()
    return
  }

  setTimeout(pollLoop, 0)
}

async function waitForSim() {
  while (running) {
    try {
      const simRunning = await IRacingSDK.IsSimRunning()

      if (simRunning && !connected) {
        sdk = new IRacingSDK({ useTelemVariableCache: true })
        const started = sdk.startSDK()

        if (!started) {
          process.send({ type: 'error', message: 'SDK no pudo conectar, reintentando...' })
          try { sdk.stopSDK() } catch {}
          sdk = null
          await sleep(2000)
          continue
        }

        await sleep(500)

        connected = true
        process.send({ type: 'connected' })

        // Enviamos sessionInfo de inmediato para que recorder.js tenga pista y auto
        try {
          const session = sdk.getSessionData()
          if (session) {
            process.send({
              type: 'sessionInfo',
              data: {
                WeekendInfo: session.WeekendInfo || {},
                DriverInfo:  session.DriverInfo  || {},
                SessionInfo: session.SessionInfo || {},
              },
            })
          }
        } catch {}

        pollLoop()
        return
      }
    } catch (err) {
      process.send({ type: 'error', message: 'waitForSim: ' + err.message })
    }

    await sleep(2000)
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

waitForSim()
