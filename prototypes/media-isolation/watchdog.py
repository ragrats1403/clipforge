"""Separate Docker-supervised local watchdog; no broker RPC or public endpoint.

Same privileged trust tier as broker. Exact durable record AND container ownership
are required; labels alone never authorize destroying a container.
"""
import json, os, re, subprocess, time
import operations as journal

SESSION = os.environ['PROTOTYPE_SESSION']
IMAGE = os.environ['EXECUTOR_IMAGE']
assert re.fullmatch('[0-9a-f]{16}', SESSION)
assert re.fullmatch('sha256:[0-9a-f]{64}', IMAGE)
LABEL = 'clipforge.s2d.session='+SESSION

def docker(*args):
    result = subprocess.run(['docker', *args], capture_output=True, timeout=3)
    if result.returncode:
        return None
    return result.stdout.decode()

def inspect(identity):
    value = docker('inspect', identity)
    return json.loads(value)[0] if value else None

def owned(record, container):
    if not container:
        return False
    labels = container['Config'].get('Labels') or {}
    return (container['Name'] == '/'+record['container_name'] and
            container['Image'] == IMAGE and
            labels.get('clipforge.s2d.session') == SESSION and
            labels.get('clipforge.s2d.operation') == record['id'] and
            (not record['container_id'] or container['Id'] == record['container_id']))

def reconcile():
    for record in journal.pending():
        if record['session'] != SESSION or not re.fullmatch('[0-9a-f]{32}', record['id']):
            continue
        if record['container_name'] != 's2d-'+SESSION+'-'+record['id']:
            journal.finish(record['id'], 'OWNERSHIP_MISMATCH', 'INVALID_RECORD')
            journal.mark_clean(record['id'])
            continue
        container = inspect(record['container_id'] or record['container_name'])
        if container and not owned(record, container):
            journal.finish(record['id'], 'OWNERSHIP_MISMATCH', 'OWNERSHIP_MISMATCH')
            journal.mark_clean(record['id'])
            continue
        broker = inspect(record['broker_id'])
        broker_alive = bool(broker and broker['State']['Running'])
        now = time.time()
        reason = ('CANCELLED' if record['cancelled'] else
                  'TIMED_OUT' if now >= record['deadline'] else
                  'ABANDONED' if not broker_alive or now-record['heartbeat'] > 2.5 else None)
        if record['state'] not in journal.TERMINAL and not reason:
            if not container and record['state'] == 'RUNNING':
                reason = 'EXECUTOR_DISAPPEARED'
            else:
                continue
        if reason:
            terminal = reason if reason in journal.TERMINAL else 'FAILED'
            journal.finish(record['id'], terminal, reason)
        if container:
            if docker('rm', '-f', container['Id']) is None:
                continue
        # Helper ownership also requires exact name, image and operation labels.
        helper = inspect(record['container_name']+'-seal')
        if helper:
            labels = helper['Config'].get('Labels') or {}
            if helper['Image'] != IMAGE or labels.get('clipforge.s2d.operation') != record['id'] or labels.get('clipforge.s2d.session') != SESSION:
                continue
            if docker('rm', '-f', helper['Id']) is None:
                continue
        volume_name = record['container_name']+'-input'
        data = docker('volume', 'inspect', volume_name)
        if data:
            volume = json.loads(data)[0]
            labels = volume.get('Labels') or {}
            if labels.get('clipforge.s2d.session') != SESSION or labels.get('clipforge.s2d.operation') != record['id']:
                continue
            if docker('volume', 'rm', volume_name) is None:
                continue
        journal.mark_clean(record['id'])
        print(json.dumps({'operation': record['id'], 'event': reason or 'TERMINAL_CLEANUP'}), flush=True)

journal.initialize()
print('WATCHDOG_READY', flush=True)
while True:
    try:
        reconcile()
    except (OSError, ValueError, subprocess.SubprocessError):
        print('WATCHDOG_CONTROL_ERROR', flush=True)
    time.sleep(.2)
