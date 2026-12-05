"""Offline harness regressions; these are not native guest acceptance results."""
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest
import io
import json
import hashlib
import tarfile
import tempfile
import datetime
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('acceptance_guest', Path(__file__).with_name('acceptance_guest.py'))
guest = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guest)
package_spec = importlib.util.spec_from_file_location('acceptance_package', Path(__file__).resolve().parents[2] / 'scripts/prepare-native-acceptance.py')
package = importlib.util.module_from_spec(package_spec)
package_spec.loader.exec_module(package)
preflight_spec = importlib.util.spec_from_file_location('acceptance_preflight', Path(__file__).with_name('acceptance_preflight.py'))
preflight = importlib.util.module_from_spec(preflight_spec)
preflight_spec.loader.exec_module(preflight)


class OfflineFixtureTests(unittest.TestCase):
    def test_image_overlay_accepts_only_exact_changed_source_files(self):
        data = b'bounded compiler'; expected = {'opt/executor/media_operations.py': hashlib.sha256(data).hexdigest()}
        for names, valid in [(['opt/executor/media_operations.py'], True),
                             (['opt/executor/media_operations.py','etc/passwd'], False),
                             (['opt/executor/executor.py'], False),
                             (['opt/executor/media_operations.py','opt/executor/media_operations.py'], False)]:
            stream = io.BytesIO()
            with tarfile.open(fileobj=stream, mode='w') as target:
                for name in names:
                    member = tarfile.TarInfo(name); member.size = len(data); target.addfile(member, io.BytesIO(data))
            stream.seek(0)
            with tarfile.open(fileobj=stream) as layer:
                if valid: package.verify_executor_overlay(layer, expected)
                else:
                    with self.assertRaisesRegex(RuntimeError, 'EXECUTOR_OVERLAY_NOT_SOURCE_ONLY'):
                        package.verify_executor_overlay(layer, expected)
    def test_portable_media_gate_cannot_silently_use_the_old_larger_budget(self):
        spec = importlib.util.spec_from_file_location('media_budget_contract', Path(__file__).with_name('media_operation_gate.py'))
        gate = importlib.util.module_from_spec(spec); spec.loader.exec_module(gate)
        aliases = {'workers/media-isolation/media_operations.py':'media_operations.py',
                   'workers/media-isolation/executor.py':'executor.py', 'prototypes/native-xfs/verify.py':'p3.py',
                   'workers/media-isolation/fonts.conf':'fonts/fonts.conf'}
        sources = {name:hashlib.sha256((gate.REPO/path).read_bytes()).hexdigest() for path,name in aliases.items()}
        calls = []
        def run(argv, **options):
            calls.append(argv)
            if argv[1:3] == ['image','inspect']:
                return SimpleNamespace(returncode=0, stdout=json.dumps([{'Os':'linux','Architecture':'amd64','Id':'sha256:fixture'}]).encode(), stderr=b'')
            if argv[1] == 'run':
                for flag, value in [('--memory','268435456'),('--memory-swap','268435456'),('--pids-limit','16')]:
                    self.assertEqual(argv[argv.index(flag)+1], value)
                return SimpleNamespace(returncode=0, stdout=json.dumps({'imageSources':sources}).encode(), stderr=b'')
            return SimpleNamespace(returncode=1, stdout=b'', stderr=b'No such container')
        with tempfile.TemporaryDirectory() as temp, patch.object(gate.subprocess, 'run', side_effect=run):
            gate.run_media_operations(Path(temp)/'simulated-runner-arguments.json', 'synthetic-image')
        self.assertTrue(any(argv[1] == 'run' for argv in calls))

    def test_source_bound_native_policy_rejects_stale_driver_and_oversized_memory(self):
        with tempfile.TemporaryDirectory() as temp:
            driver = Path(temp)/'driver.py'; driver.write_bytes(b'correct driver')
            digest = hashlib.sha256(driver.read_bytes()).hexdigest()
            manifest = {'nativeAcceptancePolicy': {'memoryBytes': 268435456, 'pids': 16, 'driverSha256': digest},
                        'acceptanceHarnessSourceFiles': {'harness/acceptance_guest.py': digest}}
            preflight.require_native_binding(manifest, driver)
            manifest['nativeAcceptancePolicy']['memoryBytes'] = 536870912
            with self.assertRaisesRegex(RuntimeError, 'NATIVE_RESOURCE_POLICY_UNBOUND'):
                preflight.require_native_binding(manifest, driver)
            manifest['nativeAcceptancePolicy']['memoryBytes'] = 268435456; driver.write_bytes(b'stale')
            with self.assertRaisesRegex(RuntimeError, 'NATIVE_RESOURCE_POLICY_UNBOUND'):
                preflight.require_native_binding(manifest, driver)

    def test_resource_sampling_reads_only_authenticated_executor_cgroups(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for name, value in {'memory.current':'1234', 'memory.peak':'2345', 'memory.max':'268435456',
                                'pids.current':'3', 'pids.max':'16', 'memory.events':'oom 0\noom_kill 0\n'}.items():
                (root/name).write_text(value)
            identity = 'a'*64
            saved = {'container':identity, 'cgroup':'/system.slice/docker-'+identity+'.scope'}
            db = SimpleNamespace(records=lambda:[{'id':'operation'}], executor=lambda _:saved)
            with patch.object(guest, 'Path', return_value=root):
                proof = guest.resource_sample(SimpleNamespace(journal=lambda _:db), {})
                self.assertEqual(proof['operation']['memory.peak'], 2345)
                self.assertEqual(proof['operation']['memory.max'], 268435456)
                saved['cgroup'] = '/../unowned'
                with self.assertRaisesRegex(RuntimeError, 'RESOURCE_SAMPLE_IDENTITY_INVALID'):
                    guest.resource_sample(SimpleNamespace(journal=lambda _:db), {})

    def test_resource_sampling_ignores_removed_cgroups_but_retains_live_denials(self):
        import errno
        identity = 'a'*64
        db = SimpleNamespace(records=lambda:[{'id':'operation'}],
            executor=lambda _: {'container': identity, 'cgroup':'/docker/'+identity})
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with patch.object(guest, 'Path', return_value=root), patch.object(Path, 'read_text', side_effect=PermissionError(errno.EACCES, 'denied')):
                with self.assertRaises(PermissionError): guest.resource_sample(SimpleNamespace(journal=lambda _:db), {})
            with patch.object(guest, 'Path', return_value=root/'removed'), patch.object(Path, 'read_text', side_effect=OSError(errno.EIO, 'gone')):
                self.assertEqual(guest.resource_sample(SimpleNamespace(journal=lambda _:db), {}), {})

    def test_native_executor_policy_enforces_approved_memory_and_task_budget(self):
        runtime = guest.module('native_resource_contract', Path(__file__).resolve().parents[2]/'workers/media-isolation/runtime.py')
        cfg = guest.native_executor_policy('/synthetic-xfs', 'sha256:'+'a'*64, 'a'*16)
        args = runtime.container_args(cfg, 'synthetic-operation', None, self_test=True)
        for flag, expected in (('--memory', '268435456'), ('--memory-swap', '268435456'), ('--pids-limit', '16')):
            self.assertEqual(args[args.index(flag)+1], expected)
        self.assertIn('none', args)
        self.assertIn('no-new-privileges:true', args)

    def test_native_thread_fixture_keeps_controls_and_rejects_failed_negative_evidence(self):
        valid = {'pthreadCreation':True,'networkDenied':True,'outsideFilesystemDenied':True,'sealedInputWriteDenied':True,
                 'pidExhaustionVerified':True,'namespaceAndProcessClonesDenied':11,'clone3Errno':1,'peakPids':16,'pidsMax':16,'finalPids':1}
        for passed in (True, False):
            with tempfile.TemporaryDirectory() as temp:
                root = Path(temp); (root/'harness').mkdir(); helper=root/'harness/executor_thread_checks.py';helper.write_bytes(b'fixture')
                (root/'media').write_bytes(b'media'); proof={**valid,'networkDenied':passed};calls=[]
                def docker(*args, **options):
                    calls.append(args); return SimpleNamespace(stdout=json.dumps(proof).encode(),returncode=1 if args[:2]==('container','inspect') else 0)
                runtime=SimpleNamespace(container_args=lambda *a,**k:['--network','none','--cap-drop','ALL','--security-opt','no-new-privileges:true','--label','clipforge.s2d.runtime=v1','--tmpfs','/input:ro,noexec'],container_absent=lambda result:result.returncode==1)
                manifest={'acceptanceHarnessSourceFiles':{'harness/executor_thread_checks.py':hashlib.sha256(b'fixture').hexdigest()}}
                with patch.object(guest,'emit') as emit:
                    action=lambda:guest.native_thread_security(runtime,{'daemonSession':'session','image':'sha256:fixture','pids':16},root,manifest,docker,lambda action,**kw:self.assertTrue(action()))
                    if passed:action();self.assertEqual(emit.call_args.args[0],'nativeThreadSecurity')
                    else:
                        with self.assertRaisesRegex(RuntimeError,'THREAD_SECURITY_BOUNDARY_FAILED'):action()
                        emit.assert_not_called()
                self.assertIn('none',calls[0]);self.assertIn('ALL',calls[0]);self.assertNotIn('/input:ro,noexec',calls[0])
                self.assertNotIn('--privileged',calls[0]);self.assertNotIn('clipforge.s2d.runtime=v1',calls[0])

    def test_verified_replacement_image_can_be_reused_in_place_without_duplicate_space(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); source = root/'old.tgz'; output = root/'output'; output.mkdir()
            name = 'workers/media-isolation/executor.py'; path = root/name; path.parent.mkdir(parents=True); path.write_bytes(b'new')
            image = output/'images.tar'; image.write_bytes(b'new verified image')
            manifest = {'sourceFiles': {name: hashlib.sha256(b'old').hexdigest()}, 'executorSourceFiles': {name: 'old'},
                'images': [{'role': 'executor', 'id': 'old'}], 'imageArchive': {'sha256': 'old'}}
            with tarfile.open(source, 'w:gz') as archive:
                for filename, data in [('manifest.json', json.dumps(manifest).encode()), ('images.tar', b'old'), ('host/'+name, b'old')]:
                    item = tarfile.TarInfo(filename); item.size = len(data); archive.addfile(item, io.BytesIO(data))
            receipt = {'archivePath': str(image), 'archiveSha256': hashlib.sha256(image.read_bytes()).hexdigest(),
                'executorSourceFiles': {name: hashlib.sha256(b'new').hexdigest()}, 'images': [{'role': 'executor','id':'new'}],
                'executorImage':'new', 'threadPolicy': {'id':'fixture'}}
            with patch.object(package, 'REPO', root):
                package.refresh_host_bundle(source, hashlib.sha256(source.read_bytes()).hexdigest(), output, executor_receipt=receipt)
            with tarfile.open(output/'acceptance.tar.gz') as archive:
                self.assertEqual(archive.extractfile('images.tar').read(), b'new verified image')
                self.assertEqual(archive.extractfile('host/'+name).read(), b'new')

    def test_replacement_executor_archive_and_source_cannot_be_asserted_without_binding(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); source = root/'old.tgz'; relative = 'workers/media-isolation/executor.py'
            path = root/relative; path.parent.mkdir(parents=True); path.write_bytes(b'new source')
            data = b'replacement image'; images = root/'new.tar'; images.write_bytes(data)
            manifest = {'sourceFiles': {relative: 'old'}, 'executorSourceFiles': {relative: 'old'},
                        'images': [{'role': 'executor', 'id': 'old'}, {'role': 'fixture', 'id': 'fixed'}]}
            with tarfile.open(source, 'w:gz') as archive:
                raw = json.dumps(manifest).encode(); item = tarfile.TarInfo('manifest.json'); item.size = len(raw)
                archive.addfile(item, io.BytesIO(raw))
            pin = hashlib.sha256(source.read_bytes()).hexdigest()
            receipt = {'archivePath': str(images), 'archiveSha256': 'wrong'}
            with patch.object(package, 'REPO', root):
                with self.assertRaisesRegex(RuntimeError, 'REPLACEMENT_IMAGE_ARCHIVE_HASH_MISMATCH'):
                    package.refresh_host_bundle(source, pin, root, executor_receipt=receipt)
                receipt.update(archiveSha256=hashlib.sha256(data).hexdigest(), executorSourceFiles={relative: 'stale'})
                with self.assertRaisesRegex(RuntimeError, 'EXECUTOR_SOURCE_HASH_MISMATCH'):
                    package.refresh_host_bundle(source, pin, root, executor_receipt=receipt)
                receipt.update(executorSourceFiles={relative: hashlib.sha256(b'new source').hexdigest()},
                               images=[{'role': 'executor', 'id': 'new'}, {'role': 'fixture', 'id': 'changed'}])
                with self.assertRaisesRegex(RuntimeError, 'FIXTURE_IMAGE_CHANGED'):
                    package.refresh_host_bundle(source, pin, root, executor_receipt=receipt)

    def test_thread_gate_is_image_archive_source_and_negative_case_bound(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); files = ('workers/media-isolation/executor.py', 'prototypes/native-xfs/verify.py',
                'tests/native/executor_thread_checks.py', 'tests/native/run_executor_operation.py')
            for name in files:
                p = root/name; p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(name.encode())
            sources = {name: hashlib.sha256((root/name).read_bytes()).hexdigest() for name in files}
            manifest = {'executorThreadPolicy': {'id': 'musl-pthread-exact-flags-v1', 'cloneFlags': '0x7d0f00'},
                'executorImage': 'config', 'images': [{'role': 'executor', 'id': 'config', 'sourceStoreId': 'store'}],
                'imageArchive': {'sha256': 'archive'}}
            proof = {'passed': True, 'cleanupPassed': True, 'executorImage': 'config', 'imageId': 'store',
                'imageArchiveSha256': 'archive', 'sourceFiles': sources, 'cases': {
                    'proxy': {'executorExitCode': 0, 'artifactBytes': 42},
                    'kernel': {**{key: True for key in ('pthreadCreation','networkDenied','outsideFilesystemDenied',
                        'sealedInputWriteDenied','pidExhaustionVerified')}, 'peakPids':16,'pidsMax':16,'finalPids':1,
                        'namespaceAndProcessClonesDenied':11,'clone3Errno':1,'memoryEvents':'max 0\noom 0\noom_kill 0'},
                    'probe': {'ffprobeThreadCreationDenied': True}, 'corrupt': {'executorExitCode':183,'artifactBytes':None}}}
            check = lambda value: preflight.require_thread_compatibility({'threadCompatibility':value}, manifest, root)
            check(proof)
            with self.assertRaisesRegex(RuntimeError, 'THREAD_COMPATIBILITY_PROOF_REQUIRED'): check({**proof, 'executorImage':'old'})
            with self.assertRaisesRegex(RuntimeError, 'THREAD_COMPATIBILITY_PROOF_REQUIRED'): check({**proof, 'imageArchiveSha256':'old'})
            with self.assertRaisesRegex(RuntimeError, 'THREAD_COMPATIBILITY_SOURCE_CHANGED'): check({**proof, 'sourceFiles':{}})
            with self.assertRaisesRegex(RuntimeError, 'THREAD_COMPATIBILITY_CASES_INCOMPLETE'): check({**proof, 'cases':{}})
            for key in ('networkDenied', 'outsideFilesystemDenied', 'sealedInputWriteDenied', 'pidExhaustionVerified'):
                changed = json.loads(json.dumps(proof)); changed['cases']['kernel'][key] = False
                with self.assertRaisesRegex(RuntimeError, 'THREAD_COMPATIBILITY_CASES_INCOMPLETE'): check(changed)
            changed = json.loads(json.dumps(proof)); changed['cases']['kernel']['memoryEvents'] = 'max 1\noom 0\noom_kill 0'
            with self.assertRaisesRegex(RuntimeError, 'THREAD_COMPATIBILITY_CASES_INCOMPLETE'): check(changed)

    def test_portable_gate_cannot_reuse_a_pre_thread_compatibility_receipt(self):
        spec = importlib.util.spec_from_file_location('local_thread_gate', Path(__file__).with_name('local_preflight.py'))
        gate = importlib.util.module_from_spec(spec); spec.loader.exec_module(gate)
        old = {key: True for key in ('imageArchiveLoadLookupPassed', 'packagedFixtureClaimPassed',
            'targetedIntegrationPassed', 'transportRoundtripPassed', 'localDockerLifecyclePassed',
            'localMediaCommandsPassed', 'applicationSourceFilesVerified', 'controllerLifecycleSimulationsPassed')}
        self.assertFalse(gate.portable_gate(old))
        self.assertTrue(gate.portable_gate({**old, 'localThreadCompatibilityPassed': True}))

    def test_bridge_refresh_requires_current_source_bound_compiled_module(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp); source=root/'old.tgz'; host='workers/media-isolation/runtime.py'; bridge='workers/jobs/src/native-probe-executor.ts'
            for name,data in ((host,b'host'),(bridge,b'new bridge')):
                p=root/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data)
            image=b'cached images';manifest={'sourceFiles':{host:hashlib.sha256(b'host').hexdigest()},
                'applicationSourceFiles':{bridge:hashlib.sha256(b'old bridge').hexdigest()},'imageArchive':{'sha256':hashlib.sha256(image).hexdigest()}}
            with tarfile.open(source,'w:gz') as t:
                for name,data in [('host/'+host,b'host'),('app/dist/native-probe-executor.js',b'old js'),('images.tar',image),('manifest.json',json.dumps(manifest).encode())]:
                    item=tarfile.TarInfo(name);item.size=len(data);t.addfile(item,io.BytesIO(data))
            compiled=root/'bridge.js';compiled.write_bytes(b'new js');out=root/'output';out.mkdir()
            receipt={'sourceRelative':bridge,'sourceSha256':hashlib.sha256(b'new bridge').hexdigest(),
                'compiledPath':str(compiled),'compiledSha256':hashlib.sha256(b'new js').hexdigest(),'buildLogSha256':'f'*64,'recipe':'test fixture compiler'}
            with patch.object(package,'REPO',root):
                with self.assertRaisesRegex(RuntimeError,'CURRENT_BRIDGE_BUILD_REQUIRED'):
                    package.refresh_host_bundle(source,hashlib.sha256(source.read_bytes()).hexdigest(),out)
                with self.assertRaisesRegex(RuntimeError,'BRIDGE_COMPILED_HASH_MISMATCH'):
                    package.refresh_host_bundle(source,hashlib.sha256(source.read_bytes()).hexdigest(),out,{**receipt,'compiledSha256':'0'*64})
                package.refresh_host_bundle(source,hashlib.sha256(source.read_bytes()).hexdigest(),out,receipt)
            with tarfile.open(out/'acceptance.tar.gz') as t:
                self.assertEqual(t.extractfile('app/dist/native-probe-executor.js').read(),b'new js')
                self.assertEqual(json.load(t.extractfile('manifest.json'))['applicationCompiledFiles']['app/dist/native-probe-executor.js'],receipt['compiledSha256'])

    def test_unchecked_nonzero_child_retains_exit_and_safe_stderr_without_masking_client_cause(self):
        process = SimpleNamespace(pid=1234, returncode=1, communicate=unittest.mock.Mock(return_value=(b'', b'ERR_MODULE_NOT_FOUND secret=private media-data')))
        with patch.object(guest.subprocess, 'Popen', return_value=process), patch.object(guest, 'signal_snapshot', return_value={}), patch.object(guest, 'emit') as emit:
            self.assertEqual(guest.call(['node', 'client.mjs'], check=False).returncode, 1)
        failure = [c.args[1] for c in emit.call_args_list if c.args[0] == 'nativeCommandFailure'][0]
        self.assertEqual(failure['exitCode'], 1)
        self.assertIn('ERR_MODULE_NOT_FOUND', failure['cause'])
        self.assertNotIn('private', failure['cause'])
        self.assertNotIn('media-data', failure['cause'])

    def test_prior_ingestion_failure_requires_exact_boot_and_verified_cleanup(self):
        vm = {'status': 'TERMINATED', 'lastStartTimestamp': '2026-11-09T19:35:11.006-08:00', 'lastStopTimestamp': '2026-11-09T19:38:45.624-08:00'}
        events = [('nativeTargetGate', {'passed': True}), ('nativeClientFailure', {'stage': 'VALID_WORKER_INGESTION_PROBE', 'code': 'ERR_ASSERTION'}),
                  ('nativeAcceptanceCleanup', {'cleaned': True, 'mappingHashesUnchanged': True, 'errors': []}),
                  ('nativeFilesystemCleanup', {'unmounted': True, 'loopDetached': True, 'errors': []})]
        rows = [{'kind': 'guest-stream', 'data': {'kind': k, 'data': d}} for k,d in events]
        args = (vm, {'state': 'TERMINATED', 'startCount': 1}, rows, {'keyRemoved': True}, {'bucketDeleted': True, 'group': 'ea268390da2c4977'})
        preflight.require_prior_ingestion_boot(vm, *args)
        with self.assertRaisesRegex(RuntimeError, 'PRIOR_INGESTION_BOOT_CHANGED'):
            preflight.require_prior_ingestion_boot({**vm, 'lastStopTimestamp': 'changed'}, *args)
        rows[2]['data']['data']['cleaned'] = False
        with self.assertRaisesRegex(RuntimeError, 'PRIOR_INGESTION_CLEANUP_UNPROVEN'):
            preflight.require_prior_ingestion_boot(vm, *args)

    def test_gcs_transfer_plan_verifies_canonical_bytes_without_duplicate_chunk_cache(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); data = b'owned fixture'; digest = hashlib.sha256(data).hexdigest()
            (root/'acceptance.tar.gz').write_bytes(data)
            plan = {'version': 2, 'chunkBytes': 8*1024**2, 'bundleSha256': digest, 'bundleBytes': len(data),
                    'parts': [{'name': 'bundle.part0', 'bytes': len(data), 'sha256': digest}]}
            preflight.verify_transfer_plan(root, plan, digest)
            with self.assertRaises(FileNotFoundError): preflight.verify_transfer_plan(root, plan, digest, require_chunks=True)
            (root/'acceptance.tar.gz').write_bytes(data+b'changed')
            with self.assertRaisesRegex(RuntimeError, 'TRANSFER_BUNDLE_INVALID'): preflight.verify_transfer_plan(root, plan, digest)
            (root/'acceptance.tar.gz').write_bytes(b'wrong fixture')
            with self.assertRaisesRegex(RuntimeError, 'TRANSFER_PART_INVALID'): preflight.verify_transfer_plan(root, plan, digest)

    def test_reviewed_signal_classifier_refresh_cannot_change_transport(self):
        controller = Path(__file__).with_name('acceptance-controller.cjs').read_bytes()
        start, end = controller.index(b'function failureClass('), controller.index(b'function nativeBudget(')
        old = controller[:start]+b"function failureClass(lines) { return 'LEGACY'; }\r\n\r\n"+controller[end:]
        old = old.replace(("const BUNDLE = '"+preflight.BUNDLE+"';").encode(), b"const BUNDLE = 'a3c3498b607cd902503b6f27714fbfc8a3457816812cf4070d81e5d53776f522';")
        def check(candidate):
            preflight.require_controller_pin_refresh(old, candidate, hashlib.sha256(old).hexdigest(), hashlib.sha256(candidate).hexdigest())
        check(controller)
        with self.assertRaisesRegex(RuntimeError, 'UNREVIEWED_ACCEPTANCE_PREDICATE'):
            check(controller.replace(b"x.kind === 'nativeThreadSecurity'", b"x.kind === 'wrong'"))
        with self.assertRaisesRegex(RuntimeError, 'CONTROLLER_CHANGE_REQUIRES_NEW_TRANSPORT_PROOF'):
            check(controller+b'alterTransport();')
        with self.assertRaisesRegex(RuntimeError, 'UNREVIEWED_CONTROLLER_CLASSIFICATION'):
            check(controller.replace(b"return 'SECURITY_FAILURE'", b"return 'RECOVERABLE_TEST_ERROR'"))

    def test_unchecked_command_cannot_hide_signal_failure(self):
        process = SimpleNamespace(pid=12345, returncode=-9, communicate=unittest.mock.Mock(return_value=(b'', b'')))
        with patch.object(guest.subprocess, 'Popen', return_value=process), patch.object(guest, 'signal_snapshot', return_value={}), patch.object(guest, 'emit') as emit:
            with self.assertRaisesRegex(RuntimeError, 'COMMAND_FAILED_PYTHON3'):
                guest.call(['python3', '-B', 'runtime.py', 'check'], check=False)
        failures = [c.args[1] for c in emit.call_args_list if c.args[0] == 'nativeCommandFailure']
        self.assertEqual(failures[0]['signal'], 9)
        self.assertFalse(failures[0]['timedOut'])

    def test_signal_trace_rejects_non_session_and_never_uses_global_trace(self):
        with self.assertRaisesRegex(RuntimeError, 'SIGNAL_TRACE_SESSION'):
            guest.start_signal_trace('../global')
        with patch.object(guest.Path, 'mkdir', side_effect=PermissionError(13, 'denied')), patch.object(guest, 'emit') as emit:
            guest.start_signal_trace('a'*16)
        self.assertEqual(emit.call_args.args[1], {'available': False, 'errno': 13})
        self.assertIsNone(guest._signal_trace)

    def test_signal_snapshot_excludes_argv_and_environment(self):
        with patch.object(guest.Path, 'read_text', side_effect=FileNotFoundError):
            result = guest.signal_snapshot(1234)
        self.assertTrue(result['1234']['exitedOrUnavailable'])
        self.assertNotIn('environ', json.dumps(result))
        self.assertNotIn('cmdline', json.dumps(result))

    def test_owned_mount_cleanup_uses_only_normal_unmount_and_rejects_identity_change(self):
        session = 'a'*16
        paths = {'run': '/run/clipforge-media-isolated-'+session, 'data': '/var/tmp/clipforge-media-isolated-'+session}
        item = {'mountId': '42', 'target': paths['run']+'/docker-exec', 'filesystem': 'tmpfs'}
        mounted = {'inspectionAvailable': True, 'mounts': [item]}; empty = {'inspectionAvailable': True, 'mounts': []}
        with patch.object(guest.Path, 'exists', return_value=False), patch.object(guest.Path, 'resolve', autospec=True, side_effect=lambda p: p), \
                patch.object(guest.Path, 'is_symlink', return_value=False), patch.object(guest, 'emit'), patch.object(guest, 'call') as call:
            with patch.object(guest, 'owned_daemon_mounts', side_effect=[mounted, mounted, empty]):
                guest.release_owned_daemon_mounts(paths, session, True)
            self.assertEqual(call.call_args.args[0], ['umount', '--', str(guest.Path(item['target']))])
            call.reset_mock()
            with patch.object(guest, 'owned_daemon_mounts', side_effect=[mounted, empty]), self.assertRaisesRegex(RuntimeError, 'DAEMON_MOUNT_IDENTITY_CHANGED'):
                guest.release_owned_daemon_mounts(paths, session, True)
            call.assert_not_called()

    def test_daemon_mount_release_refuses_live_processes_or_foreign_roots(self):
        session = 'a'*16
        paths = {'run': '/run/clipforge-media-isolated-'+session, 'data': '/var/tmp/clipforge-media-isolated-'+session}
        with patch.object(guest, 'call') as call:
            for candidate, stopped in [(paths, False), ({**paths, 'run': '/run'}, True)]:
                with self.assertRaisesRegex(RuntimeError, 'DAEMON_MOUNT_OWNERSHIP_UNPROVEN'):
                    guest.release_owned_daemon_mounts(candidate, session, stopped)
            call.assert_not_called()
        with patch.object(guest.Path, 'exists', return_value=False), \
                patch.object(guest, 'owned_daemon_mounts', return_value={'inspectionAvailable': True, 'mounts': []}), patch.object(guest, 'emit') as emit:
            guest.release_owned_daemon_mounts(paths, session, True)
            emit.assert_called_once()

    def test_native_concurrent_cleanup_requires_both_workers_and_authoritative_absence(self):
        from unittest.mock import Mock
        runtime = Mock(); runtime.journal.return_value.container.return_value = 'a'*64
        runtime.operation_name.return_value = 'owned-name'; runtime.container_absent.return_value = True
        with patch.object(guest, 'emit') as emit:
            guest.concurrent_native_cleanup(runtime, {'cleanupTimeoutMs': 100}, {'id': 'fixture'})
            self.assertEqual(runtime.cleanup.call_count, 2)
            self.assertEqual(runtime.docker.call_count, 2)
            emit.assert_called_once()
        runtime.cleanup.side_effect = RuntimeError('CONTROL_FAILED')
        with patch.object(guest, 'emit') as emit, self.assertRaisesRegex(RuntimeError, 'NATIVE_CONCURRENT_REMOVAL_FAILED'):
            guest.concurrent_native_cleanup(runtime, {'cleanupTimeoutMs': 100}, {'id': 'fixture'})
        emit.assert_not_called()

    def test_controller_refresh_allows_only_the_reviewed_bundle_pin_change(self):
        baseline = b"const BUNDLE = 'a3c3498b607cd902503b6f27714fbfc8a3457816812cf4070d81e5d53776f522';\nunchanged();"
        current = baseline.replace(b'a3c3498b607cd902503b6f27714fbfc8a3457816812cf4070d81e5d53776f522', preflight.BUNDLE.encode())
        check = lambda value: preflight.require_controller_pin_refresh(baseline, value, hashlib.sha256(baseline).hexdigest(), hashlib.sha256(value).hexdigest())
        check(current)
        with self.assertRaisesRegex(RuntimeError, 'CONTROLLER_CHANGE_REQUIRES_NEW_TRANSPORT_PROOF'):
            check(current.replace(b'unchanged()', b'changed()'))

    def test_reviewed_quarantine_never_counts_as_clean_native_acceptance(self):
        vm = {'status': 'TERMINATED', 'lastStartTimestamp': '2026-11-09T02:46:51.268-08:00', 'lastStopTimestamp': '2026-11-09T02:50:38.565-08:00'}
        stages = [{'kind': 'initial-containment', 'data': [{'kind': 'containmentChecksPassed', 'data': True}]}]
        values = [('nativeAcceptanceFailure', {'phase': 'TLS_AND_BROKER', 'code': 'COMMAND_FAILED_PYTHON3'}),
                  ('nativeAcceptanceCleanup', {'cleaned': False, 'mappingHashesUnchanged': True, 'errors': ['DAEMON_DIRECTORY_CLEANUP']}),
                  ('nativeFilesystemCleanup', {'unmounted': True, 'loopDetached': True, 'errors': []}),
                  ('nativeCleanupFailure', {'resource': 'run', 'errno': 16})]
        stages += [{'kind': 'guest-stream', 'data': {'kind': k, 'data': v}} for k, v in values]
        final = {'state': 'TERMINATED', 'startCount': 1}; storage = {'group': '33e8250f8e4cf643', 'bucketDeleted': True, 'objectDeleted': True}
        preflight.require_reviewed_quarantined_boot(vm, final, vm, stages, {'keyRemoved': True}, storage)
        for changed in [{**vm, 'lastStartTimestamp': 'unknown'}, {**vm, 'status': 'RUNNING'}]:
            with self.assertRaises(RuntimeError):
                preflight.require_reviewed_quarantined_boot(changed, final, vm, stages, {'keyRemoved': True}, storage)
        with self.assertRaises(RuntimeError):
            preflight.require_reviewed_quarantined_boot(vm, final, vm, stages[:-1], {'keyRemoved': True}, storage)

    def test_teardown_quiesces_broker_and_watchdog_before_daemon_cleanup(self):
        processes = [(name, SimpleNamespace(name=name+'.log')) for name in ('containerd', 'dockerd', 'watchdog', 'broker')]
        stop = unittest.mock.Mock()
        self.assertTrue(guest.quiesce_controllers(processes, stop))
        self.assertEqual([c.args[0] for c in stop.call_args_list], ['broker', 'watchdog'])
        stop.side_effect = RuntimeError('STOP_FAILED')
        self.assertFalse(guest.quiesce_controllers(processes, stop))
        self.assertEqual(stop.call_count, 4)

    def test_daemon_mount_diagnostic_is_scoped_and_never_unmounts(self):
        paths = {'run': '/run/owned', 'data': '/var/tmp/owned'}
        text = '\n'.join('42 35 0:1 / '+target+' rw - tmpfs tmpfs rw' for target in
                         ['/run/owned/docker-exec', '/var/tmp/owned', '/run/owned-other', '/var/lib/docker'])
        result = guest.owned_daemon_mounts(paths, text)
        self.assertTrue(result['inspectionAvailable'])
        self.assertEqual([m['target'] for m in result['mounts']], ['/run/owned/docker-exec', '/var/tmp/owned'])
        with patch.object(guest.Path, 'read_text', side_effect=PermissionError):
            self.assertFalse(guest.owned_daemon_mounts(paths)['inspectionAvailable'])

    def test_runtime_stdout_diagnostic_retains_only_fixed_failure_code(self):
        argv = ['/usr/bin/python3', '-B', '/owned/runtime.py', 'check']
        self.assertEqual(guest.runtime_failure_reason(argv, b'{"error":"MEDIA_ISOLATION_UNAVAILABLE","reason":"HOST_CONTROL_FAILED"}'), 'HOST_CONTROL_FAILED')
        for output in [b'{"reason":"secret=value","error":"MEDIA_ISOLATION_UNAVAILABLE"}', b'private output', b'{"reason":"HOST_CONTROL_FAILED"}']:
            self.assertIsNone(guest.runtime_failure_reason(argv, output))
        self.assertIsNone(guest.runtime_failure_reason(['python3', '-B', 'unrelated.py', 'check'], b'{"error":"MEDIA_ISOLATION_UNAVAILABLE","reason":"HOST_CONTROL_FAILED"}'))

    def test_latest_containment_only_boot_requires_no_native_work_and_complete_owned_cleanup(self):
        vm={'status':'TERMINATED','lastStartTimestamp':'2026-11-08T20:49:44.677-08:00','lastStopTimestamp':'2026-11-08T20:51:28.409-08:00',
            'scheduling':{'maxRunDuration':{'seconds':'7200'},'automaticRestart':False}}
        final={'state':'TERMINATED','startCount':1,'verifier':{'verificationPassed':False}}
        stages=[{'kind':'initial-containment','data':[{'kind':'containmentChecksPassed','data':True}]},
                {'kind':'transport-operation-complete','data':{'stage':'initial-containment'}},{'kind':'transport-cleanup-passed','data':True}]
        key={'keyRemoved':True};storage={'bucketDeleted':True,'objectDeleted':True,'group':'50dbcc45b16447c9'}
        preflight.require_clean_containment_only_boot(vm,final,vm,stages,key,storage)
        for altered in [stages+[{'kind':'guest-stream','data':{}}],stages+[{'kind':'transport-operation-complete','data':{'stage':'upload-driver'}}]]:
            with self.assertRaisesRegex(RuntimeError,'LATEST_CONTAINMENT_ONLY_CLEANUP_UNPROVEN'):
                preflight.require_clean_containment_only_boot(vm,final,vm,altered,key,storage)
        with self.assertRaisesRegex(RuntimeError,'LATEST_CONTAINMENT_ONLY_CLEANUP_UNPROVEN'):
            preflight.require_clean_containment_only_boot(vm,final,vm,stages,{'keyRemoved':False},storage)

    def test_latest_failed_boot_requires_exact_provider_identity_and_independent_clean_teardown(self):
        vm={'status':'TERMINATED','lastStartTimestamp':'2026-11-08T05:42:44.513-08:00','lastStopTimestamp':'2026-11-08T05:45:59.320-08:00'}
        final={'state':'TERMINATED','startCount':1,'verifier':{'verificationPassed':False}}
        values=[('nativeEnvironment',{'originalContainmentPassed':True}),('nativeAcceptanceFailure',{'phase':'NATIVE_QUOTAS'}),
                ('nativeAcceptanceCleanup',{'cleaned':True,'mappingHashesUnchanged':True,'errors':[]}),
                ('nativeFilesystemCleanup',{'unmounted':True,'loopDetached':True,'errors':[]})]
        stages=[{'kind':'guest-stream','data':{'kind':k,'data':v}} for k,v in values]
        preflight.require_latest_clean_failed_boot(vm,final,vm,stages)
        with self.assertRaisesRegex(RuntimeError,'LATEST_FAILED_BOOT_CHANGED'):
            preflight.require_latest_clean_failed_boot({**vm,'lastStopTimestamp':'new'},final,vm,stages)
        with self.assertRaisesRegex(RuntimeError,'LATEST_FAILED_BOOT_CLEANUP_UNPROVEN'):
            preflight.require_latest_clean_failed_boot(vm,final,vm,stages[:-1])

    def test_quota_diagnostic_reaches_the_larger_composition_policy_boundary(self):
        import errno
        limit=6*1024**2; state={'written':0}; results=[]
        def write(_fd, data):
            if state['written'] >= limit: raise OSError(errno.ENOSPC, 'injected quota boundary')
            state['written'] += len(data); return len(data)
        fake_os=SimpleNamespace(O_CREAT=1,O_EXCL=2,O_WRONLY=4,open=lambda *_args:3,write=write,fsync=lambda *_args:None,close=lambda *_args:None)
        exec(guest.QUOTA_WRITER, {'test':'bytes','byte_ceiling':limit+65536,'os':fake_os,'json':json,
                                'print':lambda value, **_options:results.append(json.loads(value))})
        self.assertEqual(results[0]['accepted'],limit)
        self.assertEqual(results[0]['errno'],errno.ENOSPC)

    def test_packaging_subprocesses_have_explicit_deadlines(self):
        with patch.object(package.subprocess, 'check_output', return_value=b'output') as capture:
            self.assertEqual(package.capture(['docker', 'image', 'inspect', 'fixed']), b'output')
            self.assertEqual(capture.call_args.kwargs['timeout'], 60)
        with patch.object(package.subprocess, 'run') as run:
            package.run(['docker', 'save', 'fixed']); self.assertEqual(run.call_args.kwargs['timeout'], 180)
            package.run(['build'], timeout=240); self.assertEqual(run.call_args.kwargs['timeout'], 240)

    def test_postgres_readiness_uses_final_tcp_listener(self):
        spec = importlib.util.spec_from_file_location('local_gate', Path(__file__).with_name('local_preflight.py'))
        gate = importlib.util.module_from_spec(spec); spec.loader.exec_module(gate)
        from unittest.mock import Mock
        docker = Mock(return_value=SimpleNamespace(returncode=1))
        self.assertFalse(gate.postgres_ready(docker, 'owned-pg'))
        docker.assert_called_once_with('exec', 'owned-pg', 'pg_isready', '-h', '127.0.0.1',
                                      '-U', 'clip_dev', '-d', 'clip_native_acceptance', check=False)
        docker.return_value.returncode = 0
        self.assertTrue(gate.postgres_ready(docker, 'owned-pg'))

    def test_cached_bundle_refresh_is_deterministic_and_preserves_image_bytes(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); source = root/'old.tgz'; image = b'immutable cached images'; old = b'old'; new = b'corrected'
            relative = 'workers/media-isolation/runtime.py'; path = root/relative; path.parent.mkdir(parents=True); path.write_bytes(new)
            manifest = {'sourceFiles': {relative: hashlib.sha256(old).hexdigest()},
                        'imageArchive': {'sha256': hashlib.sha256(image).hexdigest()}}
            with tarfile.open(source, 'w:gz') as archive:
                for name, data in [('host/'+relative, old), ('images.tar', image), ('manifest.json', json.dumps(manifest).encode())]:
                    member = tarfile.TarInfo(name); member.size = len(data); archive.addfile(member, io.BytesIO(data))
            pin = hashlib.sha256(source.read_bytes()).hexdigest(); outputs = []
            with patch.object(package, 'REPO', root):
                for n in ('a', 'b'):
                    output = root/n; output.mkdir(); outputs.append(package.refresh_host_bundle(source, pin, output))
                with self.assertRaisesRegex(RuntimeError, 'REUSE_BUNDLE_HASH_MISMATCH'):
                    package.refresh_host_bundle(source, 'wrong', root)
            self.assertEqual(outputs[0]['sha256'], outputs[1]['sha256'])
            self.assertEqual((root/'a/images.tar').read_bytes(), image)
            with tarfile.open(root/'a/acceptance.tar.gz') as archive:
                self.assertEqual(archive.extractfile('host/'+relative).read(), new)

    def test_cached_refresh_updates_client_and_adds_bound_diagnostics_dependency(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); source = root/'old.tgz'; relative = 'workers/media-isolation/runtime.py'
            path = root/relative; path.parent.mkdir(parents=True); path.write_bytes(b'host')
            (root/'tests/native').mkdir(parents=True)
            for name in ('acceptance-client.mjs', 'acceptance-diagnostics.mjs', 'acceptance-fixtures.mjs', 'acceptance_guest.py'):
                (root/'tests/native'/name).write_bytes(('current-'+name).encode())
            image = b'immutable images'; manifest = {'sourceFiles': {relative: hashlib.sha256(b'host').hexdigest()},
                'imageArchive': {'sha256': hashlib.sha256(image).hexdigest()}}
            with tarfile.open(source, 'w:gz') as archive:
                for name, data in [('host/'+relative, b'host'), ('app/acceptance-client.mjs', b'old-client'),
                                   ('images.tar', image), ('manifest.json', json.dumps(manifest).encode())]:
                    item = tarfile.TarInfo(name); item.size = len(data); archive.addfile(item, io.BytesIO(data))
            output = root/'output'; output.mkdir()
            with patch.object(package, 'REPO', root):
                package.refresh_host_bundle(source, hashlib.sha256(source.read_bytes()).hexdigest(), output)
            with tarfile.open(output/'acceptance.tar.gz') as archive:
                receipt = json.load(archive.extractfile('manifest.json'))
                for name in ('acceptance-client.mjs', 'acceptance-diagnostics.mjs', 'acceptance-fixtures.mjs'):
                    data = archive.extractfile('app/'+name).read()
                    self.assertEqual(data, (root/'tests/native'/name).read_bytes())
                    self.assertEqual(hashlib.sha256(data).hexdigest(), receipt['acceptanceHarnessSourceFiles']['app/'+name])
                    self.assertEqual(hashlib.sha256(data).hexdigest(), receipt['applicationSourceFiles']['tests/native/'+name])
                self.assertEqual(archive.extractfile('images.tar').read(), image)

    def test_host_refresh_rejects_changed_image_code_or_source_set(self):
        for changed_set in (False, True):
            with self.subTest(changed_set=changed_set), tempfile.TemporaryDirectory() as temp:
                root = Path(temp); source = root/'old.tgz'; relative = 'workers/media-isolation/executor.py'
                path = root/relative; path.parent.mkdir(parents=True); path.write_bytes(b'new-image-code')
                manifest = {'sourceFiles': {relative: hashlib.sha256(b'old-image-code').hexdigest()}}
                if changed_set: (path.parent/'media_operations.py').write_bytes(b'new-module')
                with tarfile.open(source, 'w:gz') as archive:
                    data = json.dumps(manifest).encode(); member = tarfile.TarInfo('manifest.json'); member.size = len(data)
                    archive.addfile(member, io.BytesIO(data))
                with patch.object(package, 'REPO', root), self.assertRaisesRegex(RuntimeError,
                    'SOURCE_SET_CHANGED' if changed_set else 'EXECUTOR_SOURCE_CHANGED'):
                    package.refresh_host_bundle(source, hashlib.sha256(source.read_bytes()).hexdigest(), root)

    def test_fresh_recovery_authorization_binds_exact_reviewed_failed_boot(self):
        vm = {'status': 'TERMINATED', 'lastStartTimestamp': '2026-11-04T08:12:09.670-08:00',
              'lastStopTimestamp': '2026-11-04T08:16:01.157-08:00'}
        final = {'state': 'TERMINATED', 'startCount': 1}
        guest_lines = [{'kind': 'nativeEnvironment', 'data': {'originalContainmentPassed': True}},
                       {'kind': 'nativeBoundaryDenied', 'data': {'allDenied': True}},
                       {'kind': 'nativeAcceptanceFailure', 'data': {'phase': 'NATIVE_PROCESS_RECOVERY', 'code': 'NATIVE_SERVICE_READINESS_TIMEOUT'}},
                       {'kind': 'nativeAcceptanceCleanup', 'data': {'mappingHashesUnchanged': True}}]
        stages = [{'kind': 'guest-stream', 'data': line} for line in guest_lines]
        preflight.require_reviewed_recovery_boot(vm, final, vm, stages)
        with self.assertRaisesRegex(RuntimeError, 'REVIEWED_RECOVERY_BOOT_CHANGED'):
            preflight.require_reviewed_recovery_boot({**vm, 'lastStartTimestamp': 'unreviewed'}, final, vm, stages)
        with self.assertRaisesRegex(RuntimeError, 'REVIEWED_RECOVERY_EVIDENCE_MISSING'):
            preflight.require_reviewed_recovery_boot(vm, final, vm, stages[1:])
    def test_interrupted_unmount_never_detaches_live_loop(self):
        with patch.object(guest, 'call', side_effect=RuntimeError('busy')) as call:
            self.assertEqual(guest.release_filesystem('/owned/xfs', True, '/dev/loop9'),
                             (True, '/dev/loop9', ['XFS_UNMOUNT']))
            call.assert_called_once_with(['umount', '/owned/xfs'])

    def test_failed_detach_retains_owned_identity_for_later_retry(self):
        with patch.object(guest, 'call', side_effect=[None, RuntimeError('busy')]) as call:
            self.assertEqual(guest.release_filesystem('/owned/xfs', True, '/dev/loop9'),
                             (False, '/dev/loop9', ['LOOP_DETACH']))
            self.assertEqual(len(call.call_args_list), 2)
        with patch.object(guest, 'call', return_value=SimpleNamespace(stdout=b'{"loopdevices":[]}')) as call:
            self.assertEqual(guest.release_filesystem('/owned/xfs', False, '/dev/loop9'), (False, None, []))
            self.assertEqual(call.call_args_list[0].args[0], ['/usr/sbin/losetup', '-d', '/dev/loop9'])
            self.assertEqual(call.call_args_list[1].args[0], ['/usr/sbin/losetup', '--json'])
            self.assertEqual(guest.release_filesystem('/owned/xfs', False, None), (False, None, []))
            self.assertEqual(len(call.call_args_list), 2)

    def test_loop_detach_acknowledgement_is_not_kernel_absence(self):
        with patch.object(guest, 'call', return_value=SimpleNamespace(stdout=b'{"loopdevices":[{"name":"/dev/loop9"}]}')):
            self.assertEqual(guest.release_filesystem('/owned/xfs', False, '/dev/loop9'), (False, '/dev/loop9', ['LOOP_DETACH']))

    def test_group_retry_requires_terminated_clean_boot_and_matching_last_start(self):
        vm = {'lastStartTimestamp': 'start', 'lastStopTimestamp': 'stop'}
        final = {'state': 'TERMINATED', 'startCount': 1}
        preservation = {**vm, 'status': 'TERMINATED'}
        cleanup = {'session': 'session', 'keyRemoved': True, 'ownedProcesses': [], 'uploadCleanupPassed': True,
                   'transportCleanupPassed': True, 'nativeRan': False, 'securityFailure': False}
        stages = [{'kind': 'initial-containment', 'data': [{'kind': 'containmentChecksPassed', 'data': True}]}]
        preflight.require_group_closed_boot(vm, final, preservation, cleanup, stages, 'session')
        for field, value in [('nativeRan', True), ('securityFailure', True), ('keyRemoved', False), ('ownedProcesses', [1])]:
            with self.assertRaisesRegex(RuntimeError, 'AUTHORIZED_GROUP_PREVIOUS_BOOT_UNPROVEN'):
                preflight.require_group_closed_boot(vm, final, preservation, {**cleanup, field: value}, stages, 'session')
        with self.assertRaisesRegex(RuntimeError, 'AUTHORIZED_GROUP_PREVIOUS_BOOT_UNPROVEN'):
            preflight.require_group_closed_boot({**vm, 'lastStartTimestamp': 'external'}, final, preservation, cleanup, stages, 'session')

    def test_small_transfer_chunks_are_hashed_and_bounded(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); payload = bytes(range(256))*1025; source = root/'bundle.tgz'; source.write_bytes(payload)
            plan = package.split_transfer_bundle(source, root, chunk_bytes=65536)
            self.assertEqual(plan['version'], 2)
            self.assertEqual(len(plan['parts']), 5)
            self.assertEqual(b''.join((root/p['name']).read_bytes() for p in plan['parts']), payload)
            self.assertTrue(all(p['bytes'] <= 65536 for p in plan['parts']))
    def test_clean_upload_boot_requires_real_containment_owned_cleanup_and_exact_last_boot(self):
        vm = {'lastStartTimestamp': '2026-11-04T03:09:46.451-08:00', 'lastStopTimestamp': '2026-11-04T03:14:19.803-08:00'}
        final = {'state': 'TERMINATED', 'startCount': 1, 'verifier': {'verificationPassed': False}}
        preservation = {**vm, 'status': 'TERMINATED'}
        cleanup = {'state': 'TERMINATED', 'keyRemoved': True, 'nativeRan': False, 'bundleAssembled': False,
                   'uploadCleanupPassed': True, 'transportCleanupPassed': True, 'ownedProcesses': []}
        stages = [{'kind': 'initial-containment', 'data': [{'kind': 'containmentChecksPassed', 'data': True}]},
                  {'kind': 'upload-cleanup-passed', 'data': True}, {'kind': 'transport-cleanup-passed', 'data': True}]
        preflight.require_clean_upload_stopped_boot(vm, final, preservation, cleanup, stages)
        for field, value in [('keyRemoved', False), ('nativeRan', True), ('bundleAssembled', True), ('ownedProcesses', [1])]:
            with self.assertRaisesRegex(RuntimeError, 'CLEAN_UPLOAD_BOOT_UNPROVEN'):
                preflight.require_clean_upload_stopped_boot(vm, final, preservation, {**cleanup, field: value}, stages)
        for extra in [{'kind': 'guest-stream'}, {'kind': 'transport-operation-complete', 'data': {'stage': 'native-runtime'}}]:
            with self.assertRaisesRegex(RuntimeError, 'CLEAN_UPLOAD_BOOT_UNPROVEN'):
                preflight.require_clean_upload_stopped_boot(vm, final, preservation, cleanup, stages+[extra])
        with self.assertRaisesRegex(RuntimeError, 'INTERVENING_BOOT_INVALIDATES_MASK_EVIDENCE'):
            preflight.require_clean_upload_stopped_boot({**vm, 'lastStopTimestamp': 'other'}, final, preservation, cleanup, stages)

    def test_backend_only_stopped_boot_binds_exact_last_failed_start_and_no_guest_work(self):
        vm = {'lastStartTimestamp': '2026-11-04T02:04:43.264-08:00', 'lastStopTimestamp': '2026-11-04T02:07:27.471-08:00'}
        final = {'state': 'TERMINATED', 'startCount': 1, 'verifier': {'verificationPassed': False}}
        preservation = {**vm, 'status': 'TERMINATED'}
        cleanup = {'state': 'TERMINATED', 'keyRemoved': True, 'nativeRan': False,
                   'completedGuestCommands': 0, 'transportCleanupPassed': True, 'ownedTransportProcesses': []}
        stages = [{'kind': 'transport-cleanup-passed', 'data': True}]
        preflight.require_backend_only_stopped_boot(vm, final, preservation, cleanup, stages)
        for field, value in [('keyRemoved', False), ('completedGuestCommands', 1), ('nativeRan', True), ('ownedTransportProcesses', [1])]:
            with self.assertRaisesRegex(RuntimeError, 'TRANSPORT_ONLY_BOOT_UNPROVEN'):
                preflight.require_backend_only_stopped_boot(vm, final, preservation, {**cleanup, field: value}, stages)
        with self.assertRaisesRegex(RuntimeError, 'INTERVENING_BOOT_INVALIDATES_MASK_EVIDENCE'):
            preflight.require_backend_only_stopped_boot({**vm, 'lastStartTimestamp': 'different'}, final, preservation, cleanup, stages)

    def test_authorization_one_write_claim_follows_backend_proof_and_is_not_replayed(self):
        now = datetime.datetime.now(datetime.timezone.utc)
        vm = {'id': '1495688738560510510', 'status': 'RUNNING', 'lastStartTimestamp': 'boot'}
        preview = {'username': 'fixture', 'publicKeySha256': 'hash', 'knownHostsSha256': 'pin',
                   'metadataFingerprint': 'fingerprint', 'authorizationSource': 'os-login',
                   'authorizationVerified': False, 'publicKeyFile': '/fixture/key.pub'}
        proof = {'instanceId': vm['id'], 'project': preflight.PROJECT, 'zone': preflight.ZONE,
                 'instance': preflight.NAME, 'providerLastStart': 'boot', 'requestedAt': 'request',
                 'checkedAt': now.isoformat(), 'banner': 'SSH-2.0-fixture'}
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for name, value in [('backend-ready.json', proof), ('identity-preview.json', preview), ('start-request.json', {'requestedAt': 'request'})]:
                (root/name).write_text(json.dumps(value))
            with patch.object(preflight, 'ROOT', root), patch.object(preflight, 'read', return_value=vm), \
                 patch.object(preflight, 'transport_readiness', side_effect=[preview, {**preview, 'authorizationVerified': True}]), \
                 patch.object(preflight.subprocess, 'run', return_value=SimpleNamespace(returncode=0, stdout=b'{}', stderr=b'')) as write, \
                 patch('sys.stdout', new=io.StringIO()):
                preflight.authorize_after_backend()
                self.assertEqual(write.call_count, 1)
                self.assertTrue(json.loads((root/'transport-readiness.json').read_text())['registeredThisSession'])
            with patch.object(preflight, 'ROOT', root), patch.object(preflight, 'read', return_value=vm), \
                 patch.object(preflight, 'transport_readiness', return_value=preview), \
                 patch.object(preflight.subprocess, 'run') as write:
                with self.assertRaises(FileExistsError):
                    preflight.authorize_after_backend()
                write.assert_not_called()

    def test_key_registration_requires_fresh_same_boot_iap_banner(self):
        now = datetime.datetime.now(datetime.timezone.utc)
        vm = {'id': '1495688738560510510', 'status': 'RUNNING', 'lastStartTimestamp': 'boot'}
        start = {'requestedAt': 'request'}
        proof = {'instanceId': vm['id'], 'project': preflight.PROJECT, 'zone': preflight.ZONE,
                 'instance': preflight.NAME, 'providerLastStart': 'boot', 'requestedAt': 'request',
                 'checkedAt': now.isoformat(), 'banner': 'SSH-2.0-fixture'}
        preflight.require_backend_proof(proof, start, vm, now)
        for field, value in [('instanceId', 'other'), ('providerLastStart', 'old'), ('requestedAt', 'old'),
                ('banner', 'not ssh'), ('checkedAt', (now-datetime.timedelta(seconds=31)).isoformat())]:
            with self.assertRaisesRegex(RuntimeError, 'FRESH_IAP_BACKEND_PROOF_REQUIRED'):
                preflight.require_backend_proof({**proof, field: value}, start, vm, now)
        with self.assertRaisesRegex(RuntimeError, 'FRESH_IAP_BACKEND_PROOF_REQUIRED'):
            preflight.require_backend_proof(proof, start, {**vm, 'status': 'TERMINATED'}, now)

    def test_transport_only_stopped_boot_requires_exact_lifecycle_and_no_completed_guest_command(self):
        vm = {'lastStartTimestamp': '2026-11-03T04:27:42.077-08:00', 'lastStopTimestamp': '2026-11-03T04:29:04.039-08:00'}
        final = {'state': 'TERMINATED', 'startCount': 1, 'verifier': {'verificationPassed': False}}
        preservation = {**vm, 'status': 'TERMINATED'}
        cleanup = {'state': 'TERMINATED', 'keyRemoved': True, 'guestCommandsCompleted': 0, 'nativeRan': False,
                   'ownedSocketDirectoryAbsent': True, 'ownedTransportProcesses': []}
        stages = [{'kind': 'transport-operation-failed', 'data': {'stage': 'initial-containment', 'code': 'SSH_UNAUTHORIZED',
                   'exitCode': 255, 'stdoutBytes': 0, 'partialOutput': False}}]
        preflight.require_transport_only_stopped_boot(vm, final, preservation, cleanup, stages)
        for changed in ({**vm, 'lastStartTimestamp': 'different'}, {**vm, 'lastStopTimestamp': 'different'}):
            with self.assertRaisesRegex(RuntimeError, 'INTERVENING_BOOT_INVALIDATES_MASK_EVIDENCE'):
                preflight.require_transport_only_stopped_boot(changed, final, preservation, cleanup, stages)
        for extra in ('transport-operation-complete', 'guest-stream', 'initial-containment', 'upload-preparation'):
            with self.assertRaisesRegex(RuntimeError, 'TRANSPORT_ONLY_BOOT_UNPROVEN'):
                preflight.require_transport_only_stopped_boot(vm, final, preservation, cleanup, stages+[{'kind': extra}])
        with self.assertRaisesRegex(RuntimeError, 'TRANSPORT_ONLY_BOOT_UNPROVEN'):
            preflight.require_transport_only_stopped_boot(vm, final, preservation, {**cleanup, 'keyRemoved': False}, stages)

    def test_cloud_preflight_requires_real_roundtrip_and_exact_current_transport_sources(self):
        proof = {key: True for key in ('passed', 'cleanupPassed', 'firstGuestCommandPassed', 'subsequentCommandsPassed',
                 'sharedConnectionReused', 'connectionClosedCleanly', 'hostKeyMismatchRejected', 'fixtureKeysRemoved', 'serverStopped', 'linuxLifecycleTestsPassed')}
        proof.update(artifact={'interruptedTransferRecovered': True}, compiledAdapterSha256='adapter-hash',
                     sourceFiles={'tests/native/acceptance-transport.cjs': 'transport-hash', 'tests/native/acceptance-controller.cjs': 'controller-hash'})
        receipt = {'transportRoundtripPassed': True, 'transportRoundtrip': proof}
        preflight.require_local_transport(receipt, 'transport-hash', 'controller-hash', 'adapter-hash')
        for key in ('passed', 'cleanupPassed', 'firstGuestCommandPassed', 'subsequentCommandsPassed',
                    'sharedConnectionReused', 'connectionClosedCleanly', 'hostKeyMismatchRejected', 'fixtureKeysRemoved', 'serverStopped', 'linuxLifecycleTestsPassed'):
            with self.assertRaisesRegex(RuntimeError, 'REAL_LOCAL_SSH_ROUNDTRIP_REQUIRED'):
                preflight.require_local_transport({**receipt, 'transportRoundtrip': {**proof, key: False}}, 'transport-hash', 'controller-hash', 'adapter-hash')
        for value, transport, controller in [({}, 'transport-hash', 'controller-hash'),
                (receipt, 'changed-source', 'controller-hash'), (receipt, 'transport-hash', 'changed-controller'),
                ({**receipt, 'transportRoundtrip': {**proof, 'artifact': {}}}, 'transport-hash', 'controller-hash')]:
            with self.assertRaisesRegex(RuntimeError, 'REAL_LOCAL_SSH_ROUNDTRIP_REQUIRED'):
                preflight.require_local_transport(value, transport, controller, 'adapter-hash')
        with self.assertRaisesRegex(RuntimeError, 'REAL_LOCAL_SSH_ROUNDTRIP_REQUIRED'):
            preflight.require_local_transport(receipt, 'transport-hash', 'controller-hash', 'changed-adapter')

    def test_os_login_readiness_uses_posix_identity_and_requires_matching_unexpired_key(self):
        now = datetime.datetime(2026, 11, 3, tzinfo=datetime.timezone.utc)
        vm = {'metadata': {'items': [{'key': 'enable-oslogin', 'value': 'TRUE'}, {'key': 'block-project-ssh-keys', 'value': 'TRUE'}]}}
        profile = {'posixAccounts': [{'primary': True, 'username': 'fixture_user', 'operatingSystemType': 'LINUX'}],
                   'sshPublicKeys': {'fixture': {'key': 'ssh-ed25519 fixture-key comment', 'expirationTimeUsec': str(int((now.timestamp()+1800)*1000000))}}}
        value = preflight.assess_ssh_authorization(vm, {}, profile, 'ssh-ed25519 fixture-key local', now)
        self.assertEqual(value['authorizationSource'], 'os-login')
        self.assertEqual(value['username'], 'fixture_user')
        self.assertFalse(value['keyPermanent'])
        with self.assertRaisesRegex(RuntimeError, 'SSH_AUTHORIZATION_REQUIRED'):
            preflight.assess_ssh_authorization(vm, {}, profile, 'ssh-ed25519 unauthorized', now)
        profile['sshPublicKeys']['fixture']['expirationTimeUsec'] = str(int((now.timestamp()-1)*1000000))
        with self.assertRaisesRegex(RuntimeError, 'SSH_AUTHORIZATION_EXPIRED'):
            preflight.assess_ssh_authorization(vm, {}, profile, 'ssh-ed25519 fixture-key', now)
        profile['sshPublicKeys']['fixture']['expirationTimeUsec'] = '0'
        self.assertTrue(preflight.assess_ssh_authorization(vm, {}, profile, 'ssh-ed25519 fixture-key', now)['keyPermanent'])

    def test_readiness_never_falls_back_to_project_keys_or_root(self):
        now = datetime.datetime.now(datetime.timezone.utc)
        project = {'commonInstanceMetadata': {'items': [{'key': 'ssh-keys', 'value': 'fixture_user:ssh-ed25519 fixture-key'}]}}
        with self.assertRaisesRegex(RuntimeError, 'SSH_AUTHORIZATION_REQUIRED'):
            preflight.assess_ssh_authorization({}, project, {}, 'ssh-ed25519 fixture-key', now)
        vm = {'metadata': {'items': [{'key': 'ssh-keys', 'value': 'root:ssh-ed25519 fixture-key'}]}}
        with self.assertRaisesRegex(RuntimeError, 'SSH_IDENTITY_INVALID'):
            preflight.assess_ssh_authorization(vm, {}, {}, 'ssh-ed25519 fixture-key', now)

    def test_prior_containment_distinguishes_transport_diagnostics_from_guest_lines(self):
        error = {'kind': 'initial-containment', 'data': {'attempt': 0, 'category': 'CONNECT_TIMEOUT'}}
        proof = {'kind': 'initial-containment', 'data': [{'kind': 'containmentChecksPassed', 'data': True}]}
        self.assertTrue(preflight.latest_containment([error, proof]))
        self.assertFalse(preflight.latest_containment([error]))
        self.assertFalse(preflight.latest_containment([{'kind': 'initial-containment', 'data': ['unexpected']}]))

    def test_transfer_parts_reassemble_exact_bytes_and_refuse_overwrite(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / 'bundle.tar.gz'
            payload = bytes(range(251))*17
            source.write_bytes(payload)
            plan = package.split_transfer_bundle(source, root)
            self.assertEqual(plan['bundleSha256'], hashlib.sha256(payload).hexdigest())
            self.assertEqual(plan['bundleBytes'], len(payload))
            self.assertEqual(b''.join((root / p['name']).read_bytes() for p in plan['parts']), payload)
            for part in plan['parts']:
                self.assertEqual(hashlib.sha256((root / part['name']).read_bytes()).hexdigest(), part['sha256'])
            with self.assertRaises(FileExistsError):
                package.split_transfer_bundle(source, root)

    def manifest(self):
        return {'executorImage': 'sha256:'+'a'*64,
                'fixtureImages': {'postgres:17-alpine': 'sha256:'+'b'*64, 'quay.io/minio/minio:latest': 'sha256:'+'c'*64}}

    def test_checks_all_exact_transferred_ids_without_pull(self):
        calls = []
        def docker(*args):
            calls.append(args)
            return SimpleNamespace(stdout=(args[2]+'\n').encode())
        guest.verify_fixture_images(self.manifest(), docker)
        self.assertEqual(len(calls), 3)
        self.assertTrue(all(args[:2] == ('image', 'inspect') for args in calls))

    def test_mutable_tags_cannot_trigger_registry_fallback(self):
        value = self.manifest(); value['fixtureImages']['postgres:17-alpine'] = 'postgres:17-alpine'
        with self.assertRaisesRegex(RuntimeError, 'FIXTURE_IMAGE_ID_INVALID'):
            guest.verify_fixture_images(value, lambda *args: self.fail('Must reject before Docker access'))

    def test_missing_or_changed_cached_image_fails_closed(self):
        with self.assertRaisesRegex(RuntimeError, 'OFFLINE_FIXTURE_IMAGE_MISSING_OR_CHANGED'):
            guest.verify_fixture_images(self.manifest(), lambda *args: SimpleNamespace(stdout=b'sha256:'+b'd'*64))

    def test_command_diagnostics_keep_categories_without_argv_or_stderr_secrets(self):
        result = SimpleNamespace(returncode=1, stdout=b'', stderr=b'unauthorized credential=private-test-value')
        process = SimpleNamespace(returncode=result.returncode, pid=123, communicate=lambda **_opts: (result.stdout, result.stderr))
        with patch.object(guest.subprocess, 'Popen', return_value=process), patch.object(guest, 'emit') as emit:
            with self.assertRaisesRegex(RuntimeError, 'COMMAND_FAILED_DOCKER'):
                guest.call(['/usr/bin/docker', 'private-argument-value'])
        kind, detail = emit.call_args.args
        self.assertEqual(kind, 'nativeCommandFailure')
        self.assertEqual(detail['cause'], 'unauthorized credential=[REDACTED]')
        self.assertEqual(detail['indicators'], ['unauthorized'])
        self.assertEqual(detail['pid'], detail['processGroup'])
        self.assertEqual(detail['exitCode'], 1)
        self.assertNotIn('private-argument-value', json.dumps(detail))

    def test_cleanup_return_alone_cannot_claim_native_quota_reclamation(self):
        from unittest.mock import Mock
        runtime = Mock(); runtime.project.return_value = 42
        runtime.usage.return_value = {'used': 1, 'hard': 16}
        with patch.object(guest, 'emit') as emit:
            with self.assertRaisesRegex(RuntimeError, 'POST_CLEANUP_QUOTA_NOT_ZERO'):
                guest.verified_reclaimed(runtime, {}, {'id': 'operation'}, 'fixture')
            emit.assert_not_called()


class ArchiveIdentityTests(unittest.TestCase):
    def archive(self, platform='amd64', corrupt=False):
        blobs = {}
        def add(value):
            data = json.dumps(value).encode()
            digest = 'sha256:'+hashlib.sha256(data).hexdigest()
            blobs['blobs/sha256/'+digest.split(':')[1]] = data
            return digest
        config = add({'os': 'linux', 'architecture': platform, 'config': {'Entrypoint': ['/fixed']}})
        manifest = add({'config': {'digest': config}})
        source = add({'manifests': [{'digest': manifest, 'platform': {'os': 'linux', 'architecture': platform}}]})
        if corrupt: blobs['blobs/sha256/'+config.split(':')[1]] += b' '
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode='w') as target:
            for name, data in blobs.items():
                member = tarfile.TarInfo(name); member.size = len(data)
                target.addfile(member, io.BytesIO(data))
        buffer.seek(0)
        return tarfile.open(fileobj=buffer), source, config

    def test_index_digest_is_not_classic_store_image_id(self):
        archive, source, config = self.archive()
        with archive:
            actual, value = package.archive_image_identity(archive, source)
        self.assertNotEqual(source, config)
        self.assertEqual(actual, config)
        self.assertEqual(value['config']['Entrypoint'], ['/fixed'])

    def test_changed_config_cannot_keep_the_original_identity(self):
        archive, source, _ = self.archive(corrupt=True)
        with archive, self.assertRaisesRegex(RuntimeError, 'DIGEST_MISMATCH'):
            package.archive_image_identity(archive, source)

    def test_incompatible_platform_fails_before_lookup(self):
        archive, source, _ = self.archive(platform='arm64')
        with archive, self.assertRaisesRegex(RuntimeError, 'PLATFORM_AMBIGUOUS'):
            package.archive_image_identity(archive, source)


if __name__ == '__main__':
    unittest.main()
