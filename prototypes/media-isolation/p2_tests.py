"""Trusted local adversarial driver. Record fixtures never touch application DBs."""
import concurrent.futures, hashlib, json, subprocess, time, uuid

def run_tests(h):
    docker, client = h['docker'], h['client']
    report, session, image = h['REPORT'], h['SESSION'], h['IMAGE']
    broker, watchdog = h['BROKER'], h['WATCHDOG']
    sha, label = h['SHA'], h['LABEL']

    def state(code):
        return json.loads(docker('exec', '-w', '/opt/prototype', watchdog, 'python3', '-c',
            'import operations as j,json,time;'+code).stdout)

    def rows(nonce):
        return state('print(json.dumps(j.lookup('+repr(nonce)+')))')

    def rpc(request, user='10001:10001'):
        script = "import socket;s=socket.socket(socket.AF_UNIX);s.settimeout(20);s.connect('/run/broker/control.sock');s.sendall("+repr((json.dumps(request)+'\n').encode())+");print(s.recv(65536).decode())"
        result = client(script, user)
        assert result.returncode == 0, result.stderr.decode()[:200]
        return json.loads(result.stdout)

    def req(operation='wait'):
        return {'operation': operation, 'nonce': uuid.uuid4().hex, 'sha256': sha}

    def wait_for(action, seconds=10):
        end = time.monotonic()+seconds
        while time.monotonic() < end:
            result = action()
            if result:
                return result
            time.sleep(.1)
        raise AssertionError('observable condition deadline')

    def running(nonce):
        record = rows(nonce)
        if not record or not record['container_id']:
            return False
        value = docker('inspect', record['container_id'], check=False)
        return record if value.returncode == 0 and json.loads(value.stdout)[0]['State']['Running'] else False

    def check(name, action):
        start = time.monotonic()
        try:
            evidence = action()
            report['tests'].append({'name': name, 'status': 'PASS', 'seconds': time.monotonic()-start,
                                    'evidence': evidence})
        except Exception as error:
            report['tests'].append({'name': name, 'status': 'FAIL', 'error': str(error)[:300]})
            raise  # cleanup the owned session rather than cascade security tests

    def durable_replay():
        request = req('probe')
        response = rpc(request)
        assert response.get('error') is None, response
        record = rows(request['nonce'])
        assert record['caller'] == 10001 and record['state'] == 'SUCCEEDED'
        output = json.loads(record['output_json'])
        assert output['sha256'] == hashlib.sha256(json.dumps(response['result'], sort_keys=True).encode()).hexdigest()
        assert record['deadline'] > record['created'] and record['container_id']
        docker('kill', broker); docker('rm', broker); h['start_broker']()
        assert rpc(request)['error'] == 'REPLAY'
        assert rows(request['nonce'])['id'] == record['id']
        return {'operationId': record['id'], 'terminal': record['state'], 'outputIdentityVerified': True}
    check('durable_identity_output_and_duplicate_across_broker_restart', durable_replay)

    def concurrent_duplicate():
        request = req('probe')
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            results = list(pool.map(lambda _: rpc(request), range(2)))
        assert sum(result.get('error') is None for result in results) == 1, results
        assert any(result.get('error') in ('BUSY','REPLAY') for result in results)
        record = rows(request['nonce'])
        count = state("d=j.connect();print(json.dumps(d.execute('SELECT count(*) FROM operations WHERE nonce=?',("+repr(request['nonce'])+",)).fetchone()[0]))")
        assert count == 1 and record['state'] == 'SUCCEEDED'
        return {'records': count, 'outcomes': [result.get('error') for result in results]}
    check('concurrent_duplicate_submission_creates_one_operation', concurrent_duplicate)

    def concurrent_cancel():
        request = req()
        with concurrent.futures.ThreadPoolExecutor(5) as pool:
            pending = pool.submit(rpc, request)
            wait_for(lambda: running(request['nonce']))
            denied = rpc({'action': 'cancel', 'nonce': request['nonce']}, '0:0')
            assert denied['error'] == 'UNAUTHORIZED'
            assert not rows(request['nonce'])['cancelled']
            futures = [pool.submit(rpc, {'action': 'cancel', 'nonce': request['nonce']}) for _ in range(3)]
            outcomes = [f.result(timeout=15) for f in futures]
            assert any(result.get('cancelled') for result in outcomes), outcomes
            response = pending.result(timeout=15)
            assert response.get('error') == 'CANCELLED', response
        record = rows(request['nonce'])
        assert record['cancelled'] and record['state'] == 'CANCELLED' and not record['output_json']
        return {'operationId': record['id'], 'unauthorizedDenied': True, 'terminal': record['state']}
    check('unauthorized_and_concurrent_cancellation_transactionality', concurrent_cancel)

    def restart_watchdog():
        docker('kill', watchdog); docker('rm', watchdog)
        request = req()
        with concurrent.futures.ThreadPoolExecutor(1) as pool:
            pending = pool.submit(rpc, request)
            # Watchdog absent, inspect record through the broker itself.
            script = 'import operations as j,json;print(json.dumps(j.lookup('+repr(request['nonce'])+')))'
            def active():
                value = json.loads(docker('exec', '-w', '/opt/prototype', broker, 'python3', '-c', script).stdout)
                return value if value and value['state']=='RUNNING' else False
            record = wait_for(active)
            docker('kill', broker)
            try:
                pending.result(timeout=10)
            except (AssertionError, json.JSONDecodeError):
                pass
            docker('rm', broker)
            h['start_watchdog']()
            wait_for(lambda: rows(request['nonce'])['cleanup'] == 1)
            recovered = rows(request['nonce'])
            assert recovered['state'] in ('ABANDONED','TIMED_OUT')
            assert docker('inspect', record['container_id'], check=False).returncode != 0
            h['start_broker']()
            return {'operationId': record['id'], 'state': recovered['state']}
    check('watchdog_restart_reconciles_broker_death_without_broker_restart', restart_watchdog)

    def disappearance():
        request = req()
        with concurrent.futures.ThreadPoolExecutor(1) as pool:
            pending = pool.submit(rpc, request)
            record = wait_for(lambda: running(request['nonce']))
            docker('rm', '-f', record['container_id'])
            response = pending.result(timeout=15)
            assert response.get('error'), response
        wait_for(lambda: rows(request['nonce'])['state'] in ('FAILED','ABANDONED'))
        assert not rows(request['nonce'])['output_json']
        return {'terminal': rows(request['nonce'])['state']}
    check('executor_disappearance_cannot_report_success', disappearance)

    def incomplete():
        nonce = uuid.uuid4().hex
        state("r=j.reserve("+repr(nonce)+",10001,"+repr(session)+","+repr(sha)+",{},'0'*64);print(json.dumps(r))")
        record = wait_for(lambda: (r if (r:=rows(nonce)) and r['cleanup'] else False))
        assert record['state'] == 'ABANDONED' and not record['output_json']
        return {'reservedOnlyRecovery': record['state']}
    check('incomplete_reserved_record_recovery', incomplete)

    def ownership():
        nonce = uuid.uuid4().hex
        foreign_name = 's2d-unrelated-fixture-'+uuid.uuid4().hex[:12]
        cid = docker('run', '-d', '--name', foreign_name, '--label', label,
          '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--user', '10001:10001',
          '--memory', '32m', '--pids-limit', '8', '--entrypoint', 'sleep', image, '20').stdout.decode().strip()
        try:
            code = "r=j.reserve("+repr(nonce)+",10001,"+repr(session)+","+repr(sha)+",{},'0'*64);j.update(r['id'],container_id="+repr(cid)+",state='RUNNING');print(json.dumps(r))"
            state(code)
            record = wait_for(lambda: (r if (r:=rows(nonce)) and r['cleanup'] else False))
            assert record['state'] == 'OWNERSHIP_MISMATCH'
            assert json.loads(docker('inspect', cid).stdout)[0]['State']['Running']
            return {'unrelatedContainerPreserved': True, 'outcome': record['state']}
        finally:
            docker('rm', '-f', cid)
    check('record_container_ownership_mismatch_never_kills_unrelated_fixture', ownership)

    def absolute_deadline():
        # Trusted record fixture prevents the broker's own 4s timer from masking
        # the watchdog's independent absolute 8s deadline. No media work runs.
        nonce = uuid.uuid4().hex
        broker_id = json.loads(docker('inspect', broker).stdout)[0]['Id']
        code = "r=j.reserve("+repr(nonce)+",10001,"+repr(session)+","+repr(sha)+",{},"+repr(broker_id)+");print(json.dumps(r))"
        record = state(code)
        cid = docker('run', '-d', '--name', record['container_name'], '--label', label,
          '--label', 'clipforge.s2d.operation='+record['id'], '--network', 'none',
          '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
          '--memory', '96m', '--memory-swap', '96m', '--pids-limit', '16', '--cpus', '.5',
          '--user', '10001:10001', image, 'wait').stdout.decode().strip()
        state("j.update("+repr(record['id'])+",container_id="+repr(cid)+",state='RUNNING',heartbeat=time.time()+15);print('true')")
        terminal = wait_for(lambda: (r if (r:=rows(nonce)) and r['cleanup'] else False), 12)
        assert terminal['state'] == 'TIMED_OUT'
        assert docker('inspect', cid, check=False).returncode != 0
        return {'absoluteBudgetSeconds': record['deadline']-record['created'],
                'observedSeconds': time.time()-record['created'], 'terminal': terminal['state']}
    check('independent_absolute_deadline_enforced', absolute_deadline)

    def stall():
        request = req()
        with concurrent.futures.ThreadPoolExecutor(1) as pool:
            pending = pool.submit(rpc, request)
            record = wait_for(lambda: running(request['nonce']))
            docker('pause', broker)
            try:
                terminal = wait_for(lambda: (r if (r:=rows(request['nonce'])) and r['cleanup'] else False), 7)
                assert terminal['state'] == 'ABANDONED'
            finally:
                docker('unpause', broker)
            response = pending.result(timeout=15)
            assert response.get('error') == 'ABANDONED', response
        return {'terminal': terminal['state']}
    check('stalled_broker_heartbeat_detected_independently', stall)

    def idempotent_cleanup():
        before = state("d=j.connect();print(json.dumps([list(r) for r in d.execute('SELECT id,state,outcome,cleanup FROM operations ORDER BY id')]))")
        assert all(row[3] for row in before)
        docker('kill', watchdog); docker('rm', watchdog); h['start_watchdog']()
        after = state("d=j.connect();print(json.dumps([list(r) for r in d.execute('SELECT id,state,outcome,cleanup FROM operations ORDER BY id')]))")
        assert before == after
        return {'terminalRecordsUnchanged': len(after)}
    check('watchdog_repeated_cleanup_is_idempotent', idempotent_cleanup)
