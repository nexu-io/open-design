import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit
from email.parser import BytesParser
from email.policy import default as email_policy

file = Path(__file__).resolve().parents[1] / 'scripts/deploy-game-templates-dev.py'
sys.path.insert(0, str(file.parent))
import prism_dev_warp as transport

spec = importlib.util.spec_from_file_location('delivery', file)
delivery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(delivery)
delivery.FILES = 'https://prism.test/files/'
commit = '1' * 40
player = delivery.FILES + 'a' * 64


def game(slug):
    return dict(id=slug, bundle=dict(sha256='b' * 64, bytes=123), title='Game', controls='Tap',
                description='Test game', i18n={'zh-CN': dict(title='测试游戏')})


def fixture():
    page = dict(pageId='templates.game', games=[
        dict(id='hidden', isVisible=False, name='Jeu', controls='Touchez', summary='Résumé', tags=['featured'],
             coverImageUrl='custom-cover', url='custom-preview'),
        dict(id='cms-only', url='custom'), dict(id='withdrawn', isVisible=True),
    ])
    manifest = dict(schemaVersion=1, commit=commit, games=[game('new'), game('hidden')], withdrawn=['withdrawn'])
    return manifest, dict(publicationId='old', content={'fr': page, 'en': json.loads(json.dumps(page))})


class DeliveryTest(unittest.TestCase):
    def test_importer_reads_the_origin_passed_by_the_deploy_workflow(self):
        importer = importlib.util.module_from_spec(spec)
        with patch.dict(os.environ, APP_PRISM_INTERNAL_ORIGIN='https://files.example.test/', clear=True):
            spec.loader.exec_module(importer)
        self.assertEqual(importer.FILES, 'https://files.example.test/files/')

    def test_head_uses_default_channel_when_omitted(self):
        live = dict(publicationId='p', versionId='v', schemaId='s')
        head = dict(environment='dev', current_publication_id='p', version_id='v', schema_id='s', delivery_status='succeeded')
        resource = dict(resource=dict(id=delivery.RESOURCE, workspace_id='w'), heads=[head])
        warp = Mock()
        warp.query.return_value = resource
        self.assertEqual(delivery.warp_heads(warp, live, 'w')['dev'], head)
        head['channel'] = 'another-channel'
        with self.assertRaisesRegex(ValueError, 'Missing dev/default head'):
            delivery.warp_heads(warp, live, 'w')

    def test_public_failure_summary_excludes_raw_exception_text(self):
        with TemporaryDirectory() as root:
            summary = Path(root) / 'summary'
            with patch.dict(os.environ, GITHUB_STEP_SUMMARY=str(summary)):
                for message in ('FILES request returned HTTP 403', 'private diagnostic with sensitive fields'):
                    with self.assertRaises(ValueError), delivery.report_failure('file verification'):
                        raise ValueError(message)
            self.assertEqual(summary.read_text().splitlines(), ['Prism dev failed during file verification (FILES HTTP 403).',
                                                               'Prism dev failed during file verification.'])

    def test_merge_preserves_editorial_choices_and_translations(self):
        manifest, release = fixture()
        pages, changed, added = delivery.plan(manifest, release, player)
        self.assertEqual(added, {'new'})
        self.assertEqual(changed, {'withdrawn', 'hidden', 'new'})
        hidden, custom, withdrawn, new = pages['fr']['games']
        self.assertEqual(hidden['name'], 'Jeu')
        self.assertEqual(hidden['tags'], ['featured'])
        self.assertEqual(hidden['url'], 'custom-preview')
        self.assertEqual(hidden['coverImageUrl'], 'custom-cover')
        self.assertFalse(hidden['isVisible'])
        self.assertEqual(custom, release['content']['fr']['games'][1])
        self.assertFalse(withdrawn['isVisible'])
        self.assertTrue(release['content']['fr']['games'][2]['isVisible'])
        self.assertFalse(new['isVisible'])
        self.assertEqual(new['url'], player + '#' + 'b' * 64)
        self.assertEqual(pages['en']['games'][0]['name'], 'Game')
        self.assertEqual(delivery.plan(manifest, {'content': pages}, player)[1], set())

    def test_local_input_cannot_publish(self):
        with self.assertRaisesRegex(ValueError, 'read-only'):
            delivery.run(SimpleNamespace(commit=commit, manifest='local', apply=True))

    def test_internal_upload_uses_verified_staged_zip_without_public_download(self):
        data = b'new game bundle'
        digest = hashlib.sha256(data).hexdigest()
        lock = dict(sha256=digest, bytes=len(data))
        with TemporaryDirectory() as temp:
            work = Path(temp)
            staged = work / 'objects' / (digest + '.zip')
            staged.parent.mkdir()
            staged.write_bytes(data)
            args = SimpleNamespace(receipts=work, workspace='test', folder='games')
            def read_back(argv, check):
                self.assertEqual(argv[-1], delivery.FILES + digest)
                Path(argv[argv.index('--output') + 1]).write_bytes(data)
            upload = Mock()
            with patch.object(delivery.subprocess, 'check_output', return_value='404'), \
                 patch.object(delivery.subprocess, 'run', read_back):
                delivery.mirror(upload, work, args, 'demo', lock)
                argv = upload.call_args.args
                self.assertEqual(argv[argv.index('--file') + 1], str(staged))
                staged.write_bytes(b'incorrect')
                with self.assertRaisesRegex(ValueError, 'Invalid bundle bytes'):
                    delivery.mirror(upload, work, args, 'demo', lock)
                upload.assert_called_once()

    def test_build_run_must_be_a_main_push_from_the_staging_workflow(self):
        run = dict(id=50, path='.github/workflows/deploy-game-templates-dev.yml',
                   head_sha=commit, head_branch='main', head_repository={'full_name': delivery.REPO},
                   event='push', conclusion=None)
        for change in [dict(head_sha='2' * 40), dict(head_branch='feature'),
                       dict(event='pull_request'), dict(head_repository={'full_name': 'other/repo'}),
                       dict(path='.github/workflows/publish-template-catalog.yml'), dict(path='.github/workflows/other.yml')]:
            with self.subTest(change=change), patch.object(delivery, 'cli_json', return_value=run | change) as api:
                with self.assertRaisesRegex(ValueError, 'No verified'):
                    delivery.from_github(commit, Path('.'), 50)
                api.assert_called_once()

    def test_recovery_prefers_staging_then_current_then_legacy_publishers_for_the_exact_sha(self):
        def run(number, workflow, event='push', **overrides):
            return dict(dict(id=number, path='.github/workflows/' + workflow, head_sha=commit, head_branch='main',
                             head_repository={'full_name': delivery.REPO}, event=event, conclusion='success'), **overrides)

        current = 'publish-template-catalog.yml'
        staged = run(1, 'deploy-game-templates-dev.yml', conclusion=None)
        public = run(2, current)
        historical = run(3, 'publish-game-templates.yml', 'workflow_dispatch')
        rejected = [run(4, current, 'workflow_dispatch'), run(5, current, conclusion='failure'),
                    run(6, current, head_sha='2' * 40), run(7, current, head_branch='cloud/main'),
                    run(8, current, head_repository={'full_name': 'fork/example'}), run(9, current, head_repository=None)]
        for available in ([historical, public, staged], [historical, public], [historical]):
            expected = min(r['id'] for r in available)
            with self.subTest(expected=expected), TemporaryDirectory() as tmp:
                directory = Path(tmp)
                artifact = ('prism-games-' if expected == 1 else 'game-templates-') + commit

                def api(*args):
                    if '--paginate' in args:
                        self.assertIn('head_sha=' + commit, args[-1])
                        return [{'workflow_runs': rejected}, {'workflow_runs': available}]
                    self.assertEqual(args[-1], f'repos/{delivery.REPO}/actions/runs/{expected}/artifacts?name={artifact}')
                    return {'artifacts': [dict(name=artifact, expired=False)]}

                def download(argv, check):
                    self.assertEqual(argv, ['gh', 'run', 'download', str(expected), '--repo', delivery.REPO,
                                            '--name', artifact, '--dir', directory])
                    if expected == 1:
                        (directory / 'objects').mkdir()
                    (directory / 'game-templates.json').write_text(json.dumps({'commit': commit}))

                with patch.object(delivery, 'cli_json', api), patch.object(delivery.subprocess, 'run', download):
                    self.assertEqual(delivery.from_github(commit, directory), {'commit': commit})

    def test_dev_publish_validates_all_locales_and_only_uses_the_verified_artifact(self):
        manifest, release = fixture()
        release.update(schemaId='test-schema', version='1.0.0')
        pages = delivery.plan(manifest, release, player)[0]
        with TemporaryDirectory() as tmp:
            receipts = Path(tmp)
            args = SimpleNamespace(commit=commit, apply=True, version='1.1.0', manifest=None, player=player,
                                   workspace='workspace', folder='folder', receipts=receipts, prism='prism')
            writes = []
            remote = {}
            def cli(*argv):
                if argv[2] == 'versions':
                    return dict(items=[dict(id=remote['id'], edit_revision=2)])
                cmd = json.loads(Path(argv[argv.index('--file') + 1]).read_text())
                if cmd.get('kind') == 'resource':
                    return dict(heads=[dict(environment='dev', current_publication_id='old')])
                if cmd.get('kind') == 'content':
                    return dict(content=dict(content=remote['contents'][cmd['locale']]))
                writes.append(cmd['operation'])
                remote['id'] = cmd['versionId']
                if cmd['operation'] == 'replace-contents':
                    self.assertEqual(cmd['expectedRevision'], 1)
                    remote['contents'] = cmd['contents']
                if cmd['operation'] == 'publish-dev':
                    self.assertEqual(cmd['expectedRevision'], 2)
                    self.assertEqual(cmd['channel'], 'default')
                result = dict(result=dict(edit_revision=1), state='succeeded')
                Path(argv[-1]).write_text(json.dumps(result))
                return result
            def live():
                if 'publish-dev' in writes:
                    return dict(versionId=remote['id'], content=pages, version=args.version, publicationId='next')
                return release
            with patch.object(delivery, 'from_github', return_value=manifest), patch.object(delivery, 'published', live), \
                 patch.object(delivery, 'mirror') as mirror, patch.object(delivery, 'cli_json', cli):
                delivery.run(args)
                self.assertEqual(mirror.call_count, 2)
            self.assertEqual(writes, ['create-version', 'replace-contents', 'publish-dev'])


class HostedDeliveryTest(unittest.TestCase):
    def setUp(self):
        self.manifest, self.live = fixture()
        self.live.update(resourceId=delivery.RESOURCE, environment='dev', channel='default', schemaId='schema',
                         versionId='initial', version='1.0.0')
        self.archive = b'playable game bundle'
        self.digest = hashlib.sha256(self.archive).hexdigest()
        for item in self.manifest['games']:
            item['bundle'] = dict(sha256=self.digest, bytes=len(self.archive))
        player_bytes = b'original player'
        self.player_digest = hashlib.sha256(player_bytes).hexdigest()
        self.files = {self.player_digest: player_bytes}
        self.args = SimpleNamespace(commit=commit, apply=True, version='1.2.0', manifest=None,
                                    player=delivery.FILES + self.player_digest, workspace='workspace', folder='folder')
        self.env = {'PRISM_TOKEN': 'prm_' + 'x' * 43}
        self.paths = {}
        for role, suffix in [('MACHINE', 'api'), ('FILES', 'files'), ('CHANNEL', 'channel')]:
            path = '/w/opengame-prism-dev-' + suffix
            self.paths[role] = path
            self.env[f'OPENGAME_PRISM_{role}_WARP_URL'] = 'https://' + transport.HOST + path
            self.env[f'OPENGAME_PRISM_{role}_WARP_TOKEN'] = 'key-' + role
        self.row = None
        self.contents = {}
        self.status = 'succeeded'
        self.calls = []
        self.commands = []
        self.publications = []
        self.publish_ids = []
        self.interrupt = None
        self.corrupt_live = False
        self.identity = dict(collection='api_tokens', tokenId='token', id='tok:token', workspaceId=self.args.workspace,
                             scopes=['content:read', 'content:write', 'dev:publish', 'files:write'],
                             resourceIds=[delivery.RESOURCE])
        self.enterContext(patch.dict(os.environ, self.env, clear=True))
        self.enterContext(patch.object(delivery, 'CHANNEL', 'https://dev.test/resources/' +
                                      delivery.RESOURCE + '/channels/default/main.json'))
        self.enterContext(patch.object(delivery, 'from_github', self.stage))
        self.connection = self.enterContext(patch.object(transport, 'HTTPSConnection'))
        self.connection.return_value.request.side_effect = self.http

    def stage(self, sha, work, run):
        self.assertEqual(sha, commit)
        (work / 'objects').mkdir()
        (work / 'objects' / (self.digest + '.zip')).write_bytes(self.archive)
        return self.manifest

    def http(self, method, path, body, headers):
        self.assertEqual(self.connection.call_args.args, (transport.HOST,))
        role, = [role for role, prefix in self.paths.items() if path.startswith(prefix + '/')]
        url = urlsplit(path.removeprefix(self.paths[role]))
        self.calls.append((method, role, url.path))
        self.assertEqual(headers['X-Warp-Token'], 'key-' + role)
        self.assertNotIn('Cookie', headers)
        self.assertEqual(headers.get('Authorization'), 'Bearer ' + self.env['PRISM_TOKEN'] if role == 'MACHINE' else None)
        response = Mock(status=200)
        if role == 'FILES':
            self.assertEqual(method, 'GET')
            digest = url.path.removeprefix('/files/')
            self.assertEqual(url.path, '/files/' + digest)
            data = self.files.get(digest, b'')
            response.status = 200 if digest in self.files else 404
        elif role == 'CHANNEL':
            self.assertEqual((method, url.path), ('GET', f'/resources/{delivery.RESOURCE}/channels/default/main.json'))
            data = json.dumps(self.live).encode()
        elif url.path == '/api/machine/v1/whoami':
            self.assertEqual(method, 'GET')
            data = json.dumps(self.identity).encode()
        elif url.path == '/api/machine/v1/files':
            self.assertEqual(method, 'POST')
            msg = BytesParser(policy=email_policy).parsebytes(f'Content-Type: {headers["Content-Type"]}\r\n\r\n'.encode() + body)
            fields = {p.get_param('name', header='Content-Disposition'): p.get_payload(decode=True) for p in msg.iter_parts()}
            self.assertEqual(set(fields), {'workspaceId', 'folderId', 'visibility', 'file', 'filename', 'contentType', 'requestId'})
            self.assertEqual((fields['workspaceId'], fields['folderId'], fields['visibility'], fields['contentType']),
                             (b'workspace', b'folder', b'internal', b'application/zip'))
            self.assertEqual(fields['file'], self.archive)
            self.files[self.digest] = fields['file']
            data = json.dumps(dict(sha256=self.digest, visibility='internal', url=delivery.FILES + self.digest)).encode()
            response.status = 201
        else:
            self.assertEqual(url.path, '/api/machine/v1/editorial')
            if method == 'GET':
                fields = {k: v[0] for k, v in parse_qs(url.query).items()}
                self.assertEqual(fields['resourceId'], delivery.RESOURCE)
                data = json.dumps(self.query(fields)).encode()
            else:
                cmd = json.loads(body)
                self.assertEqual(cmd['resourceId'], delivery.RESOURCE)
                data = json.dumps(self.command(cmd)).encode()
                if self.interrupt == cmd['operation']:
                    raise ConnectionResetError('Mutation response lost')
        response.read.return_value = data
        self.connection.return_value.getresponse.return_value = response

    def query(self, q):
        if q['kind'] == 'resource':
            dev = dict(environment='dev', channel='default', current_publication_id=self.live['publicationId'],
                       schema_id='schema', version_id=self.live['versionId'], delivery_status=self.status, version_revision=2)
            return dict(resource=dict(id=delivery.RESOURCE, workspace_id='workspace'), heads=[dev])
        if q['kind'] == 'version':
            if self.row:
                self.assertEqual(q['id'], self.row['id'])
            return dict(items=[self.row] if self.row else [])
        if q['kind'] == 'publications':
            self.assertEqual((q['environment'], q['channel'], q['versionId']), ('dev', 'default', self.row['id']))
            return dict(items=self.publications)
        self.assertEqual((q['kind'], q['type'], q['id']), ('content', 'version', self.row['id']))
        return dict(content=dict(content=self.contents[q['locale']]))

    def command(self, cmd):
        op = cmd['operation']
        self.commands.append(op)
        if op == 'create-version':
            self.assertIsNone(self.row)
            self.row = dict(id=cmd['versionId'], semantic_version=cmd['semanticVersion'], note=cmd['note'],
                            edit_revision=1, schema_id='schema', contents=[])
        elif op == 'replace-contents':
            self.assertEqual(cmd['expectedRevision'], 1)
            self.contents = cmd['contents']
            self.row.update(edit_revision=2, contents=[dict(locale=k) for k in self.contents])
        else:
            self.assertEqual((op, cmd['expectedRevision'], cmd['channel']), ('publish-dev', 2, 'default'))
            self.publish_ids.append(cmd['requestId'])
            if self.interrupt == 'delivery':
                self.publications = [dict(created_by=self.identity['id'], version_revision=2, delivery_status='pending')]
                raise ConnectionResetError('Publication created, delivery pending')
            self.live.update(versionId=self.row['id'], version=self.args.version, publicationId='next',
                             content={k: json.loads(v) for k, v in self.contents.items()})
            if self.corrupt_live:
                self.live['content']['en']['games'].pop()
            return dict(id='next', deliverId='next')
        return dict(id=self.row['id'], edit_revision=self.row['edit_revision'])

    def test_fresh_runners_recover_ambiguous_create_save_and_publish(self):
        for self.interrupt in ('create-version', 'replace-contents', 'publish-dev'):
            with self.assertRaises(ConnectionResetError):
                delivery.run(self.args)
        self.interrupt = None
        delivery.run(self.args)
        self.assertEqual(self.commands, ['create-version', 'replace-contents', 'publish-dev'])
        self.assertEqual(self.calls.count(('POST', 'MACHINE', '/api/machine/v1/files')), 1)
        self.assertEqual(self.live['content']['fr']['games'][-1]['url'], self.args.player + '#' + self.digest)
        self.status = 'failed'
        with self.assertRaisesRegex(ValueError, 'dev head'):
            delivery.run(self.args)

    def test_conflicting_revision_and_changed_head_are_rejected_on_replay(self):
        self.interrupt = 'replace-contents'
        with self.assertRaises(ConnectionResetError):
            delivery.run(self.args)
        self.row['edit_revision'] = 3
        with self.assertRaisesRegex(ValueError, 'revision'):
            delivery.run(self.args)
        self.row['edit_revision'] = 2
        self.contents['en'] = '{}'
        with self.assertRaisesRegex(ValueError, 'reviewed content'):
            delivery.run(self.args)
        self.live['publicationId'] = 'newer'
        with self.assertRaisesRegex(ValueError, 'different plan'):
            delivery.run(self.args)
        self.assertNotIn('publish-dev', self.commands)

    def test_pending_delivery_reuses_the_original_actor_request_id(self):
        self.interrupt = 'delivery'
        with self.assertRaises(ConnectionResetError):
            delivery.run(self.args)
        self.interrupt = None
        with patch.dict(self.identity, id='tok:rotated', tokenId='rotated'), self.assertRaisesRegex(ValueError, 'existing candidate'):
            delivery.run(self.args)
        delivery.run(self.args)
        self.assertEqual(len(self.publish_ids), 2)
        self.assertEqual(self.publish_ids[0], self.publish_ids[1])

    def test_live_contents_must_match_after_success(self):
        self.corrupt_live = True
        with self.assertRaisesRegex(ValueError, 'read-back'):
            delivery.run(self.args)

    def test_plan_validates_identity_reads_player_and_never_writes(self):
        self.args.apply = False
        delivery.run(self.args)
        self.assertIn(('GET', 'FILES', '/files/' + self.player_digest), self.calls)
        self.files[self.player_digest] = b'wrong player'
        with self.assertRaisesRegex(ValueError, 'file bytes'):
            delivery.run(self.args)
        self.identity['resourceIds'] = ['another resource']
        with self.assertRaisesRegex(ValueError, 'token workspace'):
            delivery.run(self.args)
        self.assertTrue(all(method == 'GET' for method, _, _ in self.calls))

    def test_console_token_and_workspace_restrictions(self):
        self.args.apply = False
        with patch.dict(self.identity, workspaceId=None, resourceIds=None):
            delivery.run(self.args)
        with patch.dict(self.identity, workspaceId='unrelated'), self.assertRaisesRegex(ValueError, 'token workspace'):
            delivery.run(self.args)
        with patch.dict(self.identity, scopes=['content:read', 'prod:submit']), self.assertRaisesRegex(ValueError, 'scopes'):
            delivery.run(self.args)
        self.assertTrue(all(method == 'GET' for method, _, _ in self.calls))

    def test_gateway_configuration_and_redirects_fail_closed(self):
        key = 'OPENGAME_PRISM_MACHINE_WARP_URL'
        for value in ('', self.env['OPENGAME_PRISM_FILES_WARP_URL'], self.env[key] + '?q=1', 'https://example.test'):
            with patch.dict(os.environ, {key: value}), self.assertRaisesRegex(ValueError, 'Invalid'):
                delivery.run(self.args)
        self.connection.assert_not_called()
        self.connection.return_value.request.side_effect = None
        self.connection.return_value.getresponse.return_value = Mock(status=307)
        with self.assertRaisesRegex(ValueError, 'HTTP 307'):
            delivery.run(self.args)
        self.connection.return_value.request.assert_called_once()


if __name__ == '__main__':
    unittest.main()
