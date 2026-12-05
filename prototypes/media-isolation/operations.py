"""Prototype-only SQLite operation journal, shared by broker and watchdog.

Trusted metadata volume is never mounted in the unprivileged client/executor.
WAL + FULL synchronous transactions; terminal writes are compare-and-set.
"""
import json, os, sqlite3, time, uuid
from pathlib import Path
from contextlib import contextmanager

DB = '/state/operations.sqlite3'
TERMINAL = ('SUCCEEDED', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'ABANDONED', 'OWNERSHIP_MISMATCH')

def connect():
    db = sqlite3.connect(DB, timeout=3)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA synchronous=FULL')
    return db

def initialize():
    os.makedirs('/state', exist_ok=True)
    with connect() as db:
        db.execute('PRAGMA journal_mode=WAL')
        db.execute('''CREATE TABLE IF NOT EXISTS operations(
          id TEXT PRIMARY KEY, nonce TEXT UNIQUE NOT NULL, caller INTEGER NOT NULL,
          session TEXT NOT NULL, input_json TEXT NOT NULL, policy_json TEXT NOT NULL,
          created REAL NOT NULL, deadline REAL NOT NULL, heartbeat REAL NOT NULL,
          broker_id TEXT NOT NULL, container_name TEXT NOT NULL,
          container_id TEXT, state TEXT NOT NULL, cancelled INTEGER NOT NULL DEFAULT 0,
          outcome TEXT, output_json TEXT, response_json TEXT, cleanup INTEGER NOT NULL DEFAULT 0
        )''')
        db.execute('''CREATE TABLE IF NOT EXISTS events(
          sequence INTEGER PRIMARY KEY, operation_id TEXT, event TEXT NOT NULL, at REAL NOT NULL
        )''')

def event(db, operation, code):
    db.execute('INSERT INTO events(operation_id,event,at) VALUES(?,?,?)', (operation, code, time.time()))

def lookup(nonce):
    with connect() as db:
        row = db.execute('SELECT * FROM operations WHERE nonce=?', (nonce,)).fetchone()
        return dict(row) if row else None

def reserve(nonce, caller, session, digest, policy, broker_id):
    identity = uuid.uuid4().hex
    now = time.time()
    with connect() as db:
        db.execute('BEGIN IMMEDIATE')
        previous = db.execute('SELECT id FROM operations WHERE nonce=?', (nonce,)).fetchone()
        if previous:
            return None
        if db.execute('SELECT count(*) FROM operations').fetchone()[0] >= 128:
            raise RuntimeError('SESSION_EXHAUSTED')
        db.execute('''INSERT INTO operations(id,nonce,caller,session,input_json,policy_json,
          created,deadline,heartbeat,broker_id,container_name,state) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)''',
          (identity, nonce, caller, session, json.dumps({'sha256': digest, 'fixture': 'synthetic-wav', 'maxBytes': 65536}),
           json.dumps(policy), now, now+8, now, broker_id, 's2d-'+session+'-'+identity, 'RESERVED'))
        event(db, identity, 'RESERVED')
    return lookup(nonce)

def update(identity, **fields):
    allowed = {'container_id', 'state', 'heartbeat', 'cleanup'}
    assert fields and set(fields) <= allowed
    with connect() as db:
        result = db.execute('UPDATE operations SET '+','.join(k+'=?' for k in fields)+
          ' WHERE id=? AND state NOT IN ('+','.join('?' for _ in TERMINAL)+')',
          (*fields.values(), identity, *TERMINAL))
        return result.rowcount == 1

def cancel(nonce, caller):
    with connect() as db:
        db.execute('BEGIN IMMEDIATE')
        row = db.execute('SELECT * FROM operations WHERE nonce=? AND caller=?', (nonce, caller)).fetchone()
        if not row or row['state'] in TERMINAL:
            return False
        if row['cancelled']:
            return True
        db.execute('UPDATE operations SET cancelled=1 WHERE id=?', (row['id'],))
        event(db, row['id'], 'CANCEL_REQUESTED')
        return True

def finish(identity, state, outcome, response=None, output=None):
    assert state in TERMINAL
    with connect() as db:
        db.execute('BEGIN IMMEDIATE')
        current = db.execute('SELECT cancelled FROM operations WHERE id=?', (identity,)).fetchone()
        if state == 'SUCCEEDED' and current and current['cancelled']:
            state, outcome, response, output = 'CANCELLED', 'CANCELLED', {'error': 'CANCELLED', 'operationId': identity}, None
        result = db.execute('''UPDATE operations SET state=?,outcome=?,response_json=?,output_json=?
          WHERE id=? AND state NOT IN ('''+','.join('?' for _ in TERMINAL)+')',
          (state, outcome, json.dumps(response) if response is not None else None,
           json.dumps(output) if output is not None else None, identity, *TERMINAL))
        if result.rowcount:
            event(db, identity, outcome)
        return result.rowcount == 1

def mark_clean(identity):
    with connect() as db:
        db.execute('UPDATE operations SET cleanup=1 WHERE id=?', (identity,))

def pending():
    with connect() as db:
        return [dict(row) for row in db.execute('SELECT * FROM operations WHERE cleanup=0')]


class NativeJournal:
    """Production host extension of the prototype WAL/FULL/CAS journal.

    Separate tables; never changes the historical fixture journal/protocol.
    This records executor ownership, not user-visible ClipForge job state.
    """
    def __init__(self, path):
        self.path = str(path)
        with self.connection() as db:
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('CREATE TABLE IF NOT EXISTS native_operations(sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, request TEXT NOT NULL, policy TEXT NOT NULL, deadline REAL NOT NULL, heartbeat REAL NOT NULL, pid INTEGER NOT NULL, birth TEXT NOT NULL, state TEXT NOT NULL, cleaned INTEGER NOT NULL DEFAULT 0, output_sha256 TEXT, output_bytes INTEGER)')
            db.execute('CREATE TABLE IF NOT EXISTS native_watchdog(id INTEGER PRIMARY KEY CHECK(id=1), heartbeat REAL NOT NULL, boot TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS native_recovery(id TEXT PRIMARY KEY, phase TEXT NOT NULL, detail TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS native_executors(id TEXT PRIMARY KEY, identity TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS native_containers(id TEXT PRIMARY KEY, container TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS native_events(sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT, at REAL NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL)')

    @contextmanager
    def connection(self):
        db = sqlite3.connect(self.path, timeout=3)
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA synchronous=FULL')
        try:
            with db:
                yield db
        finally:
            db.close()

    def reserve(self, identity, request, policy, deadline, pid, birth, capacity):
        with self.connection() as db:
            db.execute('BEGIN IMMEDIATE')
            if db.execute('SELECT 1 FROM native_operations WHERE id=? OR state=? OR cleaned=0', (identity, 'RUNNING')).fetchone():
                raise RuntimeError('BUSY_OR_REPLAY')
            sequence = db.execute('SELECT coalesce(max(sequence),0)+1 FROM native_operations').fetchone()[0]
            if sequence > capacity:
                raise RuntimeError('PROJECT_RANGE_EXHAUSTED')
            db.execute('INSERT INTO native_operations(id,request,policy,deadline,heartbeat,pid,birth,state) VALUES(?,?,?,?,?,?,?,?)',
                       (identity, json.dumps(request, sort_keys=True), json.dumps(policy, sort_keys=True), deadline, time.monotonic(), pid, birth, 'RUNNING'))
        return self.get(identity)

    def get(self, identity):
        with self.connection() as db:
            row = db.execute('SELECT * FROM native_operations WHERE id=?', (identity,)).fetchone()
            return dict(row) if row else None

    def capacity_available(self, capacity):
        with self.connection() as db:
            return db.execute('SELECT coalesce(max(sequence),0) FROM native_operations').fetchone()[0] < capacity

    def pulse(self, identity):
        with self.connection() as db:
            return db.execute('UPDATE native_operations SET heartbeat=? WHERE id=? AND state=?', (time.monotonic(), identity, 'RUNNING')).rowcount == 1

    def finish(self, identity, state, output=None):
        assert state in ('SUCCEEDED', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'ABANDONED')
        with self.connection() as db:
            import hashlib
            digest = hashlib.sha256(output.encode()).hexdigest() if output is not None and state == 'SUCCEEDED' else None
            size = len(output.encode()) if digest else None
            return db.execute('UPDATE native_operations SET state=?,output_sha256=?,output_bytes=? WHERE id=? AND state=? AND (?<>? OR deadline>?)',
                              (state, digest, size, identity, 'RUNNING', state, 'SUCCEEDED', time.monotonic())).rowcount == 1

    def records(self):
        with self.connection() as db:
            return [dict(row) for row in db.execute('SELECT * FROM native_operations WHERE cleaned=0')]

    def cleaned(self, identity):
        with self.connection() as db:
            db.execute('UPDATE native_operations SET cleaned=1 WHERE id=? AND state<>?', (identity, 'RUNNING'))
            db.execute('DELETE FROM native_recovery WHERE id=? AND EXISTS(SELECT 1 FROM native_operations WHERE id=? AND cleaned=1)', (identity, identity))

    def quarantine(self, identity, phase, detail):
        # Keep cleaned=0 and the monotonically allocated project sequence. A
        # restart must reconcile this record, never silently allocate over it.
        with self.connection() as db:
            db.execute('UPDATE native_operations SET cleaned=0 WHERE id=?', (identity,))
            db.execute('INSERT INTO native_recovery VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET phase=excluded.phase,detail=excluded.detail',
                       (identity, phase, json.dumps(detail, sort_keys=True)))

    def recovery(self, identity):
        with self.connection() as db:
            row = db.execute('SELECT * FROM native_recovery WHERE id=?', (identity,)).fetchone()
            return dict(row) if row else None

    def recovery_record(self, identity):
        # A watchdog must not combine an older RUNNING inventory row with a
        # newer terminal cleanup lease and kill its healthy owner.
        with self.connection() as db:
            db.execute('BEGIN')
            record = db.execute('SELECT * FROM native_operations WHERE id=?', (identity,)).fetchone()
            recovery = db.execute('SELECT * FROM native_recovery WHERE id=?', (identity,)).fetchone()
            return (dict(record) if record else None, dict(recovery) if recovery else None)

    def invalidate_watchdog(self):
        with self.connection() as db:
            db.execute('UPDATE native_watchdog SET heartbeat=0')

    def container(self, identity, value=None):
        with self.connection() as db:
            row = db.execute('SELECT container FROM native_containers WHERE id=?', (identity,)).fetchone()
            if value is not None:
                if row and row[0] != value:
                    raise RuntimeError('EXECUTOR_OWNERSHIP_MISMATCH')
                db.execute('INSERT OR IGNORE INTO native_containers VALUES(?,?)', (identity, value))
                return value
            return row[0] if row else None

    def executor(self, identity, value=None):
        with self.connection() as db:
            if value is not None:
                db.execute('INSERT INTO native_executors VALUES(?,?) ON CONFLICT(id) DO UPDATE SET identity=excluded.identity',
                           (identity, json.dumps(value, sort_keys=True)))
            row = db.execute('SELECT identity FROM native_executors WHERE id=?', (identity,)).fetchone()
            return json.loads(row[0]) if row else None

    def event(self, identity, kind, detail):
        with self.connection() as db:
            db.execute('INSERT INTO native_events(id,at,kind,detail) VALUES(?,?,?,?)',
                       (identity, time.monotonic(), kind, json.dumps(detail, sort_keys=True)))
            db.execute('DELETE FROM native_events WHERE sequence <= (SELECT coalesce(max(sequence),0)-1024 FROM native_events)')

    def events(self, identity=None):
        with self.connection() as db:
            return [dict(row) for row in db.execute('SELECT * FROM native_events WHERE (? IS NULL OR id=?) ORDER BY sequence DESC LIMIT 64', (identity, identity))]

    def watchdog(self, pulse=False):
        boot_path = Path('/proc/sys/kernel/random/boot_id')
        boot = boot_path.read_text().strip() if boot_path.exists() else 'offline-test-host'
        with self.connection() as db:
            if pulse:
                db.execute('INSERT INTO native_watchdog VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET heartbeat=excluded.heartbeat,boot=excluded.boot', (time.monotonic(), boot))
            row = db.execute('SELECT heartbeat FROM native_watchdog WHERE id=1 AND boot=?', (boot,)).fetchone()
            return row[0] if row else 0
