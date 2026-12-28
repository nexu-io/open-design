"""HTTPS transport for the three protected OpenGame dev gateway routes."""
import hashlib
from http.client import HTTPSConnection
import json
import os
import re
from urllib.parse import urlencode, urlsplit
import uuid


HOST = 'warp.powerformer.com'
API = '/api/machine/v1/'
MAX_BYTES = 50 * 1024 * 1024


def check(condition, message):
    if not condition:
        raise ValueError(message)


class Warp:
    def __init__(self, resource):
        self.resource = resource
        self.routes = {}
        for name, route in [('MACHINE', 'api'), ('FILES', 'files'), ('CHANNEL', 'channel')]:
            key = f'OPENGAME_PRISM_{name}_WARP_'
            prefix = '/w/opengame-prism-dev-' + route
            url = os.getenv(key + 'URL', '')
            check(url == 'https://' + HOST + prefix, 'Invalid ' + key + 'URL')
            token = os.getenv(key + 'TOKEN', '')
            check(re.fullmatch(r'[!-~]+', token), 'Invalid ' + key + 'TOKEN')
            self.routes[name] = (prefix, token)
        self.bearer = os.getenv('PRISM_TOKEN', '')
        check(re.fullmatch(r'prm_[A-Za-z0-9_-]{43}', self.bearer), 'Invalid PRISM_TOKEN')

    def request(self, route, path, *, body=None, content_type=None, limit=MAX_BYTES, missing_ok=False):
        prefix, token = self.routes[route]
        headers = {'X-Warp-Token': token, 'Cache-Control': 'no-cache'}
        if route == 'MACHINE':
            headers['Authorization'] = 'Bearer ' + self.bearer
        if content_type:
            headers['Content-Type'] = content_type
        # A direct TLS connection has neither a cookie jar nor a redirect handler.
        conn = HTTPSConnection(HOST, timeout=180)
        try:
            conn.request('GET' if body is None else 'POST', prefix + path, body=body, headers=headers)
            response = conn.getresponse()
            if missing_ok and response.status == 404:
                return None
            check(response.status in (200, 201), f'{route} request returned HTTP {response.status}')
            data = response.read(limit + 1)
            check(len(data) <= limit, f'{route} response exceeds size limit')
            return data
        finally:
            conn.close()

    def preflight(self, workspace, files, player, apply):
        check(urlsplit(files).hostname != HOST and re.fullmatch(re.escape(files) + '[0-9a-f]{64}', player),
              'Configure the canonical internal Prism player URL')
        identity = json.loads(self.request('MACHINE', API + 'whoami'))
        required = {'content:read'}
        if apply:
            required.update(['content:write', 'files:write', 'dev:publish'])
        resources = identity['resourceIds']
        check(identity['collection'] == 'api_tokens' and identity['tokenId'] and identity['id'] == 'tok:' + identity['tokenId']
              and workspace and identity['workspaceId'] in (None, workspace)
              and (resources is None or isinstance(resources, list) and self.resource in resources)
              and required.issubset(identity['scopes']) and 'prod:submit' not in identity['scopes'],
              'Prism token workspace, resource or scopes do not match the dev deployment')
        self.actor = identity['id']
        digest = player.rsplit('/', 1)[1]
        self.file(digest)

    def channel(self):
        path = f'/resources/{self.resource}/channels/default/main.json'
        return json.loads(self.request('CHANNEL', path))

    def query(self, kind, **fields):
        query = urlencode(dict(kind=kind, resourceId=self.resource, **fields))
        return json.loads(self.request('MACHINE', API + 'editorial?' + query))

    def command(self, operation, version_id, **fields):
        check(operation in ('create-version', 'replace-contents', 'publish-dev'), 'Invalid dev operation')
        body = json.dumps(dict(operation=operation, resourceId=self.resource, versionId=version_id, **fields)).encode()
        return json.loads(self.request('MACHINE', API + 'editorial', body=body, content_type='application/json'))

    def file(self, digest, size=None, missing_ok=False):
        check(re.fullmatch('[0-9a-f]{64}', digest), 'Invalid file digest')
        data = self.request('FILES', '/files/' + digest, limit=size or MAX_BYTES, missing_ok=missing_ok)
        if data is None:
            return False
        check((size is None or len(data) == size) and hashlib.sha256(data).hexdigest() == digest,
              'Invalid internal file bytes')
        return True

    def upload(self, archive, name, digest, workspace, folder, canonical_url):
        boundary = uuid.uuid4().hex
        fields = dict(workspaceId=workspace, folderId=folder, filename=name, visibility='internal',
                      contentType='application/zip', requestId=str(uuid.uuid5(uuid.NAMESPACE_URL,
                          '/'.join((self.resource, workspace, folder, name, digest)))))
        parts = []
        for key, value in fields.items():
            parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'.encode())
        parts.extend([f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\n'
                      'Content-Type: application/zip\r\n\r\n'.encode(), archive.read_bytes(),
                      f'\r\n--{boundary}--\r\n'.encode()])
        result = json.loads(self.request('MACHINE', API + 'files', body=b''.join(parts),
                                         content_type='multipart/form-data; boundary=' + boundary))
        check(result['sha256'] == digest and result['visibility'] == 'internal' and result['url'] == canonical_url,
              'Unexpected internal file upload result')
