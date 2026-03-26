// main/database.js
// ─────────────────────────────────────────────────────────────────────────────
// Gestiona la base de datos SQLite con better-sqlite3.
//
// better-sqlite3 es SINCRONO — a diferencia de la mayoria de libs de Node.js.
// Esto es perfecto para Electron porque el Main Process puede bloquearse
// sin afectar la UI (que corre en el Renderer Process separado).
//
// El archivo .db se guarda junto con config.json en userData.
// ─────────────────────────────────────────────────────────────────────────────

const Database = require('better-sqlite3')
const { app }  = require('electron')
const path     = require('path')
const fs       = require('fs')

const DB_PATH = path.join(app.getPath('userData'), 'telemetry.db')

let db = null

function init() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true })

  // Abre (o crea si no existe) el archivo SQLite
  db = new Database(DB_PATH)

  // WAL mode: mejora el rendimiento para escrituras frecuentes
  db.pragma('journal_mode = WAL')

  // Creamos las tablas si no existen todavia
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      track             TEXT NOT NULL,
      car               TEXT NOT NULL,
      session_type      TEXT NOT NULL,
      started_at        TEXT NOT NULL,
      ended_at          TEXT,
      total_laps        INTEGER DEFAULT 0,
      best_lap_ms       INTEGER,
      csv_path          TEXT,
      iracing_session_id TEXT
    );

    CREATE TABLE IF NOT EXISTS laps (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id   INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      lap_number   INTEGER NOT NULL,
      lap_time_ms  INTEGER,
      is_valid     INTEGER NOT NULL DEFAULT 1,
      max_speed_ms REAL,
      avg_throttle REAL,
      avg_brake    REAL,
      fuel_used_l  REAL
    );

    CREATE INDEX IF NOT EXISTS idx_laps_session ON laps(session_id);
  `)

  console.log('[database] SQLite inicializado en:', DB_PATH)
}

// ── Sesiones ──────────────────────────────────────────────────────────────────

function insertSession(data) {
  // data = { track, car, sessionType, startedAt, iracingSessionId }
  const stmt = db.prepare(`
    INSERT INTO sessions (track, car, session_type, started_at, iracing_session_id)
    VALUES (@track, @car, @sessionType, @startedAt, @iracingSessionId)
  `)
  const result = stmt.run({
    track:             data.track             || 'Desconocida',
    car:               data.car               || 'Desconocido',
    sessionType:       data.sessionType       || 'Practice',
    startedAt:         data.startedAt         || new Date().toISOString(),
    iracingSessionId:  data.iracingSessionId  || null,
  })
  return result.lastInsertRowid
}

function finalizeSession(sessionId, data) {
  // data = { endedAt, totalLaps, bestLapMs, csvPath }
  db.prepare(`
    UPDATE sessions
    SET ended_at = @endedAt, total_laps = @totalLaps,
        best_lap_ms = @bestLapMs, csv_path = @csvPath
    WHERE id = @sessionId
  `).run({ ...data, sessionId })
}

function getSessions() {
  return db.prepare(`
    SELECT * FROM sessions ORDER BY started_at DESC
  `).all()
}

// ── Vueltas ───────────────────────────────────────────────────────────────────

function insertLap(data) {
  const num = (v) => (typeof v === 'number' && isFinite(v)) ? v : null
  db.prepare(`
    INSERT INTO laps (session_id, lap_number, lap_time_ms, is_valid, max_speed_ms, avg_throttle, avg_brake, fuel_used_l)
    VALUES (@sessionId, @lapNumber, @lapTimeMs, @isValid, @maxSpeedMs, @avgThrottle, @avgBrake, @fuelUsedL)
  `).run({
    sessionId:   num(data.sessionId)   ?? data.sessionId,
    lapNumber:   num(data.lapNumber)   ?? 0,
    lapTimeMs:   num(data.lapTimeMs),
    isValid:     data.isValid ? 1 : 0,
    maxSpeedMs:  num(data.maxSpeedMs),
    avgThrottle: num(data.avgThrottle),
    avgBrake:    num(data.avgBrake),
    fuelUsedL:   num(data.fuelUsedL),
  })
}

function getLapsForSession(sessionId) {
  return db.prepare(`
    SELECT * FROM laps WHERE session_id = ? ORDER BY lap_number ASC
  `).all(sessionId)
}

module.exports = { init, insertSession, finalizeSession, getSessions, insertLap, getLapsForSession }
