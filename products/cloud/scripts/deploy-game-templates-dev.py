"""Import a verified public main build into Prism dev locally or through the dev gateway."""
import argparse
import copy
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import uuid

REPO = 'nexu-io/opengame'
RESOURCE = 'b298833a-6acd-4353-8244-1b9353648f67'
CHANNEL = os.getenv('OPENGAME_PRISM_DEV_CHANNEL_URL', '')
FILES = os.getenv('APP_PRISM_INTERNAL_ORIGIN', '').rstrip('/') + '/files/'
BUNDLES = 'https://releases.open-design.ai/open-game/games/objects/'
HASH = r'[0-9a-f]{64}'
SLUG = r'[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}'


def require(condition, message):
    if not condition:
        raise ValueError(message)


@contextmanager
def report_failure(stage):
    try:
        yield
    except Exception as error:
        summary = os.getenv('GITHUB_STEP_SUMMARY')
        if summary:
            # Only controlled stage names and gateway HTTP codes belong in the public run.
            http = re.fullmatch(r'(MACHINE|FILES|CHANNEL) request returned HTTP ([1-5][0-9]{2})', str(error))
            detail = f' ({http[1]} HTTP {http[2]})' if http else ''
            with open(summary, 'a') as out:
                out.write(f'Prism dev failed during {stage}{detail}.\n')
        raise


def cli_json(*args):
    return json.loads(subprocess.check_output(args))


def fetch_json(url):
    return cli_json('curl', '--fail', '--silent', '--show-error', '--max-time', '90', url)


def from_github(commit, directory, build_run=None):
    staging = 'deploy-game-templates-dev.yml'
    legacy = 'publish-game-templates.yml'
    if build_run is not None:
        runs = [cli_json('gh', 'api', f'repos/{REPO}/actions/runs/{int(build_run)}')]
        workflows = [staging]
    else:
        # Repository history includes successful runs of the retired standalone publisher.
        pages = cli_json('gh', 'api', '--paginate', '--slurp', f'repos/{REPO}/actions/runs'
                         f'?branch=main&head_sha={commit}&per_page=100')
        runs = [run for page in pages for run in page['workflow_runs']]
        workflows = [staging, 'publish-template-catalog.yml', legacy]
    for workflow in workflows:
        staged = workflow == staging
        for run in runs:
            if (run['path'] != '.github/workflows/' + workflow or run['head_sha'] != commit
                    or run['head_branch'] != 'main' or (run.get('head_repository') or {}).get('full_name') != REPO
                    or run['event'] not in (('push', 'workflow_dispatch') if workflow == legacy else ('push',))
                    or (not staged and run['conclusion'] != 'success')):
                continue
            artifact = ('prism-games-' if staged else 'game-templates-') + commit
            artifacts = cli_json('gh', 'api', f'repos/{REPO}/actions/runs/{run["id"]}/artifacts?name={artifact}')
            if any(a['name'] == artifact and not a['expired'] for a in artifacts['artifacts']):
                subprocess.run(['gh', 'run', 'download', str(run['id']), '--repo', REPO, '--name',
                                artifact, '--dir', directory], check=True)
                require(not staged or (directory / 'objects').is_dir(), 'Staged archive directory is missing')
                return json.loads((directory / 'game-templates.json').read_text())
    raise ValueError('No verified template artifact found for this main commit')


def published(warp=None):
    require(re.fullmatch(r'https://[a-zA-Z0-9.-]+/files/', FILES), 'Configure APP_PRISM_INTERNAL_ORIGIN')
    require(re.fullmatch(r'https://[a-zA-Z0-9.-]+/resources/' + re.escape(RESOURCE) + '/channels/default/main.json', CHANNEL),
            'Configure OPENGAME_PRISM_DEV_CHANNEL_URL for the game directory')
    release = warp.channel() if warp else fetch_json(CHANNEL)
    require(release['resourceId'] == RESOURCE and release['environment'] == 'dev'
            and release['channel'] == 'default' and release['content'], 'Unexpected Prism publication')
    return release


def plan(manifest, release, player):
    require(manifest['schemaVersion'] == 1 and manifest['games'], 'Invalid game catalog')
    games = {game['id']: game for game in manifest['games']}
    withdrawn = set(manifest['withdrawn'])
    require(len(games) == len(manifest['games']) and not withdrawn.intersection(games), 'Duplicate game IDs')
    for slug, game in games.items():
        lock = game['bundle']
        require(re.fullmatch(SLUG, slug) and re.fullmatch(HASH, lock['sha256'])
                and type(lock['bytes']) is int and 0 < lock['bytes'] <= 50 * 1024 * 1024,
                'Invalid or oversized Prism bundle: ' + slug)
    result = copy.deepcopy(release['content'])
    changed, added = set(), set()
    for locale, page in result.items():
        require(page['pageId'] == 'templates.game', 'Unexpected Prism page')
        existing = {row['id']: row for row in page['games']}
        require(len(existing) == len(page['games']), 'Duplicate Prism card: ' + locale)
        for slug in withdrawn.intersection(existing):
            if existing[slug].get('isVisible', True):
                existing[slug]['isVisible'] = False
                changed.add(slug)
        for slug, game in games.items():
            row = existing.get(slug)
            new = row is None
            if new:
                # Editors decide when a new official card becomes visible.
                row = {'id': slug, 'isVisible': False, 'author': 'OpenGame',
                       'genre': game.get('genre') or 'Game', 'style': game.get('style') or 'Game'}
                page['games'].append(row)
                added.add(slug)
            before = row.copy()
            localized = {key.lower(): val for key, val in (game.get('i18n') or {}).items()}
            translation = localized.get(locale.lower(), {})
            for git_key, cms_key in [('title', 'name'), ('description', 'summary'), ('controls', 'controls')]:
                value = translation.get(git_key)
                if not value and (locale == 'en' or new or not row.get(cms_key)):
                    value = game.get(git_key)
                if value:
                    row[cms_key] = value
                require(isinstance(row.get(cms_key), str) and row[cms_key].strip(), f'Missing {cms_key}: {locale}/{slug}')
            digest = game['bundle']['sha256']
            source = FILES + digest
            if row.get('source') != source:
                old_source = row.get('source', '')
                row['source'] = source
                preview = row.get('url', '')
                if not preview or re.fullmatch(re.escape(FILES) + HASH + '#' + HASH, preview):
                    require(re.fullmatch(re.escape(FILES) + HASH, player), 'Configure the internal Prism game preview player URL')
                    row['url'] = player + '#' + digest
                if row.get('creationPrompt') and re.fullmatch(re.escape(FILES) + HASH, old_source):
                    old_hash = old_source.rsplit('/', 1)[1]
                    row['creationPrompt'] = row['creationPrompt'].replace(old_source, source).replace(
                        'https://r.open-design.ai/files/' + old_hash, source)
            if row != before:
                changed.add(slug)
    return result, changed, added


def run(args):
    require(re.fullmatch(r'[0-9a-f]{40}', args.commit), 'Pass the full main commit SHA')
    require(not (args.manifest and args.apply), 'Local manifests are only accepted for read-only plans')
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        with report_failure('build artifact verification'):
            manifest = json.loads(args.manifest.read_text()) if args.manifest else from_github(args.commit, work, getattr(args, 'build_run', None))
            require(manifest['commit'] == args.commit, 'Artifact commit mismatch')
        warp = None
        if any(key.startswith('OPENGAME_PRISM_') and '_WARP_' in key for key in os.environ):
            from prism_dev_warp import Warp
            with report_failure('gateway configuration, machine identity and player verification'):
                warp = Warp(RESOURCE)
                warp.preflight(args.workspace, FILES, args.player, args.apply)
        with report_failure('dev channel read and catalog planning'):
            base = published(warp) if warp else published()
            pages, changed, added = plan(manifest, base, args.player)
        print(f'{args.commit[:12]} -> dev/default {base["version"]}: {len(changed)} changed, '
              f'{len(added)} newly introduced (hidden), {len(pages)} locales', flush=True)
        if os.getenv('GITHUB_STEP_SUMMARY'):
            with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as summary:
                summary.write(f'Template plan: {len(changed)} changed, {len(added)} new (hidden), {len(pages)} locales.\n')
        if getattr(args, 'diff', False):
            for locale, page in pages.items():
                previous = {row['id']: row for row in base['content'][locale]['games']}
                for row in page['games']:
                    before = previous.get(row['id'])
                    if row != before:
                        fields = sorted(k for k in row if before is None or row[k] != before.get(k))
                        print(f'{locale}/{row["id"]}: {", ".join(fields)}')
        if warp:
            with report_failure('resource and dev head verification'):
                heads = warp_heads(warp, base, args.workspace)
            if args.apply:
                with report_failure('archive synchronization, candidate publication and readback'):
                    publish_warp(warp, work, args, manifest, base, pages, heads)
            return
        if not args.apply or pages == base['content']:
            return
        require(args.version and args.receipts and args.workspace and args.folder,
                '--apply requires --version, --receipts, --workspace and --folder')
        args.receipts.mkdir(parents=True, exist_ok=True)
        # A receipt directory belongs to one reviewed deployment. Resume only that exact plan.
        state = args.receipts / 'deployment.json'
        ident = {'commit': args.commit, 'base': base['publicationId'], 'version': args.version}
        if state.exists():
            require(json.loads(state.read_text()) == ident, 'Receipt directory belongs to a different plan')
        else:
            with state.open('x') as out:
                json.dump(ident, out)
        version_id = 'ver_' + uuid.uuid5(uuid.NAMESPACE_URL, json.dumps(ident, sort_keys=True)).hex

        def prism(*argv):
            return cli_json(args.prism, *argv)

        def apply(label, **command):
            receipt = args.receipts / (label + '.json')
            if receipt.exists():
                prior = json.loads(receipt.read_text())
                require(prior.get('state') == 'succeeded',
                        f'Inspect the existing request with prism recover --receipt {receipt} before retrying')
                return prior['result']
            file = work / 'command.json'
            file.write_text(json.dumps(dict(resourceId=RESOURCE, versionId=version_id, **command), ensure_ascii=False))
            return prism('resources', 'apply', '--file', str(file), '--receipt', str(receipt))['result']

        def query(kind, **fields):
            file = work / 'query.json'
            file.write_text(json.dumps(dict(resourceId=RESOURCE, kind=kind, **fields)))
            return prism('resources', 'query', '--file', str(file))

        def check_head():
            heads = query('resource')['heads']
            head = next(h for h in heads if h['environment'] == 'dev' and h.get('channel', 'default') == 'default')
            require(head['current_publication_id'] == base['publicationId'], 'Dev changed; generate a new plan')
            return heads

        heads = check_head()
        for game in bundles_to_mirror(manifest, base):
            mirror(prism, work, args, game['id'], game['bundle'])
        prod = next((h['current_publication_id'] for h in heads if h['environment'] == 'prod'
                     and h.get('channel', 'default') == 'default'), None)
        created = apply('create', operation='create-version', semanticVersion=args.version, sourcePublicationId=prod,
                        note=f'OpenGame templates from {args.commit}')
        def revision():
            return next(v['edit_revision'] for v in prism('resources', 'versions', 'list', RESOURCE)['items']
                        if v['id'] == version_id)
        apply('save', operation='replace-contents', type='version',
                      expectedRevision=created['edit_revision'],
                      schemaId=base['schemaId'], contents={k: json.dumps(v, ensure_ascii=False) for k, v in pages.items()})
        rev = revision()
        for locale, page in pages.items():
            stored = query('content', type='version', id=version_id, locale=locale)
            require(json.loads(stored['content']['content']) == page, 'Draft differs from reviewed content: ' + locale)
        check_head()
        apply('publish', operation='publish-dev', channel='default', expectedRevision=rev,
              requestId=str(uuid.uuid5(uuid.NAMESPACE_URL, version_id + '/dev/default')))
        live = published()
        require(live['versionId'] == version_id and live['content'] == pages, 'Dev read-back differs from the submitted version')
        print(f'Published and verified dev/default {live["version"]} ({live["publicationId"]})')


def warp_heads(warp, live, workspace):
    resource = warp.query('resource')
    require(resource['resource']['id'] == RESOURCE and resource['resource']['workspace_id'] == workspace,
            'Unexpected Prism resource or workspace')
    heads = {h['environment']: h for h in resource['heads'] if h.get('channel', 'default') == 'default'}
    require('dev' in heads, 'Missing dev/default head for the game resource')
    dev = heads['dev']
    require(dev['current_publication_id'] == live['publicationId'] and dev['version_id'] == live['versionId']
            and dev['schema_id'] == live['schemaId'] and dev['delivery_status'] == 'succeeded',
            'Prism dev head differs from the delivered channel')
    return heads


def publish_warp(warp, work, args, manifest, base, pages, heads):
    require(re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', args.version or '') and args.workspace and args.folder,
            '--apply requires a semantic version, workspace and folder')
    # The version ID survives loss of the runner. Its note binds it to the original dev head and plan.
    identity = '/'.join((RESOURCE, 'dev/default', args.commit, args.version))
    version_id = 'ver_' + uuid.uuid5(uuid.NAMESPACE_URL, identity).hex
    contents = json.dumps([base['schemaId'], pages], sort_keys=True, separators=(',', ':')).encode()
    digest = hashlib.sha256(contents).hexdigest()
    already_live = base['versionId'] == version_id

    def candidate():
        rows = warp.query('version', id=version_id)['items']
        if not rows:
            return None
        row, = rows
        note = json.loads(row['note'])
        require(row['id'] == version_id and row['semantic_version'] == args.version
                and note['commit'] == args.commit and note['sha256'] == digest
                and (already_live or note['base'] == base['publicationId']),
                'Existing Prism candidate belongs to a different plan')
        return row

    row = candidate()
    if not row and pages == base['content'] and not already_live:
        return
    if not already_live:
        for game in bundles_to_mirror(manifest, base):
            mirror(None, work, args, game['id'], game['bundle'], warp)
        warp_heads(warp, base, args.workspace)
        if not row:
            note = json.dumps(dict(commit=args.commit, base=base['publicationId'], sha256=digest))
            created = warp.command('create-version', version_id, semanticVersion=args.version, note=note,
                                   sourcePublicationId=heads.get('prod', {}).get('current_publication_id'))
            require(created['id'] == version_id and created['edit_revision'] == 1, 'Unexpected create result')
            row = candidate()
        if row and row['edit_revision'] == 1:
            saved = warp.command('replace-contents', version_id, type='version', expectedRevision=1,
                                 schemaId=base['schemaId'], contents={k: json.dumps(v, ensure_ascii=False)
                                                                    for k, v in pages.items()})
            require(saved['id'] == version_id and saved['edit_revision'] == 2, 'Unexpected save result')
            row = candidate()
    require(row and row['edit_revision'] == 2 and row['schema_id'] == base['schemaId']
            and {c['locale'] for c in row['contents']} == set(pages), 'Unexpected candidate revision, schema or locales')
    for locale, page in pages.items():
        stored = warp.query('content', type='version', id=version_id, locale=locale)['content']
        require(stored and json.loads(stored['content']) == page, 'Candidate differs from reviewed content: ' + locale)

    publication_id = base['publicationId']
    if not already_live:
        # Prism keys publish receipts by actor. A rotated token must not duplicate an in-flight delivery.
        prior = warp.query('publications', versionId=version_id, environment='dev', channel='default')['items']
        if prior:
            publication, = prior
            require(publication['created_by'] == warp.actor and publication['version_revision'] == 2
                    and publication['delivery_status'] in ('preparing', 'pending', 'delivering', 'failed'),
                    'Inspect the existing candidate publication before retrying')
        warp_heads(warp, base, args.workspace)
        result = warp.command('publish-dev', version_id, channel='default', expectedRevision=2,
                              requestId=str(uuid.uuid5(uuid.NAMESPACE_URL, version_id + '/dev/default')))
        publication_id = result['id']
    live = published(warp)
    dev = warp_heads(warp, live, args.workspace)['dev']
    require(live['publicationId'] == publication_id and live['versionId'] == version_id and live['version'] == args.version
            and live['content'] == pages and live['schemaId'] == base['schemaId'] and dev['version_revision'] == 2,
            'Dev read-back differs from the submitted version')
    print(f'Published and verified dev/default {args.version} ({publication_id})')


def bundles_to_mirror(manifest, base):
    games = {g['id']: g for g in manifest['games']}
    source_ids = {g['id'] for page in base['content'].values() for g in page['games']
                  if g['id'] in games and g.get('source') == FILES + games[g['id']]['bundle']['sha256']}
    return [games[slug] for slug in sorted(games.keys() - source_ids)]


def mirror(prism, work, args, slug, lock, warp=None):
    digest = lock['sha256']
    archive = work / 'bundle.zip'
    def verify(file):
        with file.open('rb') as f:
            require(file.stat().st_size == lock['bytes'] and hashlib.file_digest(f, 'sha256').hexdigest() == digest,
                    'Invalid bundle bytes: ' + slug)

    def download(url):
        curl = ['curl', '--disable'] if warp else ['curl']
        subprocess.run([*curl, '--fail', '--silent', '--show-error', '--max-time', '180', '--max-filesize',
                        str(lock['bytes']), '--output', archive, url], check=True)
        verify(archive)
    # Only hashes cross the boundary; all HTTP origins and CLI operations are fixed here.
    if warp:
        if warp.file(digest, lock['bytes'], missing_ok=True):
            return
        status = '404'
    else:
        status = subprocess.check_output(['curl', '--head', '--silent', '--show-error', '--max-time', '30',
                                          '--output', os.devnull, '--write-out', '%{http_code}', FILES + digest], text=True)
    if status == '404':
        staged = work / 'objects' / (digest + '.zip')
        if staged.parent.is_dir():
            require(staged.is_file(), 'Staged bundle is missing: ' + slug)
            verify(staged)
        else:
            # Legacy publisher artifacts contain only the catalog.
            download(BUNDLES + digest + '.zip')
            staged = archive
        if warp:
            warp.upload(staged, f'{slug}-{digest}.zip', digest, args.workspace, args.folder, FILES + digest)
            warp.file(digest, lock['bytes'])
            return
        receipt = args.receipts / ('upload-' + digest + '.json')
        require(not receipt.exists(), f'Inspect the previous upload using prism recover --receipt {receipt}')
        prism('resources', 'files', 'upload', '--workspace', args.workspace, '--folder', args.folder,
              '--visibility', 'internal', '--name', f'{slug}-{digest}.zip', '--file', str(staged),
              '--mime', 'application/zip', '--receipt', str(receipt))
    else:
        require(status == '200', f'Internal storage returned {status} for {slug}')
    download(FILES + digest)


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--commit', required=True)
    p.add_argument('--manifest', type=Path, help='Local manifest for read-only planning')
    p.add_argument('--build-run', type=int, help='Read the staged artifact from this main push run')
    p.add_argument('--diff', action='store_true', help='List the fields that will change on each card and locale')
    p.add_argument('--apply', action='store_true', help='Publish to dev/default')
    p.add_argument('--version')
    p.add_argument('--receipts', type=Path)
    p.add_argument('--player', default=os.getenv('OPENGAME_PRISM_PLAYER_URL', ''))
    p.add_argument('--workspace', default=os.getenv('OPENGAME_PRISM_WORKSPACE'))
    p.add_argument('--folder', default=os.getenv('OPENGAME_PRISM_FOLDER'))
    p.add_argument('--prism', default='prism')
    run(p.parse_args())
