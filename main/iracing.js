// main/iracing.js
// ─────────────────────────────────────────────────────────────────────────────
// Lanza iracing-process.js como proceso hijo via child_process.fork().
// Un crash en el proceso hijo NO mata Electron.
// ─────────────────────────────────────────────────────────────────────────────

const { fork }     = require('child_process')
const EventEmitter = require('events')
const path         = require('path')

const USE_FAKE_DATA = false

class IracingConnector extends EventEmitter {
  constructor() {
    super()
    this._connected    = false
    this._telemetry    = null
    this._sessionInfo  = null
    this._child        = null
    this._fakeInterval = null
  }

  start() {
    if (USE_FAKE_DATA) {
      this._startFakeMode()
    } else {
      this._startChild()
    }
  }

  stop() {
    if (this._child)       this._child.send('stop')
    if (this._fakeInterval) clearInterval(this._fakeInterval)
  }

  isConnected()          { return this._connected }
  getTelemetrySnapshot() { return this._telemetry }
  getSessionInfo()       { return this._sessionInfo }

  _startChild() {
    const childPath = path.join(__dirname, 'iracing-process.js')

    this._child = fork(childPath, [], {
      // silent: false → el proceso hijo hereda stdout/stderr del padre
      // asi sus console.log aparecen en la misma terminal
      silent: false,
    })

    this._child.on('message', (msg) => {
      switch (msg.type) {
        case 'connected':
          this._connected = true
          console.log('[iracing] Conectado a iRacing')
          this.emit('connected')
          break

        case 'disconnected':
          this._connected = false
          this._telemetry = null
          console.log('[iracing] Desconectado de iRacing')
          this.emit('disconnected')
          break

        case 'telemetry':
          this._telemetry = msg.data
          break

        case 'sessionInfo':
          this._sessionInfo = msg.data
          break

        case 'error':
          console.log('[iracing-child]', msg.message)
          break
      }
    })

    this._child.on('exit', (code) => {
      console.log('[iracing] Proceso hijo termino con codigo:', code)
      this._connected = false
      this._telemetry = null
      // Si termino inesperadamente, lo reiniciamos en 2 segundos
      if (code !== 0) {
        setTimeout(() => this._startChild(), 2000)
      }
    })

    this._child.on('error', (err) => {
      console.error('[iracing] Error en proceso hijo:', err.message)
    })
  }

  _startFakeMode() {
    console.log('[iracing] MODO SIMULADO activo')
    let lap = 1, lapDist = 0, speed = 50, rpm = 3000, fuel = 30.0, sessionTime = 0

    setTimeout(() => {
      this._connected = true
      this._sessionInfo = {
        WeekendInfo: { TrackDisplayName: 'Spa-Francorchamps [SIMULADO]' },
        DriverInfo:  { Drivers: [{ CarScreenNameShort: 'Ferrari 296 GT3' }] },
        SessionInfo: { Sessions: [{ SessionType: 'Race' }] },
      }
      this.emit('connected')
    }, 1000)

    this._fakeInterval = setInterval(() => {
      if (!this._connected) return
      sessionTime += 1 / 60
      speed    = 100 + Math.sin(sessionTime * 0.3) * 80 + Math.random() * 5
      rpm      = 4000 + Math.sin(sessionTime * 0.5) * 3000 + Math.random() * 200
      fuel     = Math.max(0, fuel - 0.0003)
      lapDist += speed / 3600 / 7.004
      if (lapDist >= 1.0) { lapDist -= 1.0; lap++ }
      this._telemetry = {
        SessionTime: sessionTime, Lap: lap, LapDistPct: lapDist,
        Speed: speed / 3.6, RPM: rpm, Gear: Math.floor(rpm / 1500) + 1,
        Throttle: Math.max(0, Math.min(1, 0.5 + Math.sin(sessionTime * 0.5) * 0.5)),
        Brake:    Math.max(0, Math.min(1, 0.2 + Math.cos(sessionTime * 0.8) * 0.2)),
        Clutch: 1, SteeringWheelAngle: Math.sin(sessionTime * 0.4) * 0.3,
        LatAccel: Math.sin(sessionTime * 0.3) * 15, LonAccel: Math.cos(sessionTime * 0.5) * 10,
        VertAccel: 9.8, FuelLevel: fuel, FuelUsePerHour: 3.2,
        OnPitRoad: false, YawRate: 0, Pitch: 0, Roll: 0,
        TrackTempCrew: 28.5, AirTemp: 22.0,
      }
    }, 1000 / 60)
  }
}

module.exports = new IracingConnector()
