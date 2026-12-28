"""Invented local fixtures for the bounded browser broker; no browser or WSL."""
import importlib.machinery
import importlib.util
import io
import json
import os
from pathlib import Path
import runpy
import signal
import tempfile
import types
import unittest
from unittest.mock import patch
import sys

sys.dont_write_bytecode = True

if os.name == 'nt':
    # pwd is used only at Linux launch; unit fixtures do not launch a runtime.
    sys.modules.setdefault('pwd', types.ModuleType('pwd'))
path = Path(__file__).resolve().parents[1]/'src-tauri/resources/benchmark-sandbox/bench-browser'
loader = importlib.machinery.SourceFileLoader('browser_broker',str(path))
spec = importlib.util.spec_from_loader(loader.name,loader)
broker = importlib.util.module_from_spec(spec)
loader.exec_module(broker)

class BrokerBounds(unittest.TestCase):
    def test_javascript_frame_is_forwarded_verbatim_at_both_limits(self):
        source = ('\ufeff\v\0é😀"\\\r\n').encode()
        source += b'\x0b' * (broker.MAX_SCREENSHOT - len(source))
        header = b'[{"argsCases":[{"args":[],"expected":0}],"functionName":"f"},[]]'
        header += b' ' * (broker.MAX_REQUEST - len(source) - len(header) - 8)
        frame = b'JS01' + len(header).to_bytes(4, 'big') + header + source
        self.assertIs(broker.validate_request(frame), frame)
        with self.assertRaises(ValueError):
            broker.validate_request(frame + b'x')

    def test_javascript_frame_rejects_bad_lengths_encoding_and_ambiguous_fields(self):
        for invalid in [b'JS01', b'JS02', b'JS01\xff\xff\xff\xff',
                        b'JS01\0\0\0\x07[{},[]]\xff',
                        b'JS01\0\0\0\x07[{},[]]' + b'x' * (broker.MAX_SCREENSHOT+1)]:
            with self.assertRaises(ValueError):
                broker.validate_request(invalid)
        for header in [b'{}', b'[{}]', b'[{},{}]', b'[{},[],0]', b'[{"x":1,"x":2},[]]',
                       b'[{"x":"\xff"},[]]']:
            with self.assertRaises(ValueError):
                broker.validate_request(b'JS01' + len(header).to_bytes(4, 'big') + header)

    def request(self, **values):
        return json.dumps({'kind':'render','output':'<p>Fixture</p>','spec':{},**values}).encode()

    def test_paths_are_owned_by_broker_and_expected_data_is_not_rewritten(self):
        spec={'argsCases':[{'args':[1],'expected':2}]}
        value=broker.validate_request(self.request(kind='javascript',spec=spec,
            screenshotPath='/etc/shadow',progressPath='/home/candidate/accounts/example'))
        self.assertIsNone(value['screenshotPath'])
        self.assertEqual(value['progressPath'],'/workspace/candidate-started')
        self.assertEqual(value['spec'],spec)
        self.assertEqual(broker.validate_request(self.request())['screenshotPath'],'/workspace/preview.png')

    def test_request_and_utf8_artifacts_are_capped(self):
        with self.assertRaises(ValueError):
            broker.validate_request(b' '*(broker.MAX_REQUEST+1))
        with self.assertRaises(ValueError):
            broker.validate_request(self.request(output='😀'*(broker.MAX_SCREENSHOT//4+1)))
        accepted=broker.validate_request(self.request(output='a'*broker.MAX_SCREENSHOT))
        self.assertEqual(len(accepted['output']),broker.MAX_SCREENSHOT)

    def test_only_judge_pngs_can_exceed_the_source_cap(self):
        self.assertEqual(broker.screenshot_limit('render'),6*1024*1024//4*3)
        self.assertEqual(broker.screenshot_limit('browser'),2*1024*1024)
        with self.assertRaises(ValueError):
            broker.validate_request(self.request(output='x'*(2*1024*1024+1)))

    def test_invalid_kinds_output_and_spec_are_rejected(self):
        for value in [{'kind':'shell'},{'output':{}},{'spec':[]},{'spec':None}]:
            with self.subTest(value=value),self.assertRaises(ValueError):
                broker.validate_request(self.request(**value))

    def test_artifacts_reject_hard_links_and_byte_overflow(self):
        # Windows names neither open flag. The size and the link count come
        # from fstat, which it has, so no flag stands for them there.
        flags={name:getattr(os,name,0) for name in ('O_NOFOLLOW','O_NONBLOCK')}
        with tempfile.TemporaryDirectory() as root,patch.multiple(broker.os,create=True,**flags):
            file=Path(root)/'image';file.write_bytes(b'12345')
            self.assertEqual(broker.read_regular(file,5),b'12345')
            with self.assertRaises(ValueError):
                broker.read_regular(file,4)
            hard=Path(root)/'hard';os.link(file,hard)
            with self.assertRaises(ValueError):
                broker.read_regular(file,5)

    @unittest.skipUnless(hasattr(os,'O_NOFOLLOW'),'Only POSIX refuses to open a symbolic link (O_NOFOLLOW)')
    def test_artifacts_reject_symbolic_links(self):
        with tempfile.TemporaryDirectory() as root:
            file=Path(root)/'image';file.write_bytes(b'12345')
            self.assertEqual(broker.read_regular(file,5),b'12345')
            link=Path(root)/'link';link.symlink_to(file)
            with self.assertRaises(OSError):
                broker.read_regular(link,5)

    def test_supervision_caps_response_and_diagnostics_before_extension(self):
        class Selector:
            def __init__(self):self.streams=[]
            def __enter__(self):return self
            def __exit__(self,*_):pass
            def register(self,stream,_events,name):self.streams.append(types.SimpleNamespace(fd=stream,fileobj=stream,data=name))
            def get_map(self):return self.streams
            def select(self,_timeout):return [(self.streams[0],None)]
            def unregister(self,stream):self.streams=[key for key in self.streams if key.fileobj!=stream]
        child=types.SimpleNamespace(stdout=1,stderr=2,wait=lambda **_:0)
        for name,limit in [('stdout',broker.MAX_RESPONSE),('stderr',broker.MAX_DIAGNOSTICS)]:
            if name=='stderr':child.stdout=None;child.stderr=2
            else:child.stdout=1;child.stderr=2
            # stdout EOF immediately exposes the stderr stream in the second case.
            chunks=iter(([b''] if name=='stderr' else [])+[b'a'*8192]*(limit//8192+1))
            with patch.object(broker.selectors,'DefaultSelector',Selector),patch.object(broker.os,'read',side_effect=lambda *_:next(chunks)):
                with self.assertRaises(ValueError):broker.supervise(child,1)

    def test_renderer_digests_come_from_one_complete_bench_digest_pass(self):
        files=[Path('/opt/distill-browser/a b'),Path('/opt/distill-browser/c')]
        answer=lambda lines:types.SimpleNamespace(stdout=''.join(line+'\n' for line in lines).encode())
        digest=lambda value,path:f'{value} {path}'
        with patch.object(broker.subprocess,'run',return_value=answer([digest('a'*64,path) for path in files])) as run:
            self.assertEqual(broker.digests(files),{str(path):'a'*64 for path in files})
        self.assertEqual(run.call_args.args[0],['/usr/local/sbin/bench-digest','browser',*map(str,files)])
        for bad in [[digest('a'*64,files[0])],[digest('-',files[0]),digest('a'*64,files[1])],
                    [digest('a'*64,files[1]),digest('a'*64,files[0])],[digest('A'*64,files[0]),digest('a'*64,files[1])]]:
            with patch.object(broker.subprocess,'run',return_value=answer(bad)):
                with self.assertRaises(ValueError):broker.digests(files)

    LIMIT='/proc/sys/user/max_user_namespaces'
    CLONE='/proc/sys/kernel/unprivileged_userns_clone'
    APPARMOR='/proc/sys/kernel/apparmor_restrict_unprivileged_userns'

    def kernel_policy(self, settings, release='6.18.58.1-microsoft-standard-WSL2'):
        class Proc:
            def __init__(self,path):self.path=str(path)
            def exists(self):return settings.get(self.path) is not None
            def read_text(self):return settings[self.path]+'\n'
        name=types.SimpleNamespace(release=release)
        with patch.object(broker.pathlib,'Path',Proc),patch.object(broker.os,'uname',lambda:name,create=True):
            return broker.kernel_policy()

    def test_receipt_survives_the_namespace_count_a_boot_derives_from_memory(self):
        # One WSL VM booted with 126861 and then 126862 user namespaces; the
        # receipt issued under one refused every status under the other.
        boots=[self.kernel_policy({self.LIMIT:count}) for count in ('126861','126862','15000')]
        self.assertEqual(boots[0],boots[1])
        self.assertEqual(boots[0],boots[2])
        self.assertNotEqual(boots[0],self.kernel_policy({self.LIMIT:'0'}))
        self.assertNotEqual(boots[0],self.kernel_policy({}))

    def test_kernel_release_and_the_other_settings_stay_as_read(self):
        policy=self.kernel_policy({self.LIMIT:'126861',self.CLONE:'1',self.APPARMOR:'1'})
        self.assertEqual(policy,{'release':'6.18.58.1-microsoft-standard-WSL2',
            'settings':{self.LIMIT:'nonzero',self.CLONE:'1',self.APPARMOR:'1'}})
        self.assertNotEqual(policy['settings'],
                            self.kernel_policy({self.LIMIT:'126861',self.CLONE:'2',self.APPARMOR:'1'})['settings'])
        self.assertNotEqual(self.kernel_policy({self.LIMIT:'126861'}),
                            self.kernel_policy({self.LIMIT:'126861'},release='6.18.59.1-microsoft-standard-WSL2'))

    def test_a_refused_receipt_names_what_moved(self):
        def manifest(release='6.18.58.1',clone=None,digest='a'*64,spec='151'):
            return {'spec':{'chromiumVersion':spec},'launchProof':broker.LAUNCH_PROOF,
                    'kernelPolicy':{'release':release,'settings':{self.LIMIT:'nonzero',self.CLONE:clone}},
                    'files':{'/opt/distill-browser/fonts.conf':{'sha256':digest},'/usr/local/sbin/bench-run':{'sha256':'b'*64}}}
        issued=manifest()
        self.assertEqual(broker.drift(issued,manifest(release='6.18.59.1')),'kernel release 6.18.58.1 -> 6.18.59.1')
        self.assertEqual(broker.drift(issued,manifest(clone='0')),f'{self.CLONE} None -> 0')
        self.assertEqual(broker.drift(issued,manifest(digest='c'*64)),'1 renderer file(s), first /opt/distill-browser/fonts.conf')
        self.assertEqual(broker.drift(issued,manifest(spec='152')),'spec')
        self.assertEqual(broker.drift([],manifest()),'the receipt is not an object')
        self.assertEqual(broker.drift({**issued,'kernelPolicy':None},manifest()),
            f'kernel release None -> 6.18.58.1; {self.LIMIT} None -> nonzero')

    def run_broker(self, *argv, euid=1000, opened=None):
        out,err=io.StringIO(),io.StringIO()
        flags={name:getattr(os,name,0) for name in ('O_NOFOLLOW','O_NONBLOCK')}
        with patch.object(sys,'argv',[str(path),*argv]),patch.object(os,'geteuid',lambda:euid,create=True),\
             patch.multiple(os,create=True,**flags),patch.object(os,'open',side_effect=opened or os.open),\
             patch.object(signal,'signal'),patch.object(sys,'stdout',out),patch.object(sys,'stderr',err),\
             self.assertRaises(SystemExit) as exit:
            runpy.run_path(str(path),run_name='__main__')
        self.assertEqual(exit.exception.code,1)
        self.assertEqual(json.loads(out.getvalue()),{'error':'Isolated browser broker failed; inspect readiness and limits'})
        return err.getvalue()

    def test_only_a_failed_status_names_its_cause(self):
        self.assertEqual(self.run_broker('status'),'ValueError: Trusted browser broker requires root\n')
        for argv in [('evaluate','fixture','20'),('provision-receipt','fixture'),
                     ('admitted','fixture','20'),('admitted-proof','fixture','20')]:
            with self.subTest(argv=argv):
                self.assertEqual(self.run_broker(*argv),'')

    def test_a_status_failing_inside_names_the_runtime_and_keeps_both_ends(self):
        missing=FileNotFoundError(2,'No such file or directory','/opt/distill-browser/runtime.json')
        self.assertEqual(self.run_broker('status',euid=0,opened=missing),f'FileNotFoundError: {missing}\n')
        long=FileNotFoundError(2,'No such file or directory','/opt/distill-browser/'+'x'*900+'/end')
        cause=f'FileNotFoundError: {long}'
        line=self.run_broker('status',euid=0,opened=long).rstrip('\n')
        self.assertEqual(len(line),500)
        self.assertEqual(line,cause[:250]+' ... '+cause[-245:])
        self.assertTrue(line.endswith("/end'"))

if __name__=='__main__':
    unittest.main()
