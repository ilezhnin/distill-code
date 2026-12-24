"""Invented admission fixtures. No WSL changes, provider calls or private tasks."""
import contextlib
import errno
import importlib.machinery
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import stat
import subprocess
import sys
import tempfile
import tarfile
import threading
import time
import types
import unittest


def load_source(name, path):
    """Loads an extensionless helper script as a module; `load_module` is
    gone from current Python, so this is the spec route it stood for."""
    loader = importlib.machinery.SourceFileLoader(name, str(path))
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader(name, loader))
    sys.modules[name] = module
    loader.exec_module(module)
    return module

sys.dont_write_bytecode = True

# fcntl is Linux-only. Tests replace its boundary with a thread lock; production
# source still calls real flock and cgroup kernel files inside Linux.
if sys.platform == 'win32':
    sys.modules['fcntl'] = types.SimpleNamespace()
source = Path(__file__).parent.parent / 'src-tauri/resources/benchmark-sandbox/bench-budget'
budget = load_source('benchmark_budget_fixture', str(source))
unpack = load_source('benchmark_unpack_fixture', str(source.with_name('bench-unpack')))
production_scratch_headroom = budget.scratch_headroom
production_state = budget.STATE
production_stop = budget.stop
production_child_group = budget.child_group
production_os = budget.os
MIB = 1024 ** 2


class BudgetTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        root = Path(self.temporary.name)
        budget.STATE = root / 'leases'
        budget.REAPER_LOG = budget.STATE / 'reaper.err'
        budget.REAPER_PID = root / 'reaper.pid'
        budget.ROOT = root / 'groups'
        # Windows checkouts cannot make a root-owned 0644 file; the setting
        # path reports one, as the sandbox does.
        class RootOwned(type(Path())):
            def lstat(self):
                super().lstat()
                return types.SimpleNamespace(st_mode=stat.S_IFREG | 0o644, st_uid=0)
        budget.HEAVY_CAP = RootOwned(root / 'heavy-cap')
        budget.PEAKS = root / 'peaks.json'
        budget.PEAKS_BACKUP = root / 'peaks.json.bak'
        budget.USAGE = root / 'job-usage.jsonl'
        production_cores = budget.sandbox_cores
        self.addCleanup(setattr, budget, 'sandbox_cores', production_cores)
        production_guest = budget.guest_cores
        self.addCleanup(setattr, budget, 'guest_cores', production_guest)
        # The host's own /proc/stat must not decide: no guest sample unless a
        # test writes one.
        budget.PROC_STAT = root / 'guest-stat'
        budget.STATE.mkdir()
        budget.ROOT.mkdir()
        (budget.ROOT / 'memory.current').write_text('0')
        (budget.ROOT / 'pids.current').write_text('0')
        budget.setup = lambda: None
        budget.scratch_headroom = production_scratch_headroom
        self.headroom = (28, 20)
        self.busy = 0
        self.applied = []
        budget.apply_limits = lambda: self.applied.append('applied')
        self.pool = types.SimpleNamespace(f_bavail=8*budget.GIB//4096, f_frsize=4096, f_favail=131072,
                                          f_blocks=8*budget.GIB//4096, f_files=131072)
        budget.os = types.SimpleNamespace(**vars(production_os))
        budget.os.statvfs = lambda _path: self.pool
        budget.os.getloadavg = lambda: (1.5, 0.75, 0.25)
        budget.os.cpu_count = lambda: 16
        guest = {'/proc/meminfo': root / 'guest-meminfo', '/proc/pressure/cpu': root / 'guest-pressure',
                 '/proc/pressure/memory': root / 'guest-memory-pressure'}
        budget.Path = lambda value: guest.get(value, Path(value))
        (root / 'guest-meminfo').write_text('MemAvailable: 33554432 kB\n')
        self.lock = threading.Lock()
        budget.locked = lambda: self.lock
        self.groups = []
        def child_group(name, *limits):
            self.groups.append((name, limits))
            (budget.ROOT / name).mkdir()
        budget.child_group = child_group
        budget.stop = lambda groups, patient=True: [shutil.rmtree(budget.ROOT / name, ignore_errors=True) for name in groups]

    def tearDown(self):
        self.temporary.cleanup()

    def gate(self, ram=None, commit=None, disk=57, age=0, busy=None):
        ram = self.headroom[0] if ram is None else ram
        commit = self.headroom[1] if commit is None else commit
        busy = self.busy if busy is None else busy
        # Every gate carries a later time than the one before, as the host's
        # do: the smoothing ring keeps each gate time once, and two gates
        # made within one clock tick counted as one sample.
        self.gated = max(getattr(self, 'gated', 0) + 1, int(time.time() * 1000))
        return f'{self.gated-age},{ram*budget.GIB},{commit*budget.GIB},{disk*budget.GIB},{busy}'

    def roomy(self):
        # Capacity tests run on a host whose Windows headroom covers every
        # claim; the Windows floors have their own tests.
        self.headroom = (60, 60)

    def learn(self, **peaks):
        budget.PEAKS.write_text(json.dumps({kind: [value] * budget.PEAK_SAMPLES for kind, value in peaks.items()}))

    def measure(self, cores):
        # What the benchmark jobs use now, as the CPU samples would show it.
        budget.sandbox_cores = lambda: cores

    def load(self, share):
        # The Windows host's CPU busy share the gate reports from now on, the
        # smoothing ring started afresh so earlier samples do not average in.
        self.busy = round(share * 1000)
        (budget.STATE / budget.HOST_CPU).unlink(missing_ok=True)

    def unmeasured(self):
        # A host that reports no CPU sample: the summed-ceilings rule decides.
        self.load(1.001)

    def settle(self, kinds=None):
        # Every running job (of `kinds`) was admitted long enough ago that its
        # scratch use shows in the free space instead of its reservation, and
        # its CPU use in the samples.
        for path in budget.STATE.glob('lease-*.json'):
            row = json.loads(path.read_text())
            if kinds is None or row['kind'] in kinds:
                row['admitted'] = time.time() - 300
                path.write_text(json.dumps(row))

    def lapse(self, resource):
        # The room kept of `resource` for refused jobs is ten seconds old.
        state = budget.priority_state()
        for entry in state[resource].values():
            entry[0] = time.time() - 1
        (budget.STATE / 'priority.json').write_text(json.dumps(state))

    def admit(self, kind, identifier, gate=None, continuing=False):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            budget.reserve(kind, identifier, int(time.time()*1000)+60000, gate or self.gate(), 0, continuing)
        return json.loads(output.getvalue())

    def reserve(self, kind, identifier, gate=None, continuing=False):
        return self.admit(kind, identifier, gate, continuing)['token']

    def test_status_reports_the_dynamic_policy_and_its_fixed_aggregate(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            budget.status()
        lines = output.getvalue().splitlines()
        for line in ('budget admission measured-load-v1', 'budget heavy-cap off', 'budget memory 25769803776',
                     'budget cpu 1500000/100000', 'budget swap 0', 'budget pids 16512',
                     'budget disk dynamic 8589934592', 'budget inodes dynamic 131072',
                     'budget io 1073741824/268435456',
                     'budget job-io heavy 134217728/33554432 prep 134217728/33554432 light 33554432/8388608'):
            self.assertIn(line, lines)

    def test_before_any_peak_is_learned_a_wave_starts_at_full_parallelism(self):
        # Repository sessions claim 3 GiB, half their ceiling, and checks
        # 1 GiB, a quarter of theirs, until eight are recorded; every other
        # class its ceiling. Six sessions fit beside room for one check and
        # one preparation, then memory holds the seventh.
        self.roomy()
        self.measure(1.0)
        for n in range(6):
            self.reserve('repository', f'fictional-{n}')
            self.settle()
        with self.assertRaisesRegex(BlockingIOError, 'memory the running jobs claim'):
            self.reserve('repository', 'fictional-seventh')
        self.assertEqual(budget.expected_memory('repository', budget.peaks()), 3 * budget.GIB)
        self.assertEqual(budget.expected_memory('check', budget.peaks()), budget.GIB)
        # Checks and preparation take the room attempts leave.
        self.reserve('check', 'fictional-check')
        self.reserve('prep', 'fictional-prep')

    def test_learned_peaks_admit_as_many_light_jobs_as_memory_and_load_allow(self):
        self.roomy()
        self.learn(text=500 * MIB, repository=2 * budget.GIB, check=budget.GIB, prep=256 * MIB)
        self.assertEqual(budget.expected_memory('text', budget.peaks()), 625 * MIB)
        self.assertEqual(budget.expected_memory('prep', budget.peaks()), 320 * MIB)
        for name in ('fictional-a', 'fictional-b'):
            self.reserve('repository', name)
        for n in range(12):
            self.reserve('text', f'fictional-text-{n}')
        # A running job claims what it really uses when that is more.
        (budget.ROOT / 'session-fictional-a' / 'memory.current').write_text(str(6 * budget.GIB))
        claims = sum(budget.claim(row, budget.peaks()) for row in budget.receipts())
        self.assertEqual(claims, 6 * budget.GIB + int(2.5 * budget.GIB) + 12 * 625 * MIB)
        # Light jobs stop when their ceiling and a supervisor no longer fit.
        self.busy = 950
        with self.assertRaisesRegex(BlockingIOError, 'measured CPU load'):
            self.reserve('text', 'fictional-text-over-load')

    def test_light_work_uses_free_cores_above_the_old_percentage_line(self):
        self.roomy()
        self.measure(0.0)
        budget.guest_cores = lambda: 0.0
        self.busy = 850
        # 2.4 idle CPUs cover a one-CPU model listing and its supervisor.
        self.reserve('text', 'fictional-listing')
        self.busy = 950
        # Only 0.8 CPUs remain: a new job cannot take the supervisor's CPU.
        with self.assertRaisesRegex(BlockingIOError, 'light-job admission line'):
            self.reserve('prep', 'fictional-over-capacity')

    def test_without_a_host_sample_the_summed_ceilings_rule_still_decides(self):
        self.roomy()
        self.unmeasured()
        self.learn(repository=budget.GIB, check=budget.GIB, browser=512 * MIB)
        # Sessions busy with twelve CPUs leave the measured rule no room;
        # the ceiling rule of earlier builds still admits three on eight
        # cores (sixteen threads), leaving one check's two CPUs.
        self.measure(12.0)
        for name in ('fictional-a', 'fictional-b', 'fictional-c'):
            self.assertEqual(self.admit('repository', name)['admission']['admittedBy'], 'ceilings')
        with self.assertRaisesRegex(BlockingIOError, 'CPU cores the host leaves free'):
            self.reserve('repository', 'fictional-d')
        # A check still fits today's line; past it, timed jobs count their
        # ceilings against the logical CPUs and the sessions' allowances, and
        # the weights give them the CPU first.
        self.assertEqual(self.admit('check', 'fictional-check')['admission']['admittedBy'], 'ceilings')
        self.assertEqual(self.admit('browser', 'fictional-browser')['admission']['admittedBy'], 'measured')

    def test_repository_sessions_are_admitted_by_measured_use_without_a_count(self):
        # Owner decision 2026-10-17: no fixed number of sessions; the measured
        # CPUs, the memory claims and guard and the pressure lines decide.
        # Without a host sample, by the summed-ceilings rule.
        self.roomy()
        self.unmeasured()
        self.learn(repository=budget.GIB, check=budget.GIB, prep=256 * MIB)
        self.measure(1.0)
        records = []
        for n in range(9):
            records.append(self.admit('repository', f'fictional-{n}')['admission'])
            self.settle()
        self.assertEqual([record['admittedBy'] for record in records], ['ceilings'] * 3 + ['measured'] * 6)
        self.assertEqual(records[-1]['repositorySessions'], 8)
        self.assertEqual(records[-1]['sessionBurst'], 0.5)
        # Checks beside them: each takes its two CPUs from the logical line
        # the sessions' allowances leave (15 - 9 x 0.5 = 10.5: five checks).
        for n in range(5):
            self.reserve('check', f'fictional-check-{n}')
        with self.assertRaisesRegex(BlockingIOError, 'CPU cores'):
            self.reserve('check', 'fictional-check-5')

    def test_heavy_jobs_start_while_the_smoothed_host_load_stays_below_seventy_percent(self):
        # Owner, 10-18: not cautious around 40 %, cautious past 70 %. No sum
        # of reservations: two checks and a session at 69 % still start.
        self.roomy()
        self.learn(repository=budget.GIB, check=budget.GIB)
        self.load(0.69)
        for kind, name in (('repository', 'fictional-a'), ('check', 'fictional-check'), ('repository', 'fictional-b')):
            self.assertEqual(self.admit(kind, name)['admission']['admittedBy'], 'load')
            self.settle()
        self.load(0.70)
        with self.assertRaisesRegex(BlockingIOError, r'\(70%\) is at or above the 70% line'):
            self.reserve('repository', 'fictional-c')
        # One busy second among quiet ones does not hold a start: the gate
        # samples of the last 30 s are averaged.
        self.load(0.40)
        self.reserve('repository', 'fictional-quiet')
        self.settle()
        self.busy = 950
        self.reserve('repository', 'fictional-spike')
        self.settle()
        self.assertAlmostEqual(budget.host_busy_smoothed({}), (0.40 + 0.95) / 2, places=3)
        # A sample older than the window counts no more.
        ring = json.loads((budget.STATE / budget.HOST_CPU).read_text())
        (budget.STATE / budget.HOST_CPU).write_text(json.dumps(
            [[at - budget.LOAD_WINDOW - 1, value] for at, value in ring]))
        self.assertIsNone(budget.host_busy_smoothed({}))

    def test_the_tasks_of_many_sessions_hold_no_job_back(self):
        # The process budget stops a runaway: what many sessions hold leaves
        # room for the next job, whose own ceiling still has to fit.
        self.roomy()
        self.learn(repository=budget.GIB)
        (budget.ROOT / 'pids.current').write_text('6000')
        self.reserve('repository', 'fictional-among-many')
        ceiling = budget.CLASSES['repository'][2]
        (budget.ROOT / 'pids.current').write_text(str(budget.AGGREGATE_PIDS - ceiling + 1))
        with self.assertRaisesRegex(BlockingIOError, 'process budget'):
            self.reserve('repository', 'fictional-beside-a-runaway')

    def test_every_admission_decision_is_logged_with_what_it_measured(self):
        self.roomy()
        self.learn(repository=budget.GIB)
        self.load(0.30)
        self.reserve('repository', 'fictional-logged')
        self.load(0.80)
        with self.assertRaises(BlockingIOError):
            self.reserve('repository', 'fictional-refused')
        entries = [json.loads(line) for line in (budget.STATE / budget.DECISIONS).read_text().splitlines()]
        admitted, refused = entries[-2], entries[-1]
        self.assertEqual((admitted['id'], admitted['outcome'], admitted['reason']), ('fictional-logged', 'admitted', 'load'))
        self.assertEqual((refused['id'], refused['outcome']), ('fictional-refused', 'refused'))
        self.assertIn('at or above the 70% line', refused['reason'])
        for entry, busy in ((admitted, 0.30), (refused, 0.80)):
            self.assertEqual(entry['hostCpuSmoothed'], busy)
            self.assertEqual(entry['loadLine'], budget.LOAD_LINE)
            for key in ('freshHeavy', 'heavyJobs', 'claimedMemory', 'expectedMemory', 'hostCpuBusy',
                        'repositoryRoom', 'keptMemory', 'keptRepository'):
                self.assertIn(key, entry)
        # The log keeps its newest lines once it grows past its size.
        budget.DECISION_BYTES, budget.DECISION_LINES = 2000, 3
        try:
            for n in range(20):
                budget.log_decision('text', f'fictional-{n}', 'admitted', 'measured')
            lines = (budget.STATE / budget.DECISIONS).read_text().splitlines()
            self.assertLessEqual(len(lines), 3 + 20)
            self.assertEqual(json.loads(lines[-1])['id'], 'fictional-19')
        finally:
            budget.DECISION_BYTES, budget.DECISION_LINES = 1024 * 1024, 2000

    def test_a_paired_check_that_waited_for_cpus_past_its_limit_is_measured_as_the_hosts(self):
        # Under more load a paired check may run past bench-judge's limit
        # (exit 124, the candidate's fail). If its leaves waited for CPUs other
        # jobs held more than a tenth of its run, the run was the host's.
        leaf = budget.ROOT / 'check-fictional-pair'
        leaf.mkdir()
        (leaf / 'cpu.pressure').write_text('some avg10=0.00 avg60=0.00 avg300=0.00 total=3000000\n')
        (leaf / 'cpu.max').write_text('max 100000\n')
        (leaf / 'cpu.stat').write_text('usage_usec 1000000\nnr_throttled 0\nthrottled_usec 0\n')
        started = time.time() - 10
        waited = budget.timed_out_wait(['check-fictional-pair', 'probe-fictional-pair'], 0, started)
        self.assertAlmostEqual(waited, 0.3, places=2)
        self.assertGreater(waited, budget.STALL_LINE)
        # Nothing readable: no verdict either way.
        self.assertIsNone(budget.timed_out_wait(['probe-fictional-gone'], 0, started))
        self.assertIsNone(budget.timed_out_wait(['check-fictional-pair'], None, started))

    def test_a_burst_of_starts_waits_for_the_samples_where_they_leave_no_room(self):
        # On a busy host a wave start admits three heavy jobs, then waits
        # until the samples can show what they take; jobs the samples show
        # cost nothing more.
        self.roomy()
        self.learn(repository=budget.GIB, check=budget.GIB, prep=256 * MIB)
        self.measure(1.0)
        self.load(0.375)
        admitted = 0
        while True:
            try:
                self.reserve('repository', f'fictional-new-{admitted}')
            except BlockingIOError as busy:
                self.assertIn('may not show in the measured load yet', str(busy))
                break
            admitted += 1
        self.assertEqual(admitted, budget.RAMP_MAX)
        self.settle()
        for n in range(8):
            self.reserve('repository', f'fictional-settled-{n}')
            self.settle()

    def test_a_quiet_host_takes_a_longer_burst_but_never_past_the_line(self):
        # 16 CPUs, a line at 11.2. At 10 % load 1.6 are busy: four new jobs at
        # their two-CPU ceilings fit below the line (1.6 + 8 = 9.6), a fifth
        # would not (11.6).
        self.roomy()
        self.learn(repository=budget.GIB, check=budget.GIB, prep=256 * MIB)
        self.measure(1.0)
        self.load(0.10)

        def burst(name):
            for n in range(20):
                try:
                    self.reserve('repository', f'{name}-{n}')
                except BlockingIOError as busy:
                    self.assertIn('may not show in the measured load yet', str(busy))
                    self.assertIn('no room below the 70% line', str(busy))
                    return n
            self.fail('nothing held the burst')
        self.assertEqual(burst('fictional-first'), 4)
        # Sixteen seconds on the four use what they may: 60 % of the host is
        # busy. The five samples their own asks left outweigh the one that
        # shows it, so the mean says 18 % and the ceilings keep a fifth out.
        for path in budget.STATE.glob('lease-*.json'):
            row = json.loads(path.read_text())
            row['admitted'] -= 16
            path.write_text(json.dumps(row))
        ring = json.loads((budget.STATE / budget.HOST_CPU).read_text())
        self.assertEqual(len(ring), 5)
        (budget.STATE / budget.HOST_CPU).write_text(json.dumps([[at - 16, value] for at, value in ring]))
        self.busy = 600
        self.assertEqual(burst('fictional-second'), 0)
        self.assertLess(budget.host_busy_smoothed({}), 0.20)
        # Once they have run a while the samples show them, and what those
        # say counts, whatever the ceilings.
        self.settle()
        self.load(0.60)
        self.assertEqual(burst('fictional-third'), budget.RAMP_MAX)

    def test_the_room_kept_for_a_waiting_check_ends_when_it_gets_in(self):
        # A check refused CPUs holds new repository attempts back. Until now
        # they waited out the whole hold, although the check had started a
        # second after it was refused.
        self.roomy()
        self.learn(repository=budget.GIB, check=budget.GIB)
        self.measure(1.0)
        self.load(0.75)
        for name in ('fictional-check', 'fictional-check-later'):
            with self.assertRaisesRegex(BlockingIOError, 'at or above the 70% line'):
                self.reserve('check', name)
        self.load(0.30)
        # The first check gets in; the one refused after it still waits, and
        # its room is kept.
        self.reserve('check', 'fictional-check')
        with self.assertRaisesRegex(BlockingIOError, 'a check waits for CPUs first'):
            self.reserve('repository', 'fictional-attempt')
        self.reserve('check', 'fictional-check-later')
        self.assertFalse(budget.priority_waiting('repository'))
        self.reserve('repository', 'fictional-attempt')

    def test_only_the_waiting_job_itself_ends_the_room_kept_for_it(self):
        self.roomy()
        self.learn(repository=budget.GIB, check=budget.GIB, text=512 * MIB)
        self.measure(1.0)
        self.headroom = (3, 60)
        with self.assertRaisesRegex(BlockingIOError, 'available RAM'):
            self.reserve('pair', 'fictional-pair')
        self.headroom = (60, 60)
        # Another preparation, or a question that reserves nothing, takes
        # nothing from the pair that waits for memory.
        self.reserve('prep', 'fictional-prep')
        with contextlib.redirect_stdout(io.StringIO()):
            budget.reserve('pair', 'fictional-pair', int(time.time() * 1000) + 60000, self.gate(), 0, False, True)
        self.assertTrue(budget.priority_waiting('text'))
        self.reserve('pair', 'fictional-pair')
        self.assertFalse(budget.priority_waiting('text'))

    def test_a_job_that_gets_in_leaves_the_room_of_another_that_still_waits(self):
        # A pair and then a preparation are refused memory. The preparation
        # gets in first: the pair's larger need stays kept, also from what
        # asks before the pair asks again.
        self.roomy()
        self.learn(repository=budget.GIB, check=budget.GIB, text=512 * MIB, pair=4 * budget.GIB)
        self.measure(1.0)
        self.headroom = (3, 60)
        for kind in ('pair', 'prep'):
            with self.assertRaisesRegex(BlockingIOError, 'available RAM'):
                self.reserve(kind, f'fictional-{kind}')
        self.headroom = (60, 60)
        kept = budget.kept_room('text', budget.peaks())[0]
        self.reserve('prep', 'fictional-prep')
        self.assertEqual(budget.kept_room('text', budget.peaks())[0], kept)
        self.assertGreater(kept, budget.expected_memory('prep', budget.peaks()))
        self.reserve('pair', 'fictional-pair')
        self.assertEqual(budget.kept_room('text', budget.peaks())[0], 0)

    def test_a_check_scratch_refuses_still_keeps_its_room(self):
        self.roomy()
        self.learn(repository=budget.GIB, check=budget.GIB)
        self.measure(1.0)
        self.load(0.75)
        with self.assertRaisesRegex(BlockingIOError, 'at or above the 70% line'):
            self.reserve('check', 'fictional-check')
        self.load(0.30)
        roomy, self.pool = self.pool, types.SimpleNamespace(**{**vars(self.pool), 'f_bavail': 0})
        with self.assertRaisesRegex(BlockingIOError, 'scratch has insufficient'):
            self.reserve('check', 'fictional-check')
        self.pool = roomy
        with self.assertRaisesRegex(BlockingIOError, 'a check waits for CPUs first'):
            self.reserve('repository', 'fictional-attempt')
        self.reserve('check', 'fictional-check')
        self.reserve('repository', 'fictional-attempt')

    def test_cpu_pressure_and_check_stalls_hold_new_sessions(self):
        self.roomy()
        self.learn(repository=budget.GIB, check=budget.GIB, prep=256 * MIB)
        self.measure(1.0)
        for name in ('fictional-a', 'fictional-b', 'fictional-c'):
            self.reserve('repository', name)
        self.settle()
        # A job whose tasks waited for CPUs other jobs held for more than a
        # tenth of the sampled seconds holds new sessions beyond the ceiling
        # rule.
        def sampled(before, now):
            at = time.time()
            (budget.STATE / 'cpu.json').write_text(json.dumps([
                [at - 10, 0, None, {'session-fictional-b': before}],
                [at - 0.5, 0, None, {'session-fictional-b': now}]]))
        sampled(0, 1_500_000)
        with self.assertRaisesRegex(BlockingIOError, 'CPU pressure in the sandbox'):
            self.reserve('repository', 'fictional-d')
        sampled(0, 500_000)
        self.assertAlmostEqual(budget.job_pressure(), 0.05 / 0.95, places=3)
        record = self.admit('repository', 'fictional-d')['admission']
        self.assertEqual(record['admittedBy'], 'load')
        # 10-17: a check at its own cpu.max ceiling (it starts as many workers
        # as the guest has CPUs) read as pressure and held every session,
        # preparation and text attempt. Its throttled time is its own.
        leaf = budget.ROOT / 'check-fictional-busy'
        leaf.mkdir()
        (leaf / 'cpu.pressure').write_text('some avg10=95.00 avg60=1.00 avg300=1.00 total=4000000\n')
        (leaf / 'cpu.max').write_text('200000 100000\n')
        (leaf / 'cpu.stat').write_text('usage_usec 8000000\nnr_throttled 39\nthrottled_usec 54600000\n')
        self.assertEqual(budget.leaf_wait(leaf), 100_000)
        # Its throttled_usec, summed over every CPU's runqueue, can exceed the
        # wall time; what it waited outside its throttled periods still counts.
        (leaf / 'cpu.stat').write_text('usage_usec 8000000\nnr_throttled 1\nthrottled_usec 40000000\n')
        self.assertEqual(budget.leaf_wait(leaf), 3_900_000)
        # The supervisors' own control group never counts.
        (budget.ROOT / 'control').mkdir()
        (budget.ROOT / 'control' / 'cpu.pressure').write_text('some avg10=40.00 avg60=1.00 avg300=1.00 total=9\n')
        self.assertNotIn('control', budget.leaf_waits())
        self.assertEqual(budget.leaf_waits()['check-fictional-busy'], 3_900_000)
        # Checks that waited for CPUs hold new sessions too, while their
        # stalls are recent; older ones, and the old format, hold nothing.
        (budget.STATE / 'stalls.json').write_text(json.dumps([[time.time(), 0.3]] * 10))
        with self.assertRaisesRegex(BlockingIOError, 'CPU pressure in the sandbox'):
            self.reserve('repository', 'fictional-e')
        (budget.STATE / 'stalls.json').write_text(json.dumps([[time.time() - budget.STALL_WINDOW - 1, 0.3]] * 10))
        self.assertIsNone(budget.recent_stall())
        (budget.STATE / 'stalls.json').write_text(json.dumps([0.1125, 0.2143]))
        self.assertIsNone(budget.recent_stall())

    def test_measured_memory_use_or_pressure_holds_new_attempts(self):
        # The smaller initial claims are guarded by what the sandbox uses:
        # above 70 % of the admission memory, or with memory pressure above a
        # tenth, no attempt starts; checks and preparations still do.
        self.roomy()
        (budget.ROOT / 'memory.current').write_text(str(17 * budget.GIB))
        for kind in ('repository', 'text'):
            with self.assertRaisesRegex(BlockingIOError, 'memory in use or memory pressure'):
                self.reserve(kind, f'fictional-{kind}')
        self.reserve('check', 'fictional-check')
        self.reserve('prep', 'fictional-prep')
        (budget.ROOT / 'memory.current').write_text(str(15 * budget.GIB))
        pressure = budget.Path('/proc/pressure/memory')
        pressure.write_text('some avg10=12.50 avg60=1.00 avg300=1.00 total=9\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n')
        with self.assertRaisesRegex(BlockingIOError, 'memory in use or memory pressure'):
            self.reserve('text', 'fictional-text')
        pressure.write_text('some avg10=4.00 avg60=1.00 avg300=1.00 total=9\n')
        self.reserve('text', 'fictional-text')
        self.assertEqual(budget.guest_pressure('memory'), 0.04)
        # Page cache is not in use: a wave's cache, reparented from finished
        # jobs, fills the root's memory.current long before reclaim; anonymous,
        # shared and kernel memory are what the guard counts.
        (budget.ROOT / 'memory.current').write_text(str(18 * budget.GIB))
        stat = budget.ROOT / 'memory.stat'
        stat.write_text(f'anon {4 * budget.GIB}\nfile {13 * budget.GIB}\nkernel {budget.GIB // 2}\nshmem 1024\n')
        self.reserve('text', 'fictional-cached')
        stat.write_text(f'anon {16 * budget.GIB}\nfile {budget.GIB}\nkernel {budget.GIB // 2}\nshmem 1024\n')
        with self.assertRaisesRegex(BlockingIOError, 'memory in use or memory pressure'):
            self.reserve('text', 'fictional-anonymous')
        # Kernels before 5.18 report kernel memory in parts.
        stat.write_text(f'anon {15 * budget.GIB}\nfile 0\nkernel_stack {budget.GIB}\nslab {budget.GIB}\n')
        self.assertEqual(budget.memory_in_use(), 17 * budget.GIB)

    def test_a_later_workflow_step_goes_ahead_of_new_attempts(self):
        # Its earlier steps are paid for: the room kept for waiting jobs and
        # the CPU pressure and check-stall guards hold new attempts, not it;
        # memory and the Windows floors still bound it.
        self.roomy()
        self.learn(repository=budget.GIB, text=512 * MIB, check=budget.GIB, prep=256 * MIB)
        self.measure(1.0)
        budget.hold('memory', time.time() + 60, budget.ADMISSION_MEMORY)
        with self.assertRaisesRegex(BlockingIOError, 'waits for room first'):
            self.reserve('text', 'fictional-new-text')
        record = self.admit('text', 'fictional-step-text', continuing=True)['admission']
        self.assertTrue(record['continuing'])
        budget.release_holds('')
        # A queued job keeps only the room it was refused: an attempt starts
        # beside a queue whose head asked for nothing it would take.
        ticket = budget.STATE / ('wait-' + 'b' * 32 + '.json')
        ticket.write_text(json.dumps({'pid': budget.os.getpid(), 'start': budget.proc_identity(budget.os.getpid()),
                                      'deadline': time.time() + 60, 'created': time.time_ns()}))
        self.reserve('repository', 'fictional-new-queued')
        self.reserve('repository', 'fictional-step-queued', continuing=True)
        ticket.unlink()
        for n in range(6):
            self.reserve('repository', f'fictional-{n}')
            self.settle()
        # A job whose tasks wait for CPUs other jobs hold keeps new sessions
        # out, not a later step.
        at = time.time()
        (budget.STATE / 'cpu.json').write_text(json.dumps([
            [at - 10, 0, None, {'session-fictional-0': 0}],
            [at - 0.5, 0, None, {'session-fictional-0': 3_000_000}]]))
        with self.assertRaisesRegex(BlockingIOError, 'CPU pressure'):
            self.reserve('repository', 'fictional-new-pressed')
        self.reserve('repository', 'fictional-step-pressed', continuing=True)
        (budget.STATE / 'cpu.json').unlink()
        self.settle()
        # Memory still bounds it, and a refused later step holds new attempts
        # back so it takes the next freed room.
        (budget.ROOT / 'memory.current').write_text('0')
        budget.ADMISSION_MEMORY, production_memory = 12 * budget.GIB, budget.ADMISSION_MEMORY
        try:
            with self.assertRaisesRegex(BlockingIOError, 'memory the running jobs claim'):
                self.reserve('repository', 'fictional-step-full', continuing=True)
        finally:
            budget.ADMISSION_MEMORY = production_memory
        self.assertEqual(budget.priority_waiting('text'), 'a check or preparation waits for room first')

    def test_a_judge_fits_beside_repository_attempts_that_leave_a_new_text_attempt_no_room(self):
        # Six repository sessions claim 19.5 of 23 GiB. A new text attempt
        # also leaves room for one more repository attempt, which would not
        # fit either, so it waits. A judge grades an answer already paid for
        # and comes in as continuing work, needing only its own room.
        self.roomy()
        self.learn(repository=2600 * MIB, text=512 * MIB, check=256 * MIB, prep=256 * MIB)
        self.measure(1.0)
        for n in range(6):
            self.reserve('repository', f'fictional-repository-{n}')
            self.settle()
        with self.assertRaisesRegex(BlockingIOError, 'memory the running jobs claim'):
            self.reserve('text', 'fictional-new-text')
        record = self.admit('text', 'fictional-judge', continuing=True)['admission']
        self.assertTrue(record['continuing'])

    def test_a_group_that_vanishes_has_stopped(self):
        # The job's supervisor and the reaper remove groups too, so a group
        # can go between bench-kill's test and its kill write, or between
        # observe's and stop()'s reads. That is a stopped group, not a failed
        # cleanup: g6 lost attempts to "cgroup.kill: No such file or directory".
        gone = budget.ROOT / 'session-fictional-gone'
        self.assertFalse(budget.populated(gone))
        budget.stop = production_stop
        self.assertTrue(budget.stop(['session-fictional-gone']))
        self.assertIsNone(budget.observe('session', 'fictional-gone'))
        bash = shutil.which('bash') if sys.platform != 'win32' else next(
            (str(path) for path in (Path(r'C:\Program Files\Git\bin\bash.exe'),) if path.exists()), None)
        if bash is None:
            self.skipTest('no POSIX bash for bench-kill')
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            group = work / 'cgroups' / 'session-fictional'
            group.mkdir(parents=True)
            (group / 'cgroup.procs').write_text('')
            # The observation is where the group goes: its supervisor removes
            # it meanwhile.
            observe = work / 'observe'
            observe.write_text(f'#!/bin/bash\nrm -rf "{group.as_posix()}"\n', newline='\n')
            observe.chmod(0o755)
            killer = work / 'bench-kill'
            killer.write_text(source.with_name('bench-kill').read_text()
                              .replace('/sys/fs/cgroup/distill-bench', (work / 'cgroups').as_posix())
                              .replace('/usr/local/sbin/bench-budget', observe.as_posix()),
                              newline='\n')
            stopped = subprocess.run([bash, killer.as_posix(), 'session', 'fictional'],
                                     capture_output=True, text=True, timeout=60)
            self.assertEqual(stopped.returncode, 0, stopped.stderr)
            self.assertNotIn('No such file', stopped.stderr)
            self.assertFalse(group.exists())

    def test_a_group_with_exiting_tasks_is_left_for_the_next_reap(self):
        # cgroup.procs can read empty while exiting tasks still populate the
        # group, and rmdir then fails with EBUSY. That must not fail another
        # job's admission: the expired lease stays until its group is gone.
        import errno as errnos
        busy = {'count': 0}

        class Group(type(Path())):
            def rmdir(self):
                if busy['count']:
                    busy['count'] -= 1
                    raise OSError(errnos.EBUSY, 'Device or resource busy', str(self))
                shutil.rmtree(self)
        budget.ROOT = Group(budget.ROOT)
        budget.stop = production_stop
        budget.RMDIR_RETRY, production_retry = 0.2, budget.RMDIR_RETRY
        self.addCleanup(setattr, budget, 'RMDIR_RETRY', production_retry)
        leaf = budget.ROOT / 'session-fictional-old'
        leaf.mkdir()
        (leaf / 'cgroup.procs').write_text('')
        (leaf / 'cgroup.events').write_text('populated 0\nfrozen 0\n')
        lease = budget.STATE / ('lease-' + 'c' * 32 + '.json')
        lease.write_text(json.dumps({'pid': 2 ** 30, 'start': 'gone', 'deadline': time.time() + 60, 'kind': 'text',
                                     'id': 'fictional-old', 'groups': ['session-fictional-old'], 'memory': 0,
                                     'cpu': 1, 'pids': 1, 'lane': 'light'}))
        busy['count'] = 10 ** 6
        self.assertEqual(budget.receipts(), [])
        self.assertTrue(lease.exists() and leaf.exists())
        self.assertIn('busy_since', json.loads(lease.read_text()))
        # Once found busy it is tried once per reap, without the wait.
        busy['count'] = 1
        self.assertEqual(budget.receipts(), [])
        self.assertTrue(lease.exists() and leaf.exists())
        # Free at last: removed, and the lease goes.
        self.assertEqual(budget.receipts(), [])
        self.assertFalse(lease.exists() or leaf.exists())
        # Busy for a moment only on a first stop: removed on the retry.
        again = budget.ROOT / 'session-fictional-brief'
        again.mkdir()
        (again / 'cgroup.procs').write_text('')
        busy['count'] = 2
        self.assertTrue(budget.stop(['session-fictional-brief']))
        self.assertFalse(again.exists())
        # Exiting tasks show in cgroup.events even when cgroup.procs is empty.
        exiting = budget.ROOT / 'session-fictional-exiting'
        exiting.mkdir()
        (exiting / 'cgroup.procs').write_text('')
        (exiting / 'cgroup.events').write_text('populated 1\nfrozen 0\n')
        self.assertTrue(budget.populated(exiting))
        (exiting / 'cgroup.events').unlink()
        self.assertFalse(budget.populated(exiting))
        shutil.rmtree(exiting)

    def test_a_process_in_the_root_group_is_named_not_waited_for(self):
        # The kernel refuses to enable controllers while a process sits in
        # the parent group itself; that lasts, so it must not read as the
        # transient EBUSY the app requeues on.
        import errno as errnos
        parent = budget.ROOT / 'fictional-parent'
        parent.mkdir()
        (parent / 'cgroup.subtree_control').write_text('cpu\n')
        production_write = budget.write
        self.addCleanup(setattr, budget, 'write', production_write)

        def write(path, value):
            if path.name == 'cgroup.subtree_control':
                raise OSError(errnos.EBUSY, 'Device or resource busy', str(path))
            production_write(path, value)
        budget.write = write
        with self.assertRaises(RuntimeError) as refused:
            budget.enable_controllers(parent)
        self.assertIn('capability_missing: a process sits in', str(refused.exception))
        self.assertNotIn('Errno 16', str(refused.exception))
        # Enabled already: nothing is written.
        (parent / 'cgroup.subtree_control').write_text('cpu io memory pids\n')
        budget.enable_controllers(parent)

    def test_a_stuck_or_vanishing_group_never_fails_or_stalls_another_call(self):
        # A task that survives cgroup.kill keeps its group populated for
        # minutes; bench-kill removes groups outside the broker lock. Neither
        # may fail a reserve, and a group already found stuck costs no wait.
        budget.stop = production_stop
        stuck = budget.ROOT / 'session-fictional-stuck'
        stuck.mkdir()
        (stuck / 'cgroup.procs').write_text('4711\n')
        (stuck / 'cgroup.events').write_text('populated 1\nfrozen 0\n')
        lease = budget.STATE / ('lease-' + 'd' * 32 + '.json')
        lease.write_text(json.dumps({'pid': 2 ** 30, 'start': 'gone', 'deadline': time.time() + 60, 'kind': 'text',
                                     'id': 'fictional-stuck', 'groups': ['session-fictional-stuck'], 'memory': 0,
                                     'cpu': 1, 'pids': 1, 'lane': 'light', 'busy_since': time.time() - 60}))
        started = time.monotonic()
        self.assertEqual(budget.receipts(), [])
        self.assertLess(time.monotonic() - started, 0.5)
        self.assertTrue(lease.exists() and stuck.exists())
        # A group that vanished, or vanishes, is gone, not an error.
        self.assertFalse(budget.populated(budget.ROOT / 'session-fictional-gone'))
        self.assertTrue(budget.stop(['session-fictional-gone']))
        shutil.rmtree(stuck)
        lease.unlink()

    def test_the_first_admission_after_boot_waits_for_the_scratch_mount(self):
        # The boot command's bench-net may still be mounting the scratch disk
        # when the app's first reserve arrives: that waits for bench-net's lock
        # instead of failing with "findmnt -M /srv/bench exit 1".
        lock = Path(self.temporary.name) / 'distill-bench-net'
        lock.write_text('')
        production = (budget.NET_LOCK, budget.fcntl, budget.scratch_mount)
        self.addCleanup(lambda: [setattr(budget, name, value) for name, value in
                                 zip(('NET_LOCK', 'fcntl', 'scratch_mount'), production)])
        budget.NET_LOCK = lock
        busy = {'left': 3}

        def flock(_handle, _flags):
            if busy['left']:
                busy['left'] -= 1
                raise BlockingIOError
        budget.fcntl = types.SimpleNamespace(flock=flock, LOCK_SH=1, LOCK_NB=4)
        mounts = [[], ['ext4', '/dev/loop7', 'rw,nosuid,nodev']]
        budget.scratch_mount = lambda: mounts.pop(0) if busy['left'] == 0 or len(mounts) == 2 else []
        self.assertEqual(budget.scratch_mount(), [])
        budget.wait_for_net_setup()
        self.assertEqual(busy['left'], 0)
        self.assertEqual(budget.scratch_mount(), ['ext4', '/dev/loop7', 'rw,nosuid,nodev'])
        # bench-net's own setup never waits for the lock it holds.
        busy['left'] = 5
        budget.os.environ = dict(budget.os.environ, DISTILL_BENCH_NET_LOCKED='1')
        budget.wait_for_net_setup()
        self.assertEqual(busy['left'], 5)

    def test_installing_helpers_stops_the_reaper_that_holds_the_old_code(self):
        # A reaper keeps its helpers in memory and holds its lock, so a fresh
        # one would exit at once after new helpers: install-helpers.sh ends it
        # (found by command line, whatever its era) before setup starts anew.
        proc = Path(self.temporary.name) / 'proc'
        for pid, argv in ((100, [b'/usr/bin/python3', b'/usr/local/sbin/bench-budget', b'reap', b'--daemon']),
                          (101, [b'/usr/bin/python3', b'/usr/local/sbin/bench-budget', b'status']),
                          (102, [b'/bin/bash', b'/usr/local/sbin/bench-run'])):
            (proc / str(pid)).mkdir(parents=True)
            (proc / str(pid) / 'cmdline').write_bytes(b'\0'.join(argv) + b'\0')
        production = (budget.Path, budget.fcntl, budget.signal)
        self.addCleanup(lambda: setattr(budget, 'Path', production[0]) or setattr(budget, 'fcntl', production[1])
                        or setattr(budget, 'signal', production[2]))
        routed = budget.Path
        budget.Path = lambda value: proc if value == '/proc' else routed(value)
        signals = []
        held = {'until': None}

        def kill(pid, sent):
            signals.append((pid, sent))
            if sent == held['until']:
                held['until'] = 'free'

        def flock(_handle, _flags):
            if held['until'] != 'free':
                raise BlockingIOError
        budget.os.kill = kill
        budget.signal = types.SimpleNamespace(SIGTERM='TERM', SIGKILL='KILL')
        budget.fcntl = types.SimpleNamespace(flock=flock, LOCK_EX=2, LOCK_NB=4)
        budget.REAPER_PID.write_text('17\n')
        held['until'] = 'TERM'
        self.assertEqual(budget.stop_reaper(), 1)
        self.assertEqual(signals, [(100, 'TERM')])
        self.assertFalse(budget.REAPER_PID.exists())
        # One that ignores SIGTERM is killed after five seconds.
        signals.clear()
        held['until'] = 'KILL'
        clock = {'now': 0.0}
        budget.time = types.SimpleNamespace(time=time.time, sleep=lambda s: clock.update(now=clock['now'] + s),
                                            monotonic=lambda: clock['now'])
        self.addCleanup(setattr, budget, 'time', time)
        self.assertEqual(budget.stop_reaper(), 1)
        self.assertEqual(signals, [(100, 'TERM'), (100, 'KILL')])

    def test_a_reaper_that_keeps_failing_gives_way_and_says_why(self):
        # A failure that lasts must not hide behind a live pid: after twelve
        # failed passes the reaper removes its pid and exits, so bench-net
        # starts a fresh one, and its bounded log names the error.
        (budget.ROOT / 'control').mkdir()
        sleeps = []

        def reap_pass():
            raise ValueError('an owner file nobody can read')
        production = (budget.reap_pass, budget.time, budget.fcntl, sys.argv)

        def restore():
            budget.reap_pass, budget.time, budget.fcntl, sys.argv = production
            vars(budget).pop('open', None)
        self.addCleanup(restore)
        budget.reap_pass = reap_pass
        budget.time = types.SimpleNamespace(time=time.time, monotonic=time.monotonic, sleep=sleeps.append)
        budget.fcntl = types.SimpleNamespace(flock=lambda *_: None, LOCK_EX=2, LOCK_NB=4)
        budget.open = lambda *_args, **_options: io.StringIO()
        sys.argv = ['bench-budget', 'reap', '--daemon']
        self.assertEqual(budget.reap(), 70)
        self.assertEqual(len(sleeps), budget.REAPER_FAILURES - 1)
        self.assertFalse(budget.REAPER_PID.exists())
        self.assertEqual(budget.reaper_state(), 'down')
        log = budget.REAPER_LOG.read_text().splitlines()
        self.assertEqual(len(log), budget.REAPER_LOG_LINES - 8)
        self.assertIn('pass failed (12/12): ValueError: an owner file nobody can read', log[-1])
        # The log stays bounded however long the failures go on.
        for _ in range(3 * budget.REAPER_LOG_LINES):
            budget.note_reaper('invented failure')
        kept = len(budget.REAPER_LOG.read_text().splitlines())
        self.assertTrue(budget.REAPER_LOG_LINES <= kept <= 2 * budget.REAPER_LOG_LINES, kept)

    def test_bench_net_takes_the_fast_path_only_for_the_reaper_it_started(self):
        # The pid space wraps: a live process under the reaper's old pid is
        # not the reaper unless its start time matches too.
        bash = shutil.which('bash') if sys.platform != 'win32' else next(
            (str(path) for path in (Path(r'C:\Program Files\Git\bin\bash.exe'),) if path.exists()), None)
        if bash is None:
            self.skipTest('no POSIX bash for bench-net')
        with tempfile.TemporaryDirectory() as directory:
            fake = Path(directory)
            for folder in ('run/netns', 'sys/class/net', 'sys/fs/cgroup/distill-bench/control',
                           'proc/sys/kernel/random', 'proc/4711'):
                (fake / folder).mkdir(parents=True)
            (fake / 'run/netns/bench').write_text('')
            (fake / 'sys/class/net/bench0').write_text('')
            # Linux files end lines with \n alone, as the shell reads them.
            (fake / 'proc/sys/kernel/random/boot_id').write_text('invented-boot\n', newline='\n')
            (fake / 'run/distill-bench-net.ready').write_text('invented-boot\n', newline='\n')
            fields = ['S'] + [str(field) for field in range(4, 22)] + ['12345'] + ['0'] * 8
            (fake / 'proc/4711/stat').write_text('4711 (python3 a) b) ' + ' '.join(fields) + '\n', newline='\n')
            net = fake / 'bench-net'
            text = source.with_name('bench-net').read_text()
            # Stop where the full setup would start; only the fast path runs.
            text = text.replace('mkdir -p /run/lock', 'exit 3')
            text = re.sub(r'(?<![\w/.-])/(run|proc|sys)/', lambda m: (fake / m.group(1)).as_posix() + '/', text)
            net.write_text(text, newline='\n')
            for line, expected in (('4711 12345', 0), ('4711 99999', 3), ('4711', 3), ('4712 12345', 3)):
                (fake / 'run/distill-bench-reaper.pid').write_text(line + '\n', newline='\n')
                ran = subprocess.run([bash, net.as_posix()], capture_output=True, text=True, timeout=30)
                self.assertEqual(ran.returncode, expected, (line, ran.stderr))
                self.assertEqual(ran.stderr, '', line)

    def test_a_half_written_state_file_is_set_aside_not_fatal(self):
        # Every writer replaces files whole now, so a file that does not parse
        # and is a minute old was cut short by a crash: readers skip it and set
        # it aside instead of failing every pass. A fresh one is only skipped.
        torn = budget.STATE / ('lease-' + 'e' * 32 + '.json')
        torn.write_text('{"pid": 4')
        old = time.time() - budget.TORN_AFTER - 5
        os.utime(torn, (old, old))
        fresh = budget.STATE / 'wait-fictional.json'
        fresh.write_text('')
        self.assertEqual(budget.receipts(), [])
        self.assertEqual(budget.waiting(), [])
        self.assertFalse(torn.exists())
        self.assertTrue(torn.with_name(torn.name + '.unreadable').exists())
        self.assertTrue(fresh.exists())
        self.assertIn('set aside unreadable ' + torn.name, budget.REAPER_LOG.read_text())
        # A row that parses but lacks what its readers need (another build's
        # schema, an operator's edit) is set aside the same way.
        foreign = budget.STATE / ('lease-' + 'f' * 32 + '.json')
        foreign.write_text(json.dumps({'pid': 4711, 'start': 'x'}))
        os.utime(foreign, (old, old))
        self.assertEqual(budget.receipts(), [])
        self.assertTrue(foreign.with_name(foreign.name + '.unreadable').exists())
        # One unreadable owner does not keep an expired one from its cleanup.
        production_scratch = budget.SCRATCH
        self.addCleanup(setattr, budget, 'SCRATCH', production_scratch)
        budget.SCRATCH = Path(self.temporary.name) / 'scratch'
        owners = budget.SCRATCH / 'owners'
        owners.mkdir(parents=True, exist_ok=True)
        (owners / 'fictional-broken.json').write_text('{"id": ')
        (owners / 'fictional-done.json').write_text(json.dumps({'id': 'fictional-done', 'deadline': 0}))
        cleaned = []
        production_run = budget.subprocess.run
        self.addCleanup(setattr, budget.subprocess, 'run', production_run)
        budget.subprocess.run = lambda command, **_: cleaned.append(command[1]) or types.SimpleNamespace(returncode=0)
        budget.expire_scratch()
        self.assertEqual(cleaned, ['fictional-done'])
        self.assertFalse((owners / 'fictional-done.json').exists())
        self.assertTrue((owners / 'fictional-broken.json').exists())

    def test_the_reaper_survives_a_failed_pass_and_names_itself(self):
        # Once the sandbox is up, bench-net restarts the reaper only after its
        # pid is gone, so one failed pass must not end it.
        (budget.ROOT / 'control').mkdir()
        passes = []

        class Stop(Exception):
            pass

        def reap_pass():
            passes.append('pass')
            if len(passes) == 1:
                raise ValueError('a ticket read while it is written')

        def sleep(_seconds):
            if len(passes) >= 3:
                raise Stop

        production = (budget.reap_pass, budget.time, budget.fcntl, budget.REAPER_PID, sys.argv)

        def restore():
            budget.reap_pass, budget.time, budget.fcntl, budget.REAPER_PID, sys.argv = production
            vars(budget).pop('open', None)
        self.addCleanup(restore)
        budget.reap_pass = reap_pass
        budget.time = types.SimpleNamespace(time=time.time, monotonic=time.monotonic, sleep=sleep)
        budget.fcntl = types.SimpleNamespace(flock=lambda *_: None, LOCK_EX=2, LOCK_NB=4)
        budget.REAPER_PID = budget.STATE / 'reaper.pid'
        budget.open = lambda *_args, **_options: io.StringIO()
        sys.argv = ['bench-budget', 'reap', '--daemon']
        with self.assertRaises(Stop):
            budget.reap()
        self.assertEqual(len(passes), 3)
        # The pid and its start time: a reused pid does not pass as the reaper.
        self.assertEqual(budget.REAPER_PID.read_text().split()[0], str(budget.os.getpid()))
        self.assertEqual(len(budget.REAPER_PID.read_text().split()), 2)
        self.assertIn('pass failed (1/12): ValueError', budget.REAPER_LOG.read_text())
        self.assertIn('recovered after 1 failed passes', budget.REAPER_LOG.read_text())

    def test_cgroup_settings_are_written_only_when_they_differ(self):
        path = budget.ROOT / 'cpu.max'
        path.write_text('100000 100000\n')
        written = []
        production_write = budget.write
        budget.write = lambda target, value: written.append((target.name, value))
        try:
            budget.ensure(path, '100000 100000')
            self.assertEqual(written, [])
            budget.ensure(path, '150000 100000')
            budget.ensure(budget.ROOT / 'missing.max', 5)
            self.assertEqual(written, [('cpu.max', '150000 100000'), ('missing.max', 5)])
        finally:
            budget.write = production_write

    def test_supervisors_get_the_cpu_admission_leaves_them(self):
        # The aggregate is the jobs' 14 CPUs and the supervisors' one, which
        # the logical line already leaves out.
        self.assertEqual(budget.cpu_max(), '1500000 100000')
        self.assertEqual(budget.SUPERVISOR_CPUS, 1)
        self.assertIsNone(budget.job_pressure())

    def test_timed_jobs_weigh_a_hundred_times_a_session(self):
        self.roomy()
        self.learn(repository=budget.GIB, text=512 * MIB, check=budget.GIB, pair=budget.GIB,
                   browser=512 * MIB, prep=256 * MIB)
        for kind in ('repository', 'text', 'check', 'pair', 'browser', 'prep'):
            self.reserve(kind, f'fictional-{kind}')
            self.settle()
        weights = {name: limits[-1] for name, limits in self.groups}
        self.assertEqual(weights, {
            'session-fictional-repository': 100, 'session-fictional-text': 100,
            'check-fictional-check': 10000, 'check-fictional-pair': 10000, 'probe-fictional-pair': 10000,
            'browser-fictional-browser': 10000, 'prep-fictional-prep': 300})

    def test_finished_jobs_record_their_cpu_seconds_and_teach_the_session_burst(self):
        leaf = budget.ROOT / 'session-fictional'
        leaf.mkdir()
        (leaf / 'memory.peak').write_text(str(700 * MIB))
        (leaf / 'cpu.stat').write_text('usage_usec 30000000\nuser_usec 20000000\n')
        budget.record_usage('repository', 'fictional', ['session-fictional'], time.time() - 100)
        entry = json.loads(budget.USAGE.read_text().splitlines()[-1])
        self.assertEqual((entry['kind'], entry['id'], entry['cpuSeconds'], entry['memoryPeak']),
                         ('repository', 'fictional', 30.0, 700 * MIB))
        self.assertAlmostEqual(entry['cores'], 0.3, places=2)
        # Until eight sessions are recorded the allowance is half a core.
        self.assertEqual(budget.session_burst(budget.peaks()), budget.SESSION_BURST)
        for _ in range(budget.PEAK_SAMPLES):
            budget.record_usage('repository', 'fictional', ['session-fictional'], time.time() - 100)
        self.assertAlmostEqual(budget.session_burst(budget.peaks()), 0.3, places=2)
        # Never below a quarter core, never above a session's ceiling.
        for cores, burst in ((0.05, budget.SESSION_BURST_FLOOR), (3.5, 2.0)):
            budget.PEAKS.write_text(json.dumps({'cpu-repository': [cores] * budget.PEAK_SAMPLES}))
            self.assertEqual(budget.session_burst(budget.peaks()), burst)
        # Memory expectations ignore the CPU ring, and the log stays bounded.
        self.assertEqual(budget.expected_memory('repository', budget.peaks()), 3 * budget.GIB)
        budget.USAGE.write_text('{}\n' * (budget.USAGE_LINES + 50))
        budget.record_usage('text', 'fictional', ['session-fictional'], time.time() - 100)
        self.assertEqual(len(budget.USAGE.read_text().splitlines()), budget.USAGE_LINES)

    def test_text_leaves_a_learned_repository_claim_while_repository_runs(self):
        self.roomy()
        self.learn(text=budget.GIB, repository=2 * budget.GIB, check=budget.GIB, prep=256 * MIB)
        repository = self.reserve('repository', 'fictional-repository')

        def fill(prefix):
            count = 0
            while True:
                try:
                    self.reserve('text', f'{prefix}-{count}')
                except BlockingIOError:
                    return count
                count += 1
        # 23 GiB: the repository's 2.5, then per text 1.25 with room for a
        # check, a preparation and one more repository claim.
        self.assertEqual(fill('fictional-text'), 13)
        budget.release(repository)
        self.lapse('repository-active')
        self.assertEqual(fill('fictional-later'), 4)

    def test_a_check_waiting_for_room_holds_back_the_attempts_that_would_take_it(self):
        self.roomy()
        self.learn(repository=budget.GIB, check=budget.GIB, text=512 * MIB, pair=budget.GIB)
        self.measure(1.0)
        for n in range(8):
            self.reserve('repository', f'fictional-{n}')
            self.settle()
        # Five checks, the last three just started.
        for n in range(5):
            self.reserve('check', f'fictional-check-{n}')
            if n < 5 - budget.RAMP_MAX:
                self.settle()
        # The next check waits for CPUs (three heavy jobs just started on a
        # host that is not quiet): repository attempts wait behind it, text
        # attempts do not.
        self.load(0.375)
        with self.assertRaisesRegex(BlockingIOError, 'may not show in the measured load yet'):
            self.reserve('check', 'fictional-check-next')
        self.reserve('text', 'fictional-text')
        self.assertTrue(budget.priority_waiting('repository'))
        self.assertFalse(budget.priority_waiting('text'))
        # A check waiting for memory holds every attempt back.
        self.headroom = (13, 60)
        with self.assertRaisesRegex(BlockingIOError, 'available RAM'):
            self.reserve('pair', 'fictional-pair')
        self.headroom = (60, 60)
        with self.assertRaisesRegex(BlockingIOError, 'waits for room first'):
            self.reserve('text', 'fictional-text-held')
        # The hold lapses on its own once nothing asks again.
        self.lapse('memory')
        self.reserve('text', 'fictional-text-later')

    def assert_waiting_browser_keeps_floor_room(self, floor):
        self.roomy()
        self.learn(repository=512 * MIB, text=256 * MIB)
        self.measure(1.0)
        tokens = []
        for index in range(8):
            tokens.append(self.reserve('repository', f'fictional-running-{index}'))
            self.settle()
        # Eight learned claims use 5 GiB of the 23 GiB Linux admission line.
        # The independent floor has 6 GiB above it: another 640 MiB session
        # fits, but the unlearned browser's 2 GiB does not. A refused browser
        # must keep its room at that floor, not only at the Linux line.
        if floor == 'ram':
            self.headroom = (8, 60)
            reason = 'Windows available RAM'
        elif floor == 'commit':
            self.headroom = (60, 8)
            reason = 'Windows commit headroom'
        else:
            budget.Path('/proc/meminfo').write_text('MemAvailable: 8388608 kB\n')
            reason = 'shared WSL memory'
        with self.assertRaisesRegex(BlockingIOError, reason):
            self.reserve('browser', 'fictional-waiting-browser')
        self.assertEqual(budget.kept_room('repository', budget.peaks())[0], 2 * budget.GIB)
        for kind in ('repository', 'text'):
            with self.subTest(floor=floor, kind=kind), self.assertRaisesRegex(BlockingIOError, reason):
                self.reserve(kind, f'fictional-fresh-{kind}')

        # A later step whose earlier work is paid for retains its existing
        # priority, but it still cannot cross the actual floor itself.
        continuing = self.reserve('repository', 'fictional-continuing', continuing=True)
        with self.assertRaisesRegex(BlockingIOError, reason):
            self.reserve('repository', 'fictional-continuing-too-large', continuing=True)
        budget.release(continuing)

        # Holds expire if their owner stops asking: no durable capacity loss.
        self.lapse('memory')
        expired = self.reserve('repository', 'fictional-after-hold')
        budget.release(expired)
        with self.assertRaisesRegex(BlockingIOError, reason):
            self.reserve('browser', 'fictional-waiting-browser')

        # Enough releases let a small session fit beside the browser's held
        # room, then the browser itself: waiting never blocks disjoint room.
        for token in tokens[:3]:
            budget.release(token)
        record = self.admit('repository', 'fictional-session-beside')['admission']
        self.assertEqual(record['expectedMemory'], 640 * MIB)
        self.assertEqual(record['keptMemory'], 2 * budget.GIB)
        self.reserve('browser', 'fictional-browser-next')

    def test_waiting_browser_keeps_windows_ram_room(self):
        self.assert_waiting_browser_keeps_floor_room('ram')

    def test_waiting_browser_keeps_windows_commit_room(self):
        self.assert_waiting_browser_keeps_floor_room('commit')

    def test_waiting_browser_keeps_shared_guest_memory_room(self):
        self.assert_waiting_browser_keeps_floor_room('guest')

    def test_a_repository_attempt_short_of_memory_holds_new_text_attempts_back(self):
        # Before any peak is learned a text attempt needs 5 GiB of room and a
        # repository attempt 6: text sessions refilling every few minutes
        # would otherwise keep the repository attempt out for good.
        self.roomy()
        texts = [self.reserve('text', f'fictional-text-{n}') for n in range(9)]
        with self.assertRaisesRegex(BlockingIOError, 'memory the running jobs claim'):
            self.reserve('repository', 'fictional-repository')
        self.assertEqual(budget.priority_waiting('text'),
                         'a repository attempt waits for the memory text sessions claim')
        self.assertIsNone(budget.priority_waiting('repository'))
        # A text attempt that would take the repository attempt's room waits.
        budget.release(texts[0])
        with self.assertRaisesRegex(BlockingIOError, 'repository attempt waits for the memory'):
            self.reserve('text', 'fictional-text-refill')
        # One that fits beside it starts.
        for token in texts[1:3]:
            budget.release(token)
        self.reserve('text', 'fictional-text-beside')
        # Checks and preparations are not held by it.
        self.reserve('prep', 'fictional-prep')
        budget.release(next(path.name[6:-5] for path in budget.STATE.glob('lease-*.json')
                            if json.loads(path.read_text())['id'] == 'fictional-prep'))
        self.reserve('repository', 'fictional-repository')
        # Once it is in, the hold is gone.
        self.assertIsNone(budget.priority_waiting('text'))

    def test_asking_before_preparing_reserves_nothing_and_keeps_the_hold(self):
        # A repository attempt asks before its workspace is verified and
        # copied. The answer makes no group or lease; a refusal holds text
        # attempts back as a refused reservation does, and an admission keeps
        # that hold until the reservation itself.
        self.roomy()
        texts = [self.reserve('text', f'fictional-text-{n}') for n in range(9)]
        deadline = int(time.time() * 1000) + 60000

        def ask():
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                budget.reserve('repository', 'fictional-repository', deadline, self.gate(), 0, False, True)
            return json.loads(output.getvalue())
        with self.assertRaisesRegex(BlockingIOError, 'memory the running jobs claim'):
            ask()
        held = 'a repository attempt waits for the memory text sessions claim'
        self.assertEqual(budget.priority_waiting('text'), held)
        for token in texts[:3]:
            budget.release(token)
        leases = sorted(path.name for path in budget.STATE.glob('lease-*.json'))
        self.assertEqual(ask(), {'id': 'fictional-repository', 'class': 'repository',
                                 'deadlineMs': deadline, 'admits': True})
        self.assertEqual(sorted(path.name for path in budget.STATE.glob('lease-*.json')), leases)
        self.assertFalse((budget.ROOT / 'session-fictional-repository').exists())
        self.assertEqual(budget.priority_waiting('text'), held)
        self.reserve('repository', 'fictional-repository')
        self.assertIsNone(budget.priority_waiting('text'))

    def test_a_repository_attempt_text_cannot_make_room_for_holds_nothing(self):
        self.roomy()
        self.learn(repository=9 * budget.GIB // 2)
        for name in ('fictional-a', 'fictional-b', 'fictional-c'):
            self.reserve('repository', name)
        with self.assertRaisesRegex(BlockingIOError, 'memory the running jobs claim'):
            self.reserve('repository', 'fictional-d')
        self.assertIsNone(budget.priority_waiting('text'))
        # A text attempt is refused by memory alone (it would leave no room
        # for another learned repository claim), not by a hold.
        with self.assertRaisesRegex(BlockingIOError, 'memory the running jobs claim'):
            self.reserve('text', 'fictional-text')

    def test_a_queued_sign_in_keeps_only_the_room_it_was_refused(self):
        # A sign-in or probe without a reservation waits in the ticket queue.
        # 19:30 PDT 10-17: any queued job refused every new attempt, so a
        # preparation waiting on the light-job line stopped all repository
        # starts. Now attempts wait only for the room it was refused.
        self.roomy()
        ticket = budget.STATE / ('wait-' + 'a' * 32 + '.json')
        ticket.write_text(json.dumps({'pid': budget.os.getpid(), 'start': budget.proc_identity(budget.os.getpid()),
                                      'deadline': time.time() + 60, 'created': time.time_ns()}))
        for kind in ('text', 'repository', 'check', 'browser', 'prep'):
            self.reserve(kind, f'fictional-{kind}')
        budget.hold('memory', time.time() + 10, budget.ADMISSION_MEMORY)
        with self.assertRaisesRegex(BlockingIOError, 'waits for room first'):
            self.reserve('text', 'fictional-text-behind')
        ticket.unlink()

    def test_the_owners_desktop_load_leaves_four_sessions_and_their_checks(self):
        # The owner keeps Unity and VS Code open (~3 cores) beside Distill and
        # its WebView (~2.3): 5.3 cores outside the VM. The guest's own work
        # (2.0 here, the jobs' 1.5 among it) is inside and not counted twice.
        self.roomy()
        self.learn(**{'repository': budget.GIB, 'check': budget.GIB, 'cpu-repository': 0.41})
        self.measure(1.5)
        budget.guest_cores = lambda: 4.0
        self.busy = 581  # 9.3 of 16 logical CPUs busy on the host
        self.assertAlmostEqual(budget.outside_cores(7.3, 1.5, 2.0), 5.3)
        self.assertAlmostEqual(budget.outside_cores(7.3, 1.5), 5.8)
        for n in range(4):
            self.reserve('repository', f'fictional-{n}')
            self.settle()
        self.reserve('check', 'fictional-check-running')
        # The running check uses its two CPUs: the jobs measure 1.5 + 2, and
        # its ceiling already counts them, so they are not counted twice.
        (budget.ROOT / 'check-fictional-check-running' / 'cpu.stat').write_text('usage_usec 2000000\n')
        self.measure(3.5)
        # 1.5 used + 0.41 x 5 bursts + the running check's 2 + one check's
        # reserve of 2 = 7.55 of the 16 - 6 - 1 = 9 the host leaves.
        record = self.admit('repository', 'fictional-fifth')['admission']
        self.assertEqual((record['cpuCapacity'], record['admittedBy']), (9, 'load'))
        self.assertEqual(record['outsideCpu'], 5.296)
        self.settle(('repository',))
        # A check that waits for CPUs keeps them: a sixth session would take
        # them and waits; the check starts beside the five.
        budget.hold('cpu', time.time() + budget.PRIORITY_HOLD, budget.CHECK_CPUS)
        with self.assertRaisesRegex(BlockingIOError, 'a check waits for CPUs first'):
            self.reserve('repository', 'fictional-sixth')
        self.reserve('check', 'fictional-check-waiting')
        budget.release_holds('')
        # Past 70 % of the host's CPUs nothing heavy starts.
        self.settle()
        self.load(0.75)
        with self.assertRaisesRegex(BlockingIOError, 'at or above the 70% line'):
            self.reserve('repository', 'fictional-sixth')

    def test_a_timing_sensitive_check_keeps_its_ceiling_and_other_jobs_start_by_load(self):
        # A planning lab times its planner on budgets of seconds: one such
        # check runs at a time and keeps its whole ceiling. Another CPU-heavy
        # job starts beside it only while the measured load, with that
        # ceiling held back, still leaves the job its own; light jobs start
        # regardless, and the hold ends with the check's lease.
        self.roomy()
        self.learn(repository=budget.GIB, check=budget.GIB, browser=budget.GIB, pair=budget.GIB)
        self.measure(1.0)
        self.reserve('repository', 'fictional-running')
        self.settle()
        deadline = int(time.time() * 1000) + 60000
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            budget.reserve('check', 'fictional-planning', deadline, self.gate(), 0, False, False, True)
        answer = json.loads(output.getvalue())
        # Its admission records the load it started under, for a later audit.
        self.assertTrue(answer['admission']['timing'])
        self.assertEqual(answer['admission']['sandboxCpu'], 1.0)
        self.assertIn('cpuCapacity', answer['admission'])
        # A second timing check waits for the first and keeps its CPUs from
        # new attempts meanwhile.
        with self.assertRaisesRegex(BlockingIOError, 'timing-sensitive check runs, and another starts after it'):
            budget.reserve('check', 'fictional-planning-second', deadline, self.gate(), 0, False, False, True)
        self.assertEqual(budget.kept_room('repository', budget.peaks())[1], budget.CHECK_CPUS)
        (budget.STATE / 'priority.json').unlink(missing_ok=True)
        # At 60 % host load 6.4 CPUs are free; the check's 2 held back leave
        # 4.4: a session (2) and a browser run (1) start, and a paired check
        # (2) no longer fits beside the two jobs too new to show in the load.
        self.settle()
        self.load(0.6)
        self.reserve('repository', 'fictional-beside')
        self.reserve('browser', 'fictional-browser')
        with self.assertRaisesRegex(BlockingIOError, "keeps its 2 CPUs, and the measured host load leaves 1.4 free CPUs"):
            self.reserve('pair', 'fictional-pair')
        self.reserve('text', 'fictional-text')
        self.reserve('prep', 'fictional-prep')
        # A workflow's later step is admitted the same way.
        self.settle()
        self.reserve('repository', 'fictional-step', continuing=True)
        # Once the check's lease ends, nothing is held back.
        budget.release(answer['token'])
        self.settle()
        self.assertEqual(budget.admit_by_load('pair', 2, [], 0.6, 0, None, None, False, False), 'load')
        # Only a check can be one.
        with self.assertRaisesRegex(RuntimeError, 'only a check'):
            budget.reserve('repository', 'fictional-timed', deadline, self.gate(), 0, False, False, True)

    def test_a_timing_sensitive_check_starts_only_with_its_whole_ceiling_free(self):
        # The measured use must leave its two CPUs free beside the running
        # jobs; an ordinary check starts by its own line meanwhile.
        self.roomy()
        self.learn(check=budget.GIB)
        self.load(0.9)  # 1.6 of 16 CPUs free
        deadline = int(time.time() * 1000) + 60000
        with self.assertRaisesRegex(BlockingIOError, 'free CPUs, not its 2'):
            budget.reserve('check', 'fictional-timed', deadline, self.gate(), 0, False, False, True)
        # Its refusal keeps its CPUs from new attempts, as a waiting check's.
        self.assertEqual(budget.kept_room('repository', budget.peaks())[1], budget.CHECK_CPUS)
        # At half load an ordinary check starts, and the timing check beside
        # it: 8 free less the new check's 2 still leave its 2.
        self.load(0.5)
        self.reserve('check', 'fictional-ordinary')
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            budget.reserve('check', 'fictional-timed-later', deadline, self.gate(), 0, False, False, True)
        self.assertTrue(json.loads(output.getvalue())['admission']['timing'])

    def test_the_timing_ceiling_rule_counts_what_the_samples_do_not_show_yet(self):
        # The samples lag behind jobs admitted moments ago: sessions too new
        # to be measured count at their ceilings, as the running timed jobs
        # do, so a timing check never starts beside work about to take its
        # CPUs. A second timing check waits for the first and keeps its CPUs
        # from new attempts meanwhile.
        self.roomy()
        self.learn(repository=budget.GIB, check=budget.GIB)
        self.measure(1.0)
        for n in range(budget.RAMP_MAX):
            self.reserve('repository', f'fictional-new-{n}')
        self.load(0.6)
        deadline = int(time.time() * 1000) + 60000
        # 6.4 free less three new sessions at 2 CPUs leave 0.4 of its 2.
        with self.assertRaisesRegex(BlockingIOError, 'free CPUs, not its 2'):
            budget.reserve('check', 'fictional-timed', deadline, self.gate(), 0, False, False, True)
        self.settle(('repository',))
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            budget.reserve('check', 'fictional-timed', deadline, self.gate(), 0, False, False, True)
        (budget.STATE / 'priority.json').unlink(missing_ok=True)
        with self.assertRaisesRegex(BlockingIOError, 'timing-sensitive check runs'):
            budget.reserve('check', 'fictional-timed-second', deadline, self.gate(), 0, False, False, True)
        self.assertEqual(budget.kept_room('repository', budget.peaks())[1], budget.CHECK_CPUS)

    def test_a_timing_check_counts_a_fresh_check_on_top_of_the_measured_sessions(self):
        # Settled sessions show in the samples; a check admitted moments ago
        # does not yet. Its ceiling adds to their measured use, so a timing
        # check never starts where the two would leave it less than its own.
        self.roomy()
        self.learn(repository=budget.GIB, check=budget.GIB)
        self.measure(1.0)
        for n in range(3):
            self.reserve('repository', f'fictional-settled-{n}')
        self.settle(('repository',))
        fresh = self.reserve('check', 'fictional-fresh')
        self.load(0.8)
        deadline = int(time.time() * 1000) + 60000
        # 16 x 0.2 free less the fresh check's 2 leaves 1.2 of its 2 CPUs.
        with self.assertRaisesRegex(BlockingIOError, 'free CPUs, not its 2'):
            budget.reserve('check', 'fictional-timed', deadline, self.gate(), 0, False, False, True)
        budget.release(fresh)
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            budget.reserve('check', 'fictional-timed', deadline, self.gate(), 0, False, False, True)
        self.assertTrue(json.loads(output.getvalue())['admission']['timing'])

    def test_reservation_flags_are_named_once_each(self):
        calls = []
        production = budget.reserve
        budget.reserve = lambda *args: calls.append(args)
        self.addCleanup(setattr, budget, 'reserve', production)
        argv = sys.argv
        self.addCleanup(setattr, sys, 'argv', argv)
        budget.os.geteuid = lambda: 0
        for flags, expected in (([], (False, False)), (['timing'], (False, True)),
                                (['continuing', 'timing'], (True, True))):
            sys.argv = ['bench-budget', 'reserve', 'check', 'fictional', '1', 'gate', '0', *flags]
            budget.main()
            self.assertEqual((calls[-1][5], calls[-1][7]), expected)
        for flags in (['timing', 'timing'], ['fast']):
            sys.argv = ['bench-budget', 'reserve', 'check', 'fictional', '1', 'gate', '0', *flags]
            with self.assertRaisesRegex(RuntimeError, 'unsupported benchmark reservation flag'):
                budget.main()

    def test_a_preparation_refused_by_the_light_line_holds_nobody(self):
        # 19:30 PDT 10-17: preparations refused on the light-job line kept
        # the 'cpu' hold armed, so no repository session started for minutes.
        self.roomy()
        self.measure(1.0)
        budget.guest_cores = lambda: 1.0
        self.busy = 950  # Fewer than two of sixteen CPUs remain free.
        with self.assertRaisesRegex(BlockingIOError, 'light-job admission line'):
            self.reserve('prep', 'fictional-prep')
        self.assertNotIn('cpu', budget.priority_state())
        self.assertNotIn('memory', budget.priority_state())
        self.assertIsNone(budget.priority_waiting('repository'))
        # Below the 70 % line a repository session starts by the measured load.
        self.load(0.5)
        record = self.admit('repository', 'fictional-repository')['admission']
        self.assertEqual(record['admittedBy'], 'load')

    def test_a_cancellation_is_never_read_as_a_missing_file(self):
        # SIGHUP's exception used to be a TimeoutError, an OSError: inside a
        # read it passed for a missing file, a dead owner or an empty ring.
        self.assertFalse(issubclass(budget.Cancelled, OSError))

        class Interrupted(type(Path())):
            def read_text(self, *args, **kwargs):
                raise budget.Cancelled('benchmark resource owner cancelled')
        with self.assertRaises(budget.Cancelled):
            budget.readable(Interrupted(budget.STATE / 'lease-fictional.json'))
        budget.PEAKS = Interrupted(budget.PEAKS)
        with self.assertRaises(budget.Cancelled):
            budget.peaks()

    def test_the_guest_cpu_sample_reads_the_vms_work(self):
        stat_file = budget.PROC_STAT
        stat_file.write_text('cpu  1000 0 500 9000 100 50 50 200 0 0\ncpu0 1 2 3 4 5 6 7 8 0 0\n', newline='\n')
        # user + nice + system + irq + softirq, at 100 ticks a second.
        self.assertEqual(budget.guest_work(), (1000 + 0 + 500 + 50 + 50) * 1_000_000 // budget.CLOCK_TICKS)
        stat_file.write_text('intr 1 2 3\n', newline='\n')
        self.assertIsNone(budget.guest_work())
        now = time.time()
        (budget.STATE / 'cpu.json').write_text(json.dumps([[now - 4, 0, 0], [now, 4_000_000, 12_000_000]]))
        self.assertAlmostEqual(budget.sandbox_cores(), 1.0)
        self.assertAlmostEqual(budget.guest_cores(), 3.0)
        # Samples from before the guest was sampled still give the jobs' use.
        (budget.STATE / 'cpu.json').write_text(json.dumps([[now - 4, 0], [now, 4_000_000, None]]))
        self.assertAlmostEqual(budget.sandbox_cores(), 1.0)
        self.assertIsNone(budget.guest_cores())

    def test_unknown_host_cpu_counts_no_load_outside_the_sandbox(self):
        # 1001 (or any share above 1000) is "not sampled": the operator
        # scripts send it, and the line is then the guest's physical cores.
        self.roomy()
        self.busy = 1001
        record = self.admit('repository', 'fictional-a')['admission']
        self.assertIsNone(record['hostCpuBusy'])
        self.assertEqual(record['cpuLine'], 8)
        self.busy = 250
        record = self.admit('text', 'fictional-text')['admission']
        self.assertEqual(record['hostCpuBusy'], 0.25)
        self.assertEqual(record['cpuLine'], 4)

    def test_a_four_field_host_gate_is_refused(self):
        old = f'{int(time.time() * 1000)},{60 * budget.GIB},{60 * budget.GIB},{57 * budget.GIB}'
        with self.assertRaisesRegex(RuntimeError, 'fresh Windows headroom evidence is required'):
            self.reserve('text', 'fictional-text', gate=old)
        bash = shutil.which('bash') if sys.platform != 'win32' else next(
            (str(path) for path in (Path(r'C:\Program Files\Git\bin\bash.exe'),) if path.exists()), None)
        if bash is None:
            self.skipTest('no POSIX bash for bench-run')
        script = source.with_name('bench-run')
        refused = subprocess.run([bash, script.as_posix(), 'login', 'fictional', 'DISTILL_BENCH_HOST_GATE=' + old, '--', 'true'],
                                 capture_output=True, text=True, timeout=30)
        self.assertEqual(refused.returncode, 64, refused.stderr)
        self.assertIn('the host gate needs five fields', refused.stderr)

    def test_the_operator_cap_bounds_cpu_heavy_jobs_and_a_capped_check_goes_next(self):
        self.roomy()
        self.learn(repository=budget.GIB, check=budget.GIB)
        quiet = io.StringIO()
        with contextlib.redirect_stdout(quiet):
            budget.set_heavy_cap('1')
        self.assertEqual(budget.HEAVY_CAP.read_text(), '1\n')
        session = self.reserve('repository', 'fictional-a')
        with self.assertRaisesRegex(BlockingIOError, 'operator caps CPU-heavy benchmark jobs at 1'):
            self.reserve('check', 'fictional-check')
        # The capped check holds new repository sessions, not text ones, so
        # it takes the place the running session frees.
        self.assertTrue(budget.priority_waiting('repository'))
        self.reserve('text', 'fictional-text')
        budget.release(session)
        self.reserve('check', 'fictional-check-next')
        (budget.STATE / 'priority.json').unlink()
        with contextlib.redirect_stdout(quiet):
            budget.set_heavy_cap('off')
        self.assertFalse(budget.HEAVY_CAP.exists())
        self.reserve('check', 'fictional-check')
        for text, cap in (('1', 1), ('8\n', 8), ('off', None), ('off\n', None)):
            self.assertEqual(budget.heavy_cap_from(text), cap)
        for text in ('0', '9', '', 'two', ' 2', '2\n\n', '-1', 'on'):
            with self.assertRaisesRegex(RuntimeError, 'capability_missing:'):
                budget.heavy_cap_from(text)

    def test_admission_records_the_policy_and_what_it_measured(self):
        self.reserve('text', 'fictional-light')
        self.reserve('repository', 'fictional-earlier')
        (budget.ROOT / 'memory.current').write_text(str(3 * budget.GIB))
        self.busy = 125
        record = self.admit('repository', 'fictional-measured', self.gate(ram=60, commit=60))['admission']
        self.assertLess(abs(record.pop('hostGateAgeMs')), 2000)
        self.assertLess(abs(record.pop('hostEvidenceAt') - time.time() * 1000), 2000)
        # No memory.stat in the fixture: the guard read memory.current.
        self.assertEqual((record.pop('memoryInUse'), record.pop('memoryFile')), (3 * budget.GIB, None))
        self.assertEqual(record, {
            'policy': 'measured-load-v1', 'heavyCap': None, 'lane': 'heavy',
            'competing': {'text': 1, 'repository': 1}, 'competingHeavy': 1,
            'reservedMemory': 5 * budget.GIB, 'reservedCpu': 2,
            'memoryCurrent': 3 * budget.GIB, 'guestLoad': [1.5, 0.75, 0.25], 'guestCpus': 16,
            'hostAvailableRam': 60 * budget.GIB, 'hostAvailableCommit': 60 * budget.GIB,
            'guestMemAvailable': 32 * budget.GIB, 'hostCpuBusy': 0.125,
            'expectedMemory': 3 * budget.GIB, 'cpuLine': 6, 'sandboxCpu': None,
            'guestCpu': None, 'outsideCpu': 2.0, 'keptMemory': 0, 'keptCpus': 0,
            'cpuPressure': None, 'checkStall': None, 'cpuCapacity': 13, 'sessionBurst': 0.5,
            'repositorySessions': 1, 'admittedBy': 'load'})

    def test_windows_floors_count_the_claims_not_yet_in_use(self):
        self.learn(repository=2 * budget.GIB)
        gate = self.gate(ram=29, commit=40)
        self.reserve('repository', 'fictional-a', gate)
        self.reserve('repository', 'fictional-b', gate)
        # Nothing has started using memory yet: the third job needs the 2 GiB
        # desktop floor, its own 2.5 GiB and both earlier 2.5 GiB claims.
        with self.assertRaisesRegex(BlockingIOError, 'available RAM .* 2 GiB desktop floor'):
            self.reserve('repository', 'fictional-c', self.gate(ram=9, commit=40))
        # Once both run, their memory already left Windows' available RAM.
        for name in ('session-fictional-a', 'session-fictional-b'):
            (budget.ROOT / name / 'memory.current').write_text(str(int(2.5 * budget.GIB)))
        self.reserve('repository', 'fictional-c', self.gate(ram=5, commit=40))
        with self.assertRaisesRegex(BlockingIOError, 'commit headroom .* 2 GiB floor'):
            self.reserve('text', 'fictional-light', self.gate(ram=28, commit=3))
        with self.assertRaisesRegex(BlockingIOError, 'less than 30 GiB free'):
            self.reserve('text', 'fictional-light', self.gate(ram=28, commit=40, disk=29))

    def test_one_two_or_four_sessions_start_when_their_measured_claims_fit(self):
        self.learn(repository=512 * MIB, check=256 * MIB, prep=256 * MIB)
        recorded = budget.peaks()
        need = budget.expected_memory('repository', recorded)
        kept = budget.kept_room('repository', recorded)[0]
        for count in (1, 2, 4):
            # Even the largest example is below the old 12 GiB host reserve.
            available = budget.HOST_MEMORY_FLOOR + count * need + kept
            self.assertLess(available, 12 * budget.GIB)
            gate = f'{int(time.time()*1000)},{available},{available},{57*budget.GIB},0'
            leases = []
            try:
                for index in range(count):
                    leases.append(self.reserve('repository', f'fictional-{count}-{index}', gate))
                    self.settle()
                with self.assertRaisesRegex(BlockingIOError, 'Windows available RAM'):
                    self.reserve('repository', f'fictional-{count}-excess', gate)
            finally:
                for lease in leases:
                    budget.release(lease)
                # Forget the rejected extra job's temporary priority hold.
                (budget.STATE / 'priority.json').unlink(missing_ok=True)

    def test_finished_jobs_teach_their_class_peak(self):
        (budget.ROOT / 'session-fictional').mkdir()
        for n in range(budget.HELD_RING + 12):
            budget.record_peak('text', ['session-fictional'], (n + 1) * 4 * MIB)
        recorded = budget.peaks()[budget.HELD + 'text']
        self.assertEqual(len(recorded), budget.HELD_RING)
        self.assertEqual((recorded[0], recorded[-1]), (52 * MIB, 560 * MIB))
        # The high mark: the 95th percentile of 52..560 MiB is 536 MiB, plus
        # a quarter. The usual claim: their mean, 306 MiB, plus a quarter.
        self.assertEqual(budget.expected_memory('text', budget.peaks()), 536 * MIB + 536 * MIB // 4)
        self.assertEqual(budget.usual_memory('text', budget.peaks()), 306 * MIB + 306 * MIB // 4)
        # Never above the class ceiling, never below 256 MiB, and the ceiling
        # until eight are recorded.
        self.learn(text=4 * budget.GIB, prep=MIB)
        self.assertEqual(budget.expected_memory('text', budget.peaks()), 2 * budget.GIB)
        self.assertEqual(budget.expected_memory('prep', budget.peaks()), 256 * MIB)
        budget.PEAKS.write_text(json.dumps({'pair': [MIB] * (budget.PEAK_SAMPLES - 1)}))
        self.assertEqual(budget.expected_memory('pair', budget.peaks()), 8 * budget.GIB)
        budget.PEAKS.write_text('not json')
        self.assertEqual(budget.expected_memory('pair', budget.peaks()), 8 * budget.GIB)
        # An unlearned check claims its initial quarter, not its ceiling.
        self.assertEqual(budget.expected_memory('check', budget.peaks()), budget.GIB)
        # Until eight are recorded the usual claim is the initial one too, and
        # it is never above the high mark nor below 256 MiB.
        self.assertEqual(budget.usual_memory('check', budget.peaks()), budget.GIB)
        self.assertEqual(budget.usual_memory('pair', budget.peaks()), 8 * budget.GIB)
        self.learn(text=4 * budget.GIB, prep=MIB)
        self.assertEqual(budget.usual_memory('text', budget.peaks()), 2 * budget.GIB)
        self.assertEqual(budget.usual_memory('prep', budget.peaks()), 256 * MIB)

    def test_a_finished_job_records_the_most_it_held_not_its_page_cache(self):
        # memory.peak counts the page cache of every file a job read or
        # wrote. What the job held at the polls of its run teaches the claim.
        leaf = budget.ROOT / 'session-fictional'
        leaf.mkdir()
        (leaf / 'memory.peak').write_text(str(2 * budget.GIB))
        (leaf / 'cpu.stat').write_text('usage_usec 1000000\n')
        budget.record_peak('repository', [leaf.name], 300 * MIB)
        self.assertEqual(budget.peaks(), {budget.HELD + 'repository': [300 * MIB]})
        # A job that ended before its first poll records its memory.peak.
        budget.record_peak('repository', [leaf.name])
        self.assertEqual(budget.peaks()[budget.HELD + 'repository'], [300 * MIB, 2 * budget.GIB])
        # The usage log keeps both for calibration.
        budget.record_usage('repository', 'fictional', [leaf.name], time.time() - 100, 300 * MIB)
        entry = json.loads(budget.USAGE.read_text().splitlines()[-1])
        self.assertEqual((entry['memoryPeak'], entry['memoryHeld']), (2 * budget.GIB, 300 * MIB))
        # What a leaf holds: anonymous, shared and kernel memory; memory.current
        # where memory.stat cannot be read.
        (leaf / 'memory.current').write_text(str(5 * budget.GIB))
        self.assertEqual(budget.groups_held([leaf.name]), 5 * budget.GIB)
        (leaf / 'memory.stat').write_text(f'anon {200 * MIB}\nfile {4 * budget.GIB}\nkernel {40 * MIB}\nshmem {16 * MIB}\n')
        self.assertEqual(budget.groups_held([leaf.name]), 256 * MIB)
        self.assertEqual(budget.groups_held([leaf.name, 'probe-fictional-gone']), 256 * MIB)

    def test_a_job_whose_leaf_is_gone_when_it_ends_still_teaches_what_it_held(self):
        # A browser run's broker ends its group and removes the leaf before
        # the run's supervisor records it. With memory.peak gone no browser
        # run taught a peak, and each claimed its 2 GiB ceiling. What the
        # supervisor read at its polls is its own.
        self.assertEqual(budget.usual_memory('browser', budget.peaks()), 2 * budget.GIB)
        for _ in range(budget.PEAK_SAMPLES):
            budget.record_peak('browser', ['browser-fictional-gone'], 400 * MIB)
        self.assertEqual(budget.usual_memory('browser', budget.peaks()), 500 * MIB)
        # Nothing polled and nothing left to read teaches nothing.
        budget.record_peak('browser', ['browser-fictional-gone'])
        self.assertEqual(budget.peaks(), {budget.HELD + 'browser': [400 * MIB] * budget.PEAK_SAMPLES})

    def test_peaks_recorded_with_their_page_cache_decide_until_eight_are_held(self):
        # Learned before 11-18: memory.peak values, page cache included. They
        # stay the class's samples until eight of its jobs recorded what they
        # held, so an update starts from what was learned, not from the
        # initial claims.
        self.learn(repository=2 * budget.GIB)
        leaf = budget.ROOT / 'session-fictional'
        leaf.mkdir()
        for _ in range(budget.PEAK_SAMPLES - 1):
            budget.record_peak('repository', [leaf.name], 400 * MIB)
        self.assertEqual(budget.usual_memory('repository', budget.peaks()), 2 * budget.GIB + budget.GIB // 2)
        budget.record_peak('repository', [leaf.name], 400 * MIB)
        self.assertEqual(budget.usual_memory('repository', budget.peaks()), 500 * MIB)
        self.assertEqual(budget.peaks()['repository'], [2 * budget.GIB] * budget.PEAK_SAMPLES)

    def test_a_few_heavy_jobs_raise_every_claim_by_their_share_not_to_their_peak(self):
        # The live ring of 11-18 02:24: 29 repository sessions near 0.4 GiB
        # and three that built something large. The 95th percentile of 32 is
        # the second largest, so every session claimed 5.3 GiB: four filled
        # 23 GiB while holding 0.05 GiB each, and the run stood there until
        # morning. Now each claims the mean plus a quarter, and the distance
        # to the high mark is kept once.
        self.roomy()
        self.measure(1.0)
        ring = [400 * MIB] * 29 + [4342 * MIB, 5263 * MIB, 2417 * MIB]
        budget.PEAKS.write_text(json.dumps({'repository': ring, 'check': [256 * MIB] * 8, 'prep': [16 * MIB] * 8}))
        recorded = budget.peaks()
        high = budget.expected_memory('repository', recorded)
        usual = budget.usual_memory('repository', recorded)
        mean = sum(ring) // len(ring)
        self.assertEqual(high, 4342 * MIB + 4342 * MIB // 4)
        self.assertEqual(usual, mean + mean // 4)
        self.assertLess(usual, budget.GIB)
        # A session asking alone needs room for the high mark, as before.
        self.assertEqual(usual + budget.spike_room({'repository'}, recorded), high)
        self.assertEqual(budget.spike_room(set(), recorded), 0)
        count = 0
        while True:
            try:
                self.reserve('repository', f'fictional-{count}')
            except BlockingIOError as busy:
                self.assertRegex(str(busy), 'memory the running jobs claim')
                break
            count += 1
            self.settle()
        # 23 GiB: twenty usual claims, one check's and one preparation's room
        # and the spike room. The high mark for each admitted four.
        room = budget.expected_memory('check', recorded) + budget.expected_memory('prep', recorded)
        self.assertEqual(count, (budget.ADMISSION_MEMORY - room - (high - usual)) // usual)
        self.assertEqual(count, 20)
        self.assertEqual((budget.ADMISSION_MEMORY - room) // high, 4)
        # Checks and preparations take the room the attempts leave.
        self.reserve('check', 'fictional-check')
        self.reserve('prep', 'fictional-prep')
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            budget.status()
        lines = output.getvalue().splitlines()
        self.assertIn(f'budget spike-room {high - usual}', lines)
        self.assertTrue(any(line.startswith(f'budget usual text {2 * budget.GIB} repository {usual} ') for line in lines))
        self.assertTrue(any(line.startswith(f'budget expected text {2 * budget.GIB} repository {high} ') for line in lines))

    def test_a_running_job_claims_what_it_holds_not_what_it_cached(self):
        # 11-17: 49 jobs held 3.5 GiB between them and claimed 21.9 of 23.
        # A session's memory.current counts every file it read.
        self.roomy()
        self.learn(repository=budget.GIB, check=256 * MIB, prep=256 * MIB)
        self.reserve('repository', 'fictional-cached')
        leaf = budget.ROOT / 'session-fictional-cached'
        (leaf / 'memory.current').write_text(str(5 * budget.GIB))
        (leaf / 'memory.stat').write_text(f'anon {200 * MIB}\nfile {4 * budget.GIB}\nkernel {56 * MIB}\n')
        row = budget.receipts()[0]
        self.assertEqual(budget.leaf_memory(row), 256 * MIB)
        self.assertEqual(budget.claim(row, budget.peaks()), budget.GIB + budget.GIB // 4)
        # Past its usual claim a job claims what it holds.
        (leaf / 'memory.stat').write_text(f'anon {3 * budget.GIB}\nfile {budget.GIB}\nkernel 0\nshmem {budget.GIB}\n')
        self.assertEqual(budget.claim(row, budget.peaks()), 4 * budget.GIB)

    def test_windows_floors_cover_the_spike_room_too(self):
        # The room one job may grow into must be there on the host as well.
        ring = [400 * MIB] * 29 + [4000 * MIB] * 3
        budget.PEAKS.write_text(json.dumps({'repository': ring, 'check': [256 * MIB] * 8, 'prep': [16 * MIB] * 8}))
        recorded = budget.peaks()
        usual = budget.usual_memory('repository', recorded)
        spike = budget.spike_room({'repository'}, recorded)
        self.assertEqual(usual + spike, 5000 * MIB)
        needed = budget.HOST_MEMORY_FLOOR + usual + spike

        def gate(ram):
            return f'{int(time.time() * 1000)},{ram},{60 * budget.GIB},{57 * budget.GIB},0'
        with self.assertRaisesRegex(BlockingIOError, 'Windows available RAM'):
            self.reserve('repository', 'fictional-short', gate(needed - 1))
        self.reserve('repository', 'fictional-a', gate(needed))
        self.settle()
        # A second session adds its usual claim, not a second spike room.
        with self.assertRaisesRegex(BlockingIOError, 'Windows available RAM'):
            self.reserve('repository', 'fictional-short', gate(needed + usual - 1))
        self.reserve('repository', 'fictional-b', gate(needed + usual))

    def test_a_job_its_own_ceiling_stopped_teaches_no_peak(self):
        leaf = budget.ROOT / 'session-fictional-killed'
        leaf.mkdir()
        (leaf / 'memory.peak').write_text(str(6 * budget.GIB))
        (leaf / 'memory.events.local').write_text('low 0\nhigh 0\nmax 3\noom 1\noom_kill 1\n')
        budget.record_peak('repository', [leaf.name], 6 * budget.GIB)
        self.assertEqual(budget.peaks(), {})
        # Killed by an ancestor's limit, or not at all, a job's peak counts.
        (leaf / 'memory.events.local').write_text('low 0\nhigh 0\nmax 0\noom 0\noom_kill 1\n')
        (leaf / 'memory.peak').write_text(str(2 * budget.GIB))
        budget.record_peak('repository', [leaf.name])
        self.assertEqual(budget.peaks()[budget.HELD + 'repository'], [2 * budget.GIB])
        # A pair whose probe leaf hit its own limit teaches nothing either.
        probe = budget.ROOT / 'probe-fictional-killed'
        probe.mkdir()
        (probe / 'memory.peak').write_text(str(4 * budget.GIB))
        (probe / 'memory.events.local').write_text('oom 2\noom_kill 1\n')
        budget.record_peak('pair', [leaf.name, probe.name])
        self.assertNotIn(budget.HELD + 'pair', budget.peaks())

    def test_peaks_at_the_class_ceiling_are_ignored_where_they_stand(self):
        # The live ring of 10-18: 29 sessions near 1 GiB and three OOM-killed
        # ones at exactly the 6 GiB ceiling. Their maximum made every
        # repository job claim 6 GiB.
        ring = [budget.GIB] * 29 + [6 * budget.GIB] * 3
        budget.PEAKS.write_text(json.dumps({'repository': ring}))
        self.assertTrue(budget.learned('repository', budget.peaks()))
        self.assertEqual(budget.expected_memory('repository', budget.peaks()), budget.GIB + budget.GIB // 4)
        # Above the ceiling too, and a ring of nothing else teaches nothing.
        budget.PEAKS.write_text(json.dumps({'repository': [6 * budget.GIB, 7 * budget.GIB] * 8}))
        self.assertFalse(budget.learned('repository', budget.peaks()))
        self.assertEqual(budget.expected_memory('repository', budget.peaks()), 3 * budget.GIB)

    def test_a_failed_read_never_resets_what_admission_learned(self):
        # 10-17 19:05:56: a supervisor that could not read the learned state
        # wrote a fresh one, and every class went back to its initial claim.
        # Now an update keeps the version it replaces, a backup answers when
        # the current file cannot be read, and nothing is written over state
        # that cannot be read at all.
        self.learn(repository=budget.GIB)
        before = budget.PEAKS.read_text()
        leaf = budget.ROOT / 'session-fictional-done'
        leaf.mkdir()
        (leaf / 'memory.peak').write_text(str(2 * budget.GIB))
        (leaf / 'cpu.stat').write_text('usage_usec 1000000\n')
        budget.record_peak('repository', ['session-fictional-done'])
        self.assertEqual(budget.PEAKS_BACKUP.read_text(), before)
        self.assertEqual(json.loads(budget.PEAKS.read_text())[budget.HELD + 'repository'], [2 * budget.GIB])
        # A torn current file: decisions and the next update use the backup.
        budget.PEAKS.write_bytes(b'\xff\xfe{"torn')
        self.assertEqual(budget.peaks(), json.loads(before))
        budget.record_peak('repository', ['session-fictional-done'])
        recovered = json.loads(budget.PEAKS.read_text())
        self.assertEqual(recovered, {'repository': [budget.GIB] * budget.PEAK_SAMPLES,
                                     budget.HELD + 'repository': [2 * budget.GIB]})
        self.assertEqual(budget.PEAKS_BACKUP.read_text(), before)
        self.assertIn('recovered it from', budget.REAPER_LOG.read_text())
        # Neither readable: both stay as they are, and the log says why.
        budget.PEAKS.write_bytes(b'\xff')
        budget.PEAKS_BACKUP.write_bytes(b'\xff')
        budget.record_peak('repository', ['session-fictional-done'])
        self.assertEqual((budget.PEAKS.read_bytes(), budget.PEAKS_BACKUP.read_bytes()), (b'\xff', b'\xff'))
        self.assertIn('kept the learned admission state', budget.REAPER_LOG.read_text())
        self.assertEqual(budget.peaks(), {})
        # The usage log is kept, not started over, when it cannot be read.
        budget.USAGE.mkdir()
        budget.record_usage('repository', 'fictional-done', ['session-fictional-done'], time.time() - 10)
        self.assertTrue(budget.USAGE.is_dir())
        self.assertIn('kept ' + budget.USAGE.name, budget.REAPER_LOG.read_text())
        # 19:39:59.9: the host's SIGHUP, as the supervisor's TimeoutError (an
        # OSError), interrupted the usage read; the log is kept then too.
        class Interrupted(type(Path())):
            def read_text(self, *args, **kwargs):
                raise TimeoutError('benchmark resource owner cancelled')
        budget.USAGE = Interrupted(budget.USAGE.parent / 'interrupted-usage.jsonl')
        budget.USAGE.write_bytes(b'{"kept": true}\n')
        budget.record_usage('repository', 'fictional-done', ['session-fictional-done'], time.time() - 10)
        self.assertEqual(budget.USAGE.read_bytes(), b'{"kept": true}\n')
        self.assertIn('kept interrupted-usage.jsonl, it could not be read: TimeoutError', budget.REAPER_LOG.read_text())

    def test_checks_that_waited_for_cpus_tighten_the_line(self):
        self.assertEqual(budget.cpu_line(0.0, None), 8)
        self.assertEqual(budget.cpu_line(6.0, 2.0), 4)
        self.assertEqual(budget.cpu_line(15.0, 0.0), budget.CHECK_CPUS)
        leaf = budget.ROOT / 'check-fictional'
        leaf.mkdir()
        (leaf / 'cpu.pressure').write_text('some avg10=0.00 avg60=0.00 avg300=0.00 total=1000000\n'
                                           'full avg10=0.00 avg60=0.00 avg300=0.00 total=0\n')
        before = budget.stall_total(['check-fictional'])
        (leaf / 'cpu.pressure').write_text('some avg10=0.00 avg60=0.00 avg300=0.00 total=4000000\n')
        for _ in range(10):
            budget.record_stall('check', ['check-fictional'], time.time() - 10, before)
        self.assertAlmostEqual(budget.recent_stall(), 0.3, places=2)
        self.assertEqual(budget.cpu_line(0.0, None), 8 - budget.CHECK_CPUS)
        # Only checks teach it, and a kernel without pressure files is silent.
        budget.record_stall('text', ['check-fictional'], time.time() - 10, before)
        self.assertEqual(len(json.loads((budget.STATE / 'stalls.json').read_text())), 10)
        self.assertIsNone(budget.stall_total(['missing-leaf']))
        self.assertIsNone(budget.guest_pressure())
        budget.Path('/proc/pressure/cpu').write_text('some avg10=31.50 avg60=1.00 avg300=1.00 total=9\n')
        self.assertEqual(budget.guest_pressure(), 0.315)

    def test_cpu_samples_measure_what_the_jobs_use(self):
        stat = budget.ROOT / 'cpu.stat'
        self.assertIsNone(budget.sandbox_cores())
        clock = [1000.0]
        production_time = budget.time.time
        budget.time.time = lambda: clock[0]
        try:
            for second, used in ((0, 0), (2, 4_000_000), (5, 10_000_000)):
                clock[0] = 1000.0 + second
                stat.write_text(f'usage_usec {used}\nuser_usec 0\n')
                budget.sample_cpu()
            # Two CPUs busy over the five sampled seconds.
            self.assertAlmostEqual(budget.sandbox_cores(), 2.0)
            clock[0] = 1030.0
            self.assertIsNone(budget.sandbox_cores())
        finally:
            budget.time.time = production_time

    def test_every_job_gets_its_own_io_ceiling_and_a_pair_splits_it(self):
        self.roomy()
        self.reserve('repository', 'fictional-repository')
        self.reserve('text', 'fictional-text')
        self.reserve('pair', 'fictional-pair')
        self.assertEqual(self.groups, [
            ('session-fictional-repository', (6 * budget.GIB, 2, 768, 128 * MIB, 32 * MIB, 100)),
            ('session-fictional-text', (2 * budget.GIB, 1, 256, 32 * MIB, 8 * MIB, 100)),
            ('check-fictional-pair', (4 * budget.GIB, 1, 384, 64 * MIB, 16 * MIB, 10000)),
            ('probe-fictional-pair', (4 * budget.GIB, 1, 384, 64 * MIB, 16 * MIB, 10000))])

    def test_parallel_light_calls_and_one_heavy_share_aggregate_not_serialized(self):
        first = self.reserve('text', 'fictional-one')
        second = self.reserve('text', 'fictional-two')
        heavy = self.reserve('repository', 'fictional-build')
        self.assertEqual(sum(row['memory'] for row in budget.receipts()), 10 * budget.GIB)
        for token in (first, second, heavy):
            budget.release(token)
        self.assertEqual(budget.receipts(), [])

    def test_paired_check_reserves_both_leaves_atomically(self):
        token = self.reserve('pair', 'fictional-pair')
        row = budget.receipts()[0]
        self.assertEqual(row['groups'], ['check-fictional-pair', 'probe-fictional-pair'])
        self.assertEqual(row['memory'], 8 * budget.GIB)
        budget.release(token)
        self.assertFalse((budget.ROOT / 'probe-fictional-pair').exists())

    def test_pending_reservations_close_near_floor_admission_race(self):
        # Both metadata snapshots report 5 GiB available. The first 2 GiB
        # claim is charged before the second can take the same headroom.
        self.reserve('text', 'fictional-first', self.gate(ram=5))
        with self.assertRaises(BlockingIOError):
            self.reserve('text', 'fictional-second', self.gate(ram=5))

    def test_simultaneous_claims_cannot_both_spend_the_same_windows_headroom(self):
        outcomes = []
        barrier = threading.Barrier(2)
        budget.print = lambda *_args, **_kwargs: None
        def attempt(identifier):
            barrier.wait()
            try:
                budget.reserve('text', identifier, int(time.time()*1000)+60000, self.gate(ram=5))
                outcomes.append('admitted')
            except BlockingIOError:
                outcomes.append('waiting')
        threads = [threading.Thread(target=attempt, args=(name,)) for name in ('fictional-a', 'fictional-b')]
        try:
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(timeout=5)
            self.assertEqual(sorted(outcomes), ['admitted', 'waiting'])
        finally:
            del budget.print

    def test_stale_gate_commit_and_actual_sandbox_volume_fail_before_spawn(self):
        for gate in (self.gate(age=61000), self.gate(age=-61000), self.gate(commit=3), self.gate(disk=29)):
            with self.assertRaises(BlockingIOError):
                self.reserve('text', 'fictional-rejected', gate)
            self.assertEqual(budget.receipts(), [])
        # Evidence without the host's CPU share is no evidence.
        legacy = ','.join(self.gate().split(',')[:4])
        with self.assertRaisesRegex(RuntimeError, 'capability_missing:'):
            self.reserve('text', 'fictional-legacy', legacy)

    def test_a_leased_run_prints_its_outcome_last_framed_by_the_host_nonce(self):
        # The host passes a nonce with a leased call; the run's supervisor
        # prints its receipt as the last stderr line, so the host needs no
        # second wsl.exe start for it. Without a nonce nothing is printed.
        production = (budget.OUTCOME_TOKEN, budget.OUTCOME_NONCE)
        self.addCleanup(lambda: setattr(budget, 'OUTCOME_TOKEN', production[0])
                        or setattr(budget, 'OUTCOME_NONCE', production[1]))
        token, nonce = 'a' * 32, 'b' * 32
        (budget.STATE / 'outcomes').mkdir(parents=True, exist_ok=True)
        budget.OUTCOME_TOKEN, budget.OUTCOME_NONCE = token, None
        quiet = io.StringIO()
        with contextlib.redirect_stderr(quiet):
            budget.print_outcome()
        self.assertEqual(quiet.getvalue(), '')
        budget.OUTCOME_NONCE = nonce
        for written, expected in ((None, None), ('infrastructure_error: invented', 'infrastructure_error: invented')):
            if written:
                (budget.STATE / 'outcomes' / (token + '.json')).write_text(
                    json.dumps({'token': token, 'infrastructureError': written}))
            printed = io.StringIO()
            with contextlib.redirect_stderr(printed):
                budget.print_outcome()
            line = printed.getvalue().splitlines()[-1]
            self.assertTrue(line.startswith(nonce + ' outcome '))
            self.assertEqual(json.loads(line[len(nonce) + 9:]), {'token': token, 'infrastructureError': expected})

    def test_a_drifted_wsl_clock_admits_within_a_minute_and_names_the_clock(self):
        # WSL2's clock can fall behind Windows after sleep until it is
        # resynchronised: evidence up to a minute off still admits, with its
        # age recorded; beyond that the refusal says it is the clock.
        self.roomy()
        record = self.admit('text', 'fictional-behind', gate=self.gate(age=30000))['admission']
        self.assertAlmostEqual(record['hostGateAgeMs'], 30000, delta=2000)
        self.admit('text', 'fictional-ahead', gate=self.gate(age=-30000))
        with self.assertRaisesRegex(BlockingIOError, r'Windows headroom evidence expired .* \+61\.\d s from the sandbox clock'):
            self.reserve('text', 'fictional-drifted', self.gate(age=61000))
        self.assertAlmostEqual(budget.gate_age(self.gate(age=4000)), 4000, delta=2000)
        self.assertIsNone(budget.gate_age(None))

    def test_shared_guest_memory_floor_protects_other_wsl_workloads(self):
        budget.Path('/proc/meminfo').write_text('MemAvailable: 3145728 kB\n')
        with self.assertRaises(BlockingIOError):
            self.reserve('text', 'fictional-ubuntu-pressure')
        self.assertEqual(budget.receipts(), [])

    def test_low_pool_bytes_or_inodes_wait_before_start_and_include_pending_claims(self):
        self.pool.f_bavail = 128 * 1024 ** 2 // 4096
        with self.assertRaises(BlockingIOError):
            self.reserve('text', 'fictional-low-bytes')
        self.pool.f_bavail = 8 * budget.GIB // 4096
        self.pool.f_favail = 7000
        with self.assertRaises(BlockingIOError):
            self.reserve('text', 'fictional-low-inodes')
        self.pool.f_favail = 131072
        self.reserve('text', 'fictional-pending-files')
        self.pool.f_favail = 10000
        with self.assertRaises(BlockingIOError):
            self.reserve('text', 'fictional-second-files')

    def test_a_settled_jobs_scratch_shows_in_the_free_space_not_its_reservation(self):
        self.roomy()
        self.learn(repository=budget.GIB, check=budget.GIB)
        token = self.reserve('repository', 'fictional-settled')
        self.pool.f_bavail = int(2.2 * budget.GIB) // 4096
        # Just admitted, its 1 GiB reservation still counts: a check waits.
        with self.assertRaisesRegex(BlockingIOError, 'scratch'):
            self.reserve('check', 'fictional-check')
        # Two minutes later what it wrote shows in the free space instead.
        path = budget.STATE / ('lease-' + token + '.json')
        row = json.loads(path.read_text())
        row['admitted'] = time.time() - budget.SCRATCH_SETTLE - 1
        path.write_text(json.dumps(row))
        self.reserve('check', 'fictional-check')

    def scratch_owners(self):
        production_scratch = budget.SCRATCH
        self.addCleanup(setattr, budget, 'SCRATCH', production_scratch)
        budget.SCRATCH = Path(self.temporary.name) / 'scratch'
        owners = budget.SCRATCH / 'owners'
        owners.mkdir(parents=True, exist_ok=True)
        cleaned = []
        production_run = budget.subprocess.run
        self.addCleanup(setattr, budget.subprocess, 'run', production_run)
        budget.subprocess.run = lambda command, **_: cleaned.append(command[1]) or types.SimpleNamespace(returncode=0)
        return owners, cleaned

    def test_an_id_still_asking_for_room_keeps_its_scratch(self):
        # A long queue can outlast the owner's deadline; every ask renews it,
        # refused or not, so the reaper never cleans the id under a job about
        # to start.
        owners, cleaned = self.scratch_owners()
        owner = owners / 'fictional-queued.json'
        owner.write_text(json.dumps({'id': 'fictional-queued', 'deadline': time.time() - 1}))
        with contextlib.suppress(BlockingIOError):
            self.reserve('text', 'fictional-queued')
        self.assertGreater(json.loads(owner.read_text())['deadline'], time.time() + 7000)
        budget.expire_scratch()
        self.assertEqual(cleaned, [])
        # An id nobody asks for any more expires as before.
        other = owners / 'fictional-gone.json'
        other.write_text(json.dumps({'id': 'fictional-gone', 'deadline': time.time() - 1}))
        budget.expire_scratch()
        self.assertEqual(cleaned, ['fictional-gone'])

    def test_expire_scratch_keeps_an_id_any_lease_names(self):
        owners, cleaned = self.scratch_owners()
        token = self.reserve('text', 'fictional-leased')
        # The owner expired, but a lease written since the reaper's first read
        # still names the id.
        (owners / 'fictional-leased.json').write_text(
            json.dumps({'id': 'fictional-leased', 'deadline': time.time() - 1}))
        budget.expire_scratch()
        self.assertEqual(cleaned, [])
        budget.release(token)
        budget.expire_scratch()
        self.assertEqual(cleaned, ['fictional-leased'])

    def test_staging_files_of_dead_writers_are_removed(self):
        old = time.time() - budget.TORN_AFTER - 5
        dead = budget.STATE / 'lease-fictional.json.4000001.new'
        live = budget.STATE / 'lease-fictional.json.4000002.new'
        fresh = budget.STATE / 'lease-fictional.json.4000003.new'
        for path in (dead, live, fresh):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('{}')
        for path in (dead, live):
            os.utime(path, (old, old))
        production_identity = budget.proc_identity
        self.addCleanup(setattr, budget, 'proc_identity', production_identity)
        budget.proc_identity = lambda pid: 'running' if pid == 4000002 else None
        budget.remove_staging()
        self.assertFalse(dead.exists())
        self.assertTrue(live.exists())
        self.assertTrue(fresh.exists())

    def test_an_orphan_group_no_lease_names_is_made_anew(self):
        production_device = budget.DEVICE
        self.addCleanup(setattr, budget, 'DEVICE', production_device)
        budget.DEVICE = '8:16'
        limits = (512 * MIB, 1, 64, 100, 100, 100)
        # A broker killed after making the group and before writing its lease.
        (budget.ROOT / 'text-fictional-orphan').mkdir()
        production_child_group('text-fictional-orphan', *limits)
        self.assertEqual((budget.ROOT / 'text-fictional-orphan' / 'pids.max').read_text(), '64')
        # A group a lease names, or one that holds tasks, is never taken over.
        token = self.reserve('text', 'fictional-named')
        named = json.loads((budget.STATE / ('lease-' + token + '.json')).read_text())['groups'][0]
        with self.assertRaises(FileExistsError):
            production_child_group(named, *limits)
        busy = budget.ROOT / 'text-fictional-busy'
        busy.mkdir()
        (busy / 'cgroup.procs').write_text('4711')
        with self.assertRaises(FileExistsError):
            production_child_group('text-fictional-busy', *limits)

    def test_release_of_a_torn_or_missing_lease_does_nothing(self):
        budget.release('a' * 32)
        torn = budget.STATE / ('lease-' + 'b' * 32 + '.json')
        torn.parent.mkdir(parents=True, exist_ok=True)
        torn.write_text('{"groups": ')
        budget.release('b' * 32)
        self.assertTrue(torn.exists())

    def test_expired_pending_owner_is_reaped_and_live_claim_is_not_released(self):
        token = self.reserve('text', 'fictional-expiry')
        path = budget.STATE / ('lease-' + token + '.json')
        row = json.loads(path.read_text())
        row['pending_until'] = time.time() - 1
        path.write_text(json.dumps(row))
        self.assertEqual(budget.receipts(), [])
        token = self.reserve('text', 'fictional-live')
        path = budget.STATE / ('lease-' + token + '.json')
        row = json.loads(path.read_text())
        row.update(pending=False, pid=123, start='fictional-start')
        path.write_text(json.dumps(row))
        budget.release(token)
        self.assertTrue(path.is_file())

    def test_authoritative_kernel_oom_receipt_survives_leaf_cleanup(self):
        token = self.reserve('text', 'fictional-oom')
        outcomes = budget.STATE / 'outcomes'
        outcomes.mkdir()
        events = budget.ROOT / 'session-fictional-oom' / 'memory.events'
        events.write_text('oom 0\noom_kill 0\n')
        budget.observe('session', 'fictional-oom')
        self.assertFalse((outcomes / (token + '.json')).exists())
        events.write_text('oom 1\noom_kill 1\n')
        budget.observe('session', 'fictional-oom')
        budget.release(token)
        receipt = json.loads((outcomes / (token + '.json')).read_text())
        self.assertEqual(receipt['token'], token)
        self.assertIn('memory ceiling', receipt['infrastructureError'])
        self.assertEqual(budget.session_verdict('fictional-oom'), {})
        self.assertFalse(events.exists())

    def test_only_the_sessions_own_oom_is_reported_and_cleanup_preserves_attribution(self):
        identifier = 'fictional-repository'
        self.reserve('repository', identifier)
        (budget.STATE / 'outcomes').mkdir(exist_ok=True)
        leaf = budget.ROOT / ('session-' + identifier)
        (leaf / 'memory.events').write_text('oom 1\noom_kill 2\n')
        local = leaf / 'memory.events.local'
        local.write_text('oom 0\noom_kill 2\n')
        budget.observe('session', identifier)
        self.assertEqual(budget.session_verdict(identifier), {})
        local.write_text('oom 1\noom_kill 2\n')
        # The cleanup observer has no process snapshot.
        budget.observe('session', identifier)
        self.assertEqual(budget.session_verdict(identifier)['sandboxLimit'], 'memory')
        self.assertNotIn('candidateLimit', budget.session_verdict(identifier))
        # A supervisor may finish on either side of the cleanup call.
        budget.record_session_verdict(identifier, 'python3')
        budget.observe('session', identifier)
        verdict = budget.session_verdict(identifier)
        self.assertEqual(verdict['candidateLimit'], 'memory')
        self.assertEqual(verdict['victim'], 'python3')
        self.assertNotIn('sandboxLimit', verdict)

    def test_a_check_past_its_own_memory_ceiling_is_the_candidates(self):
        # The leaf's own memory.max: its local events count the oom.
        token = self.reserve('check', 'fictional-own-oom')
        outcomes = budget.STATE / 'outcomes'
        outcomes.mkdir(exist_ok=True)
        leaf = budget.ROOT / 'check-fictional-own-oom'
        (leaf / 'memory.events').write_text('oom 1\noom_kill 1\n')
        (leaf / 'memory.events.local').write_text('oom 1\noom_kill 1\n')
        budget.observe('check', 'fictional-own-oom')
        receipt = json.loads((outcomes / (token + '.json')).read_text())
        self.assertEqual(receipt, {'token': token, 'infrastructureError': None, 'candidateLimit': 'memory'})

    def test_a_paired_probe_past_its_own_memory_ceiling_is_the_candidates(self):
        # bench-judge ends a pair's probe through bench-kill, whose observe
        # is the only verdict that leaf gets: the supervisor reads the pair
        # after the leaf is gone. The probe runs the candidate's code, so its
        # own memory.max is the candidate's (11-16: three answers of one model
        # stopped their run as the sandbox's failure on every resume).
        outcomes = budget.STATE / 'outcomes'
        outcomes.mkdir(exist_ok=True)

        def observed(kind, identifier, mode, own):
            token = self.reserve(kind, identifier)
            leaf = budget.ROOT / (mode + '-' + identifier)
            (leaf / 'memory.events').write_text(f'oom {own}\noom_kill 1\n')
            (leaf / 'memory.events.local').write_text(f'oom {own}\noom_kill 1\n')
            budget.observe(mode, identifier)
            receipt = json.loads((outcomes / (token + '.json')).read_text())
            budget.release(token)
            return token, receipt

        token, receipt = observed('pair', 'fictional-pair-own', 'probe', 1)
        self.assertEqual(receipt, {'token': token, 'infrastructureError': None, 'candidateLimit': 'memory'})
        # The whole sandbox's pressure on that leaf stays the sandbox's.
        token, receipt = observed('pair', 'fictional-pair-pressure', 'probe', 0)
        self.assertEqual(receipt, {'token': token, 'infrastructureError': budget.MEMORY_CEILING})
        # A probe that is no pair's runs trusted code: never the candidate's.
        token, receipt = observed('probe', 'fictional-lone', 'probe', 1)
        self.assertEqual(receipt, {'token': token, 'infrastructureError': budget.MEMORY_CEILING})

    def test_memory_verdicts_separate_the_candidate_from_the_sandbox(self):
        scratch = Path(self.temporary.name) / 'scratch'
        (scratch / 'checks' / 'fictional-page').mkdir(parents=True)
        production = budget.SCRATCH
        budget.SCRATCH = scratch
        self.addCleanup(setattr, budget, 'SCRATCH', production)

        def leaf(name, kill, own):
            path = budget.ROOT / name
            path.mkdir(exist_ok=True)
            (path / 'memory.events').write_text(f'oom {own}\noom_kill {kill}\n')
            (path / 'memory.events.local').write_text(f'oom {own}\noom_kill {kill}\n')

        leaf('check-own', 1, 1)
        self.assertEqual(budget.memory_verdict('check', 'own', ['check-own']), budget.CANDIDATE_MEMORY)
        # The whole sandbox's pressure: the victim's leaf counts no oom of its own.
        leaf('check-pressure', 1, 0)
        self.assertEqual(budget.memory_verdict('check', 'pressure', ['check-pressure']), budget.MEMORY_CEILING)
        # A browser run before its worker started the candidate's page is ours.
        leaf('browser-fictional-page', 1, 1)
        self.assertEqual(budget.memory_verdict('browser', 'fictional-page', ['browser-fictional-page']),
                         budget.MEMORY_CEILING)
        (scratch / 'checks' / 'fictional-page' / 'candidate-started').write_text('')
        self.assertEqual(budget.memory_verdict('browser', 'fictional-page', ['browser-fictional-page']),
                         budget.CANDIDATE_MEMORY)
        # A model session's own ceiling without a snapshot of who ran what
        # stays the infrastructure's, a pair's either leaf is the candidate's,
        # and no kill is no verdict.
        leaf('session-own', 1, 1)
        self.assertEqual(budget.memory_verdict('repository', 'own', ['session-own']), budget.MEMORY_CEILING)
        leaf('probe-pair', 1, 1)
        leaf('check-pair', 0, 0)
        self.assertEqual(budget.memory_verdict('pair', 'pair', ['check-pair', 'probe-pair']), budget.CANDIDATE_MEMORY)
        leaf('check-quiet', 0, 0)
        self.assertIsNone(budget.memory_verdict('check', 'quiet', ['check-quiet']))
        self.assertEqual(budget.memory_receipt('t', budget.MEMORY_CEILING),
                         {'token': 't', 'infrastructureError': budget.MEMORY_CEILING})

    def test_a_session_command_past_the_sessions_own_memory_ceiling_is_the_candidates(self):
        # A Grok session (10-18): the session leaf's own memory.max killed the
        # candidate's python3 under the agent's bash, and the group kill took
        # the agent CLI and the bridge with it. Who ran what comes from the
        # last snapshot of the leaf, the victim's name from the kernel's log,
        # whose pids are the kernel's, never this distro's.
        root = Path(self.temporary.name)
        for name, value in (('PROC', root / 'proc'), ('KMSG', root / 'kmsg')):
            self.addCleanup(setattr, budget, name, getattr(budget, name))
            setattr(budget, name, value)
        # Windows has no O_NONBLOCK. The log here is a regular file, which
        # the flag does not change on Linux either, so no flag stands for it.
        if not hasattr(budget.os, 'O_NONBLOCK'):
            budget.os.O_NONBLOCK = 0
        leaf = budget.ROOT / 'session-fictional-oom'
        leaf.mkdir()

        def snapshot(tree):
            for pid, (parent, comm, session) in tree.items():
                (budget.PROC / str(pid)).mkdir(parents=True)
                (budget.PROC / str(pid) / 'stat').write_text(
                    f'{pid} ({comm}) S {parent} {session} {session} 0 -1 4194560\n')
            # A pid gone between the two reads is left out.
            (leaf / 'cgroup.procs').write_text('\n'.join(map(str, [*tree, 709])) + '\n')
            return budget.leaf_processes('session-fictional-oom')

        tree = {700: (1, 'unshare', 699), 701: (700, 'grok-native', 699), 702: (701, 'bash', 699),
                703: (702, 'python3', 699), 704: (701, 'rg', 699), 705: (702, 'fictional (worker) x', 699),
                706: (702, 'x,oom_memcg=/x', 699), 707: (702, 'node', 699), 708: (701, 'node', 699)}
        processes = snapshot(tree)
        self.assertEqual(processes, {pid: (*row, False) for pid, row in tree.items()})
        self.assertEqual(budget.leaf_processes('session-fictional-gone'), {})
        (leaf / 'memory.events').write_text('oom 1\noom_kill 3\n')
        (leaf / 'memory.events.local').write_text('oom 1\noom_kill 3\n')
        # The leaf's path as the code under test derives it: the kernel's on
        # Linux, and with this host's separator on Windows, where a record
        # written with the kernel's would name no leaf at all.
        memcg = '/' + str(leaf.relative_to(budget.ROOT.parent))

        def killed(*victims, group=memcg):
            # The kernel's pids (156000 and up) are not the distro's.
            budget.KMSG.write_text(''.join(
                f'6,{90 + index},1,-;oom-kill:constraint=CONSTRAINT_MEMCG,nodemask=(null),cpuset=/,mems_allowed=0,'
                f'oom_memcg={group},task_memcg={group},task={comm},pid={156000 + index},uid=1000\n'
                ' SUBSYSTEM=memory\n'
                for index, comm in enumerate(victims)))
            found = {}
            verdict = budget.memory_verdict('repository', 'fictional-oom', ['session-fictional-oom'],
                                            processes, found)
            return verdict, found.get('victim')

        self.assertEqual(killed('python3'), (budget.CANDIDATE_MEMORY, 'python3'))
        self.assertEqual(killed('fictional (worker) x'), (budget.CANDIDATE_MEMORY, 'fictional (worker) x'))
        # A comm that imitates the record's fields neither hides the real
        # leaf nor names another task.
        self.assertEqual(killed('x,oom_memcg=/x'), (budget.CANDIDATE_MEMORY, 'x,oom_memcg=/x'))
        self.assertEqual(killed('python3,pid=1,uid=2')[0], budget.MEMORY_CEILING)
        # The newest record decides.
        self.assertEqual(killed('grok-native', 'python3')[0], budget.CANDIDATE_MEMORY)
        self.assertEqual(killed('python3', 'grok-native')[0], budget.MEMORY_CEILING)
        # The agent CLI, its own non-shell child, the confinement, a name the
        # snapshot never saw, a name both a candidate command and the agent's
        # own child carry, and a record of another leaf are ours.
        for victim in ('grok-native', 'rg', 'unshare', 'cargo', 'node'):
            self.assertEqual(killed(victim), (budget.MEMORY_CEILING, None), victim)
        self.assertEqual(killed('python3', group=memcg + '-other')[0], budget.MEMORY_CEILING)
        # WSL 3 keeps each distro below a cgroup of its own, and the kernel
        # names the leaf from its own root (11-15: sessions stayed
        # infrastructure failures because the record matched no leaf).
        nested = '/wsl-user/distro-257' + memcg
        self.assertEqual(killed('python3', group=nested), (budget.CANDIDATE_MEMORY, 'python3'))
        self.assertEqual(killed('grok-native', group=nested), (budget.MEMORY_CEILING, None))
        self.assertEqual(killed('python3', group=nested + '-other')[0], budget.MEMORY_CEILING)
        self.assertEqual(killed('python3', group=memcg + '/wsl-user')[0], budget.MEMORY_CEILING)
        # A Codex session (11-24): Codex starts every command as `bash -lc` in
        # a session of its own, and bash replaces itself with the line's last
        # command, so the candidate's python3 runs right below the CLI with no
        # shell left. The CLI, its code-mode host and its other children share
        # the CLI's session and stay ours.
        codex = {800: (799, 'unshare', 799), 801: (800, 'MainThread', 799), 802: (801, 'codex', 799),
                 803: (802, 'codex-code-mode', 799), 804: (802, 'python3', 804),
                 805: (804, 'fictional-fuzz', 804), 806: (802, 'node', 799)}
        processes = snapshot(codex)
        self.assertEqual(processes, {pid: (*row, False) for pid, row in codex.items()})
        self.assertEqual(killed('python3'), (budget.CANDIDATE_MEMORY, 'python3'))
        self.assertEqual(killed('fictional-fuzz'), (budget.CANDIDATE_MEMORY, 'fictional-fuzz'))
        for victim in ('codex', 'codex-code-mode', 'MainThread', 'node', 'unshare'):
            self.assertEqual(killed(victim), (budget.MEMORY_CEILING, None), victim)
        # A candidate's command that shares a name with the CLI's own child
        # in the CLI's session stays ours.
        processes = {**codex, 807: (802, 'node', 807)}
        self.assertTrue(budget.candidate_command(807, processes))
        self.assertEqual(killed('node'), (budget.MEMORY_CEILING, None))
        # Codex as the topmost process, with no bridge above it.
        processes = {810: (809, 'unshare', 809), 811: (810, 'codex', 809), 812: (811, 'python3', 812),
                     813: (811, 'codex-code-mode', 809)}
        self.assertEqual(killed('python3'), (budget.CANDIDATE_MEMORY, 'python3'))
        for victim in ('codex', 'codex-code-mode'):
            self.assertEqual(killed(victim), (budget.MEMORY_CEILING, None), victim)
        # Only a CLI known to start commands that way vouches for a session.
        processes = {pid: (parent, 'fictional-cli' if comm == 'codex' else comm, session)
                     for pid, (parent, comm, session) in codex.items()}
        self.assertEqual(killed('python3'), (budget.MEMORY_CEILING, None))
        # A comm that is not UTF-8 (a process names itself with any bytes)
        # neither ends the poll nor reads as another name.
        (budget.PROC / '900').mkdir()
        (budget.PROC / '900' / 'stat').write_bytes(b'900 (fictional\xff) S 802 900 900 0 -1 4194560\n')
        (leaf / 'cgroup.procs').write_text('900\n')
        self.assertEqual(budget.leaf_processes('session-fictional-oom'), {900: (802, 'fictional\ufffd', 900, False)})
        # No kernel record or no snapshot: doubt never scores the candidate.
        budget.KMSG.write_text('6,1,1,-;fictional unrelated line\n')
        self.assertEqual(budget.memory_verdict('repository', 'fictional-oom', ['session-fictional-oom'], processes),
                         budget.MEMORY_CEILING)
        budget.KMSG.unlink()
        self.assertEqual(budget.memory_verdict('repository', 'fictional-oom', ['session-fictional-oom'], processes),
                         budget.MEMORY_CEILING)
        killed('python3')
        self.assertEqual(budget.memory_verdict('text', 'fictional-oom', ['session-fictional-oom'], {}),
                         budget.MEMORY_CEILING)
        # Pressure from above the leaf counts no oom of its own: ours.
        (leaf / 'memory.events.local').write_text('oom 0\noom_kill 3\n')
        self.assertEqual(killed('python3')[0], budget.MEMORY_CEILING)

    def test_the_pinned_agy_python_group_leader_is_a_repository_command_only(self):
        from unittest import mock
        # The shell may exec Python directly below agy. Its group leader
        # can share the CLI's session or lead a separate session.
        self.addCleanup(setattr, budget, 'PROC', budget.PROC)
        budget.PROC = Path(self.temporary.name) / 'proc'
        leaf = budget.ROOT / 'session-fictional-agy'
        leaf.mkdir()
        (leaf / 'memory.events').write_text('oom 1\noom_kill 1\n')
        (leaf / 'memory.events.local').write_text('oom 1\noom_kill 1\n')
        (leaf / 'cgroup.procs').write_text('43\n59\n')

        def process(pid, comm, parent, group, session=41):
            path = budget.PROC / str(pid)
            path.mkdir(parents=True, exist_ok=True)
            (path / 'stat').write_text(f'{pid} ({comm}) S {parent} {group} {session} 0 -1 4194560\n')

        def verdict(kind='repository', victim='python3'):
            processes = budget.leaf_processes(leaf.name, repository=kind == 'repository')
            with mock.patch.object(budget, 'oom_victim', return_value=victim):
                return budget.memory_verdict(kind, 'fictional-agy', [leaf.name], processes)

        process(43, 'agy', 1, 41)
        binaries = {budget.PROC / '43' / 'exe': '/opt/distill-tools/antigravity/agy',
                    budget.PROC / '59' / 'exe': '/usr/bin/python3'}
        with mock.patch.object(budget.os.path, 'samefile', side_effect=lambda path, exe: binaries[path] == exe):
            for sid in (41, 59):
                with self.subTest(session=sid):
                    process(59, 'python3', 43, 59, session=sid)
                    self.assertEqual(verdict(), budget.CANDIDATE_MEMORY)
                    self.assertEqual(verdict('text'), budget.MEMORY_CEILING)
                    self.assertEqual(verdict(victim='agy'), budget.MEMORY_CEILING)
                    for path in binaries:
                        with mock.patch.dict(binaries, {path: '/fictional/other'}):
                            self.assertEqual(verdict(), budget.MEMORY_CEILING)
                    process(43, 'other', 1, 41)
                    self.assertEqual(verdict(), budget.MEMORY_CEILING)
                    process(43, 'agy', 1, 41)
                    process(60, 'python3', 43, 41)
                    (leaf / 'cgroup.procs').write_text('43\n59\n60\n')
                    self.assertEqual(verdict(), budget.MEMORY_CEILING)
                    (leaf / 'cgroup.procs').write_text('43\n59\n')
                    process(59, 'rg', 43, 59, session=sid)
                    self.assertEqual(verdict(victim='rg'), budget.MEMORY_CEILING)
                    process(59, 'python3', 43, 41, session=sid)
                    self.assertEqual(verdict(), budget.MEMORY_CEILING)
            process(59, 'python3', 43, 59, session=58)
            self.assertEqual(verdict(), budget.MEMORY_CEILING)
        process(59, 'python3', 43, 59, session=59)
        with mock.patch.object(budget.os.path, 'samefile', side_effect=FileNotFoundError):
            self.assertEqual(verdict(), budget.MEMORY_CEILING)

    def test_agy_poll_keeps_the_last_live_tree_across_a_group_kill(self):
        from unittest import mock
        name = 'session-fictional-burst'
        agent = {10: (1, 'agy', 1, False)}
        command = {**agent, 11: (10, 'python3', 1, True)}
        dying = {**agent, 11: (10, 'python3', 1, False)}
        child = mock.Mock()
        timeout = subprocess.TimeoutExpired('fixture', 0.1)
        child.wait.side_effect = [timeout, timeout, -9]
        processes = {}
        with mock.patch.object(budget, 'leaf_processes', side_effect=[agent, command, dying]), \
             mock.patch.object(budget, 'event_counts', side_effect=[{}, {}, {'oom_kill': 1}]), \
             mock.patch.object(time, 'monotonic', side_effect=[0, 0, 0.1, 0.2]):
            self.assertEqual(budget.wait_for_agy(child, name, processes, 1), -9)
        self.assertEqual(processes, command)
        self.assertEqual(child.wait.call_args_list,
                         [mock.call(timeout=0.1), mock.call(timeout=0.1), mock.call(timeout=0.8)])
        with mock.patch.object(budget, 'oom_victim', return_value='python3'):
            self.assertEqual(budget.candidate_victim(name, processes), 'python3')

    def test_agy_poll_never_combines_obsolete_processes_or_extends_the_deadline(self):
        from unittest import mock
        processes = {10: (1, 'agy', 1, False), 11: (10, 'python3', 1, True)}
        child = mock.Mock()
        child.wait.side_effect = subprocess.TimeoutExpired('fixture', 0.05)
        with mock.patch.object(budget, 'leaf_processes', return_value={10: (1, 'agy', 1, False)}), \
             mock.patch.object(budget, 'event_counts', return_value={'oom_kill': 0}), \
             mock.patch.object(time, 'monotonic', return_value=0):
            with self.assertRaises(subprocess.TimeoutExpired):
                budget.wait_for_agy(child, 'session-fictional-normal', processes, 0.05)
        child.wait.assert_called_once_with(timeout=0.05)
        self.assertNotIn(11, processes)

    def test_unattributed_oom_keeps_a_reason_without_untrusted_data(self):
        from unittest import mock
        processes = {10: (1, 'agy', 1, False), 11: (10, 'python3', 1, False)}
        for victim, tree, reason in [
            (None, processes, 'kernel_record_missing'),
            ('python3', {}, 'snapshot_missing'),
            ('private-name', processes, 'victim_not_sampled'),
            ('python3', processes, 'command_not_verified'),
        ]:
            found = {}
            with mock.patch.object(budget, 'oom_victim', return_value=victim):
                self.assertIsNone(budget.candidate_victim('session-fictional', tree, found))
            self.assertEqual(found, {'unverified': reason})
            budget.record_session_verdict('fictional', None, reason)
            budget.record_session_verdict('fictional', None)
            record = budget.session_verdict('fictional')
            self.assertEqual(record['unverified'], reason)
            self.assertEqual(record['sandboxLimit'], 'memory')
            self.assertNotIn('victim', record)
        budget.record_session_verdict('fictional', 'python3')
        budget.record_session_verdict('fictional', None, 'snapshot_missing')
        self.assertEqual(budget.session_verdict('fictional')['candidateLimit'], 'memory')

    def test_only_bench_judges_own_limit_makes_a_paired_timeout_the_hosts(self):
        # A checker may exit 124 itself (a candidate hung under its own
        # timeout): only bench-judge's marker, in the broker's state, says the
        # pair ran past bench-judge's limit.
        marker = budget.pair_timeout_marker('fictional-pair')
        self.assertEqual(marker.parent, budget.STATE / budget.PAIR_TIMEOUTS)
        judge = (Path(budget.__file__).with_name('bench-judge')).read_text(encoding='utf-8')
        self.assertIn(f"Path('{(production_state / budget.PAIR_TIMEOUTS).as_posix()}') / identifier", judge)

    def test_a_sessions_candidate_verdict_is_kept_for_the_host_by_its_job_id(self):
        budget.record_session_verdict('fictional-oom', 'python3')
        verdict = budget.session_verdict('fictional-oom')
        self.assertEqual({key: verdict[key] for key in ('id', 'candidateLimit', 'victim')},
                         {'id': 'fictional-oom', 'candidateLimit': 'memory', 'victim': 'python3'})
        self.assertEqual(budget.session_verdict('fictional-none'), {})
        with self.assertRaisesRegex(RuntimeError, 'invalid benchmark resource owner'):
            budget.session_verdict('../fictional')
        # A file renamed to another job's name is not that job's verdict.
        directory = budget.STATE / budget.VERDICTS
        (directory / 'fictional-moved.json').write_text((directory / 'fictional-oom.json').read_text())
        self.assertEqual(budget.session_verdict('fictional-moved'), {})
        # Verdicts older than the window go when another is kept.
        old = time.time() - budget.VERDICT_DAYS * 86400 - 60
        os.utime(directory / 'fictional-oom.json', (old, old))
        budget.record_session_verdict('fictional-next', None)
        self.assertFalse((directory / 'fictional-oom.json').exists())
        self.assertEqual(budget.session_verdict('fictional-next')['sandboxLimit'], 'memory')
        self.assertNotIn('candidateLimit', budget.session_verdict('fictional-next'))

    def test_scratch_grows_online_from_the_windows_volume_and_never_below_its_floor(self):
        from unittest import mock
        image = Path(self.temporary.name) / 'scratch.ext4'
        with open(image, 'wb') as handle:
            handle.truncate(budget.DISK)
        production = (budget.IMAGE, budget.scratch_mount)
        budget.IMAGE = image
        budget.scratch_mount = lambda: ['ext4', '/dev/loop7', 'rw,nodev,nosuid']
        self.addCleanup(setattr, budget, 'IMAGE', production[0])
        self.addCleanup(setattr, budget, 'scratch_mount', production[1])
        calls = []
        with mock.patch.object(budget.subprocess, 'run', side_effect=lambda args, **_: calls.append(args)):
            # 1 GiB short with 50 GiB free on the volume: one step of 4 GiB.
            self.assertTrue(budget.grow_scratch(budget.GIB, 0, self.gate(disk=50)))
            self.assertEqual(image.stat().st_size, budget.DISK + 4 * budget.GIB)
            self.assertEqual(calls, [['losetup', '-c', '/dev/loop7'], ['resize2fs', '/dev/loop7']])
            # Short by almost 10 GiB: the shortfall in whole GiB.
            self.assertTrue(budget.grow_scratch(10 * budget.GIB - 1, 0, self.gate(disk=60)))
            self.assertEqual(image.stat().st_size, budget.DISK + 14 * budget.GIB)
            # Short of inodes alone: enough GiB for them at the mkfs ratio.
            self.assertTrue(budget.grow_scratch(0, 5 * budget.INODES // 8, self.gate(disk=60)))
            self.assertEqual(image.stat().st_size, budget.DISK + 19 * budget.GIB)
            # Never below the volume's floor and margin, never without evidence.
            self.assertFalse(budget.grow_scratch(budget.GIB, 0, self.gate(disk=40)))
            self.assertFalse(budget.grow_scratch(budget.GIB, 0, None))
        self.assertEqual(image.stat().st_size, budget.DISK + 19 * budget.GIB)
        self.assertTrue(budget.image_size_valid(budget.DISK + 19 * budget.GIB))
        self.assertFalse(budget.image_size_valid(budget.DISK - budget.GIB))
        self.assertFalse(budget.image_size_valid(budget.DISK + 1))
        self.assertEqual(budget.inode_budget(2 * budget.DISK), 2 * budget.INODES + 4096)

    def test_scratch_claims_are_learned_from_what_jobs_wrote(self):
        initial = budget.SCRATCH_RESERVATIONS['repository']
        self.assertEqual(budget.expected_scratch('repository', {}), initial)
        for _ in range(budget.PEAK_SAMPLES):
            budget.record_scratch('repository', (200 * budget.MIB, 3000))
        self.assertEqual(budget.expected_scratch('repository', budget.peaks()), (250 * budget.MIB, 3750))
        # Other classes keep their initial claims; a job that wrote nothing
        # still teaches its class a floor, not zero.
        self.assertEqual(budget.expected_scratch('check', budget.peaks()), budget.SCRATCH_RESERVATIONS['check'])
        for _ in range(budget.PEAK_SAMPLES):
            budget.record_scratch('text', (0, 0))
        self.assertEqual(budget.expected_scratch('text', budget.peaks()), (16 * budget.MIB, 256))
        # What a job used: the blocks of its files and its inodes.
        scratch = Path(self.temporary.name) / 'scratch'
        (scratch / 'work' / 'fictional-job' / 'src').mkdir(parents=True)
        (scratch / 'work' / 'fictional-job' / 'src' / 'a.txt').write_bytes(b'x' * 10000)
        (scratch / 'checks' / 'fictional-job').mkdir(parents=True)
        (scratch / 'checks' / 'fictional-job' / 'b.txt').write_bytes(b'y')
        production = budget.SCRATCH
        budget.SCRATCH = scratch
        self.addCleanup(setattr, budget, 'SCRATCH', production)
        # Windows reports no st_blocks: there a file's size in whole
        # 512-byte blocks stands for what it allocates.
        if not hasattr(os.lstat(scratch), 'st_blocks'):
            budget.os.lstat = lambda path: types.SimpleNamespace(st_blocks=-(-os.lstat(path).st_size // 512))
        used, inodes = budget.scratch_use('fictional-job')
        self.assertEqual(inodes, 3)
        self.assertGreaterEqual(used, 10001)
        self.assertEqual(budget.scratch_use('fictional-other'), (0, 0))

    def test_execution_scratch_floor_is_an_infrastructure_error(self):
        self.pool.f_bavail = 32 * 1024 ** 2 // 4096
        with self.assertRaisesRegex(RuntimeError, 'infrastructure_error:'):
            budget.scratch_runtime_floor()
        self.pool.f_bavail = 8 * budget.GIB // 4096
        self.pool.f_favail = 1024
        with self.assertRaisesRegex(RuntimeError, 'infrastructure_error:'):
            budget.scratch_runtime_floor()


class ArchiveTests(unittest.TestCase):
    def extract(self, entries):
        output = io.BytesIO()
        with tarfile.open(fileobj=output, mode='w:') as archive:
            for name, content, kind in entries:
                entry = tarfile.TarInfo(name)
                entry.type = kind
                entry.size = len(content) if kind == tarfile.REGTYPE else 0
                entry.linkname = '/outside/fictional-private'
                archive.addfile(entry, io.BytesIO(content) if kind == tarfile.REGTYPE else None)
        with tempfile.TemporaryDirectory() as directory:
            previous_argv, previous_stdin = sys.argv, sys.stdin
            previous_uid = getattr(unpack.os, 'geteuid', None)
            added_flags = []
            for name in ('O_NOFOLLOW',):
                if not hasattr(unpack.os, name):
                    setattr(unpack.os, name, 0)
                    added_flags.append(name)
            try:
                unpack.os.geteuid = lambda: 0
                sys.argv = ['bench-unpack', directory]
                sys.stdin = types.SimpleNamespace(buffer=io.BytesIO(output.getvalue()))
                unpack.main()
                return {str(file.relative_to(directory)): file.read_bytes() for file in Path(directory).rglob('*') if file.is_file()}
            finally:
                sys.argv, sys.stdin = previous_argv, previous_stdin
                if previous_uid is None:
                    del unpack.os.geteuid
                else:
                    unpack.os.geteuid = previous_uid
                for name in added_flags:
                    delattr(unpack.os, name)

    def test_only_data_files_are_created(self):
        self.assertEqual(self.extract([('fixture.txt', b'fictional data', tarfile.REGTYPE)]),
                         {'fixture.txt': b'fictional data'})

    def test_traversal_absolute_links_and_duplicate_paths_are_refused(self):
        for entries in ([('../outside', b'', tarfile.REGTYPE)],
                        [('/outside', b'', tarfile.REGTYPE)],
                        [('link', b'', tarfile.SYMTYPE)],
                        [('hardlink', b'', tarfile.LNKTYPE)],
                        [('same', b'a', tarfile.REGTYPE), ('same', b'b', tarfile.REGTYPE)]):
            with self.assertRaises(ValueError):
                self.extract(entries)


class LoginBoundaryTests(unittest.TestCase):
    """The actual Kimi-only launcher rejects invalid requests before setup.
    App-owned provider renewal is covered by the native sign-in suites."""

    def setUp(self):
        self.bash = shutil.which('bash') if sys.platform != 'win32' else next(
            (str(path) for path in (Path(r'C:\Program Files\Git\bin\bash.exe'),) if path.exists()), None)
        self.assertIsNotNone(self.bash, 'the launcher boundary tests require POSIX bash')
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)

    def login(self, *args):
        # Source the unchanged launcher with its real positional arguments.
        # Guards stop before either host setup or its absolute bench-run exec:
        # even a broken validation cannot create accounts or launch a provider.
        wrapper = '''
install() { printf 'unexpected install\n' >&2; exit 97; }
exec() { printf 'unexpected exec\n' >&2; exit 98; }
launcher=$1
shift
source "$launcher" "$@"
'''
        return subprocess.run(
            [self.bash, '--noprofile', '--norc', '-c', wrapper, 'fictional-login-test',
             source.with_name('bench-login').as_posix(), *args],
            cwd=self.temporary.name, capture_output=True, text=True, timeout=10)

    def assert_refused(self, *args):
        done = self.login(*args)
        self.assertEqual(done.returncode, 64, done.stderr)
        self.assertEqual(done.stdout, '')
        self.assertIn('usage: bench-login kimi ACCOUNT-ID', done.stderr)
        self.assertNotIn('unexpected install', done.stderr)
        self.assertNotIn('unexpected exec', done.stderr)
        self.assertEqual(list(Path(self.temporary.name).iterdir()), [])

    def test_other_providers_are_refused_before_setup(self):
        for provider in ('claude', 'codex', 'grok', 'zai', 'unknown', 'Kimi', ''):
            with self.subTest(provider=provider):
                self.assert_refused(provider, 'fictional-account')

    def test_invalid_account_ids_are_refused_before_setup(self):
        for account in ('', '.', '..', '../outside', 'nested/account', 'has space',
                        'semi;colon', '$(command)', 'nonascii-\u00e9', 'x' * 81):
            with self.subTest(account=account):
                self.assert_refused('kimi', account)

    def test_wrong_argument_counts_are_refused_before_setup(self):
        for args in ((), ('kimi',), ('kimi', 'fictional-account', 'extra')):
            with self.subTest(args=args):
                self.assert_refused(*args)

    def test_valid_account_ids_reach_only_the_setup_guard(self):
        # Positive control: the test intercepts setup, rather than making
        # every request fail independently of the launcher's validation.
        for account in ('fictional_Account-1', 'x' * 80):
            with self.subTest(account=account):
                done = self.login('kimi', account)
                self.assertEqual((done.returncode, done.stdout), (97, ''))
                self.assertEqual(done.stderr.strip(), 'unexpected install')
                self.assertEqual(list(Path(self.temporary.name).iterdir()), [])


def _cgroupv2_available():
    """True when the host has cgroupv2 with a writable subtree we can test in."""
    if sys.platform != 'linux':
        return False
    try:
        with open('/proc/mounts') as mounts:
            return any('cgroup2' in line for line in mounts)
    except OSError:
        return False


def _is_root():
    return os.geteuid() == 0 if hasattr(os, 'geteuid') else False


@unittest.skipUnless(sys.platform == 'linux', 'cgroup containment requires Linux')
@unittest.skipUnless(_cgroupv2_available(), 'cgroupv2 not available')
@unittest.skipUnless(_is_root(), 'cgroup containment tests require root')
class CgroupContainmentTests(unittest.TestCase):
    """Live cgroup containment tests: memory OOM, fork-bomb pids.max, disk fill.

    These run only on Linux with cgroupv2 and root. They create a temporary
    cgroup subtree, set hard limits, and verify the kernel enforces them."""

    CGROUP_ROOT = Path('/sys/fs/cgroup')

    def setUp(self):
        self.group_name = 'bench-test-containment-' + secrets.token_hex(8)
        self.group_path = self.CGROUP_ROOT / self.group_name
        self.group_path.mkdir()
        self.addCleanup(self._cleanup_group)
        self.scratch = tempfile.TemporaryDirectory()
        self.addCleanup(self.scratch.cleanup)

    def _cleanup_group(self):
        if not self.group_path.exists():
            return
        for child in sorted(self.group_path.glob('**'), reverse=True):
            if child == self.group_path:
                continue
            if child.is_dir():
                try:
                    child.rmdir()
                except OSError:
                    pass
        try:
            self.group_path.rmdir()
        except OSError:
            pass

    def _write_limit(self, filename, value):
        (self.group_path / filename).write_text(str(value))
        actual = (self.group_path / filename).read_text().strip()
        self.assertEqual(actual, str(value),
                         f'{filename} did not accept {value}: got {actual}')

    def _enable_controllers(self):
        needed = {'memory', 'pids'}
        available = set((self.CGROUP_ROOT / 'cgroup.controllers').read_text().split())
        missing = needed - available
        if missing:
            self.skipTest(f'controllers not available: {missing}')
        for ctrl in needed:
            try:
                (self.CGROUP_ROOT / 'cgroup.subtree_control').write_text(f'+{ctrl}')
            except OSError:
                self.skipTest(f'cannot enable {ctrl} controller')

    def test_memory_hog_is_oom_killed(self):
        self._enable_controllers()
        limit = 16 * MIB
        self._write_limit('memory.max', limit)
        (self.group_path / 'memory.swap.max').write_text('0')
        (self.group_path / 'memory.oom.group').write_text('1')
        allocator = (
            'import ctypes, os\n'
            f'open("{self.group_path}/cgroup.procs", "w").write(str(os.getpid()))\n'
            'blocks = []\n'
            'try:\n'
            '    while True:\n'
            '        blocks.append(ctypes.create_string_buffer(1048576))\n'
            'except (MemoryError, OSError):\n'
            '    pass\n'
        )
        result = subprocess.run(
            [sys.executable, '-c', allocator],
            capture_output=True, timeout=30)
        self.assertNotEqual(result.returncode, 0,
                            'memory hog should have been killed by OOM')
        events = (self.group_path / 'memory.events').read_text()
        self.assertRegex(events, r'oom_kill [1-9]',
                         'kernel should report at least one oom_kill')

    def test_fork_bomb_is_stopped_by_pids_max(self):
        self._enable_controllers()
        self._write_limit('pids.max', 5)
        forker = (
            'import os, sys\n'
            f'open("{self.group_path}/cgroup.procs", "w").write(str(os.getpid()))\n'
            'children = []\n'
            'for _ in range(100):\n'
            '    try:\n'
            '        pid = os.fork()\n'
            '        if pid == 0:\n'
            '            import time; time.sleep(10); os._exit(0)\n'
            '        children.append(pid)\n'
            '    except OSError:\n'
            '        break\n'
            'for c in children:\n'
            '    try:\n'
            '        os.waitpid(c, 0)\n'
            '    except ChildProcessError:\n'
            '        pass\n'
            'sys.exit(0 if len(children) < 100 else 1)\n'
        )
        result = subprocess.run(
            [sys.executable, '-c', forker],
            capture_output=True, timeout=30)
        self.assertEqual(result.returncode, 0,
                         'fork bomb should have been contained (fewer than 100 forks)')
        current = int((self.group_path / 'pids.current').read_text().strip())
        self.assertLessEqual(current, 5,
                             'pids.current should not exceed pids.max')

    def test_disk_fill_gets_enospc(self):
        scratch = Path(self.scratch.name)
        loop_file = scratch / 'loop.img'
        mount_point = scratch / 'mnt'
        mount_point.mkdir()
        loop_file.write_bytes(b'\0' * (4 * MIB))
        subprocess.check_call(['mkfs.ext4', '-q', '-F', str(loop_file)])
        subprocess.check_call(['mount', '-o', 'loop', str(loop_file), str(mount_point)])
        self.addCleanup(lambda: subprocess.call(['umount', '-l', str(mount_point)]))
        filler = mount_point / 'fill.bin'
        hit_enospc = False
        try:
            with open(filler, 'wb') as f:
                while True:
                    f.write(b'\x00' * (1 * MIB))
                    f.flush()
                    os.fsync(f.fileno())
        except OSError as exc:
            if exc.errno == errno.ENOSPC:
                hit_enospc = True
            else:
                raise
        self.assertTrue(hit_enospc, 'writing past the loop device should raise ENOSPC')
        vfs = os.statvfs(str(mount_point))
        self.assertLess(vfs.f_bavail, 16,
                        'almost no free blocks should remain after fill')


if __name__ == '__main__':
    unittest.main()
