import test from 'node:test';
import assert from 'node:assert/strict';
import {
  entraAppFromSources,
  entraConfigError,
  missingEntraFields,
  parseDotEnv,
  renderSharePointConf,
  sharePointDriveId,
  sharePointRcloneEnv,
} from './sharepointAuth.js';

test('parseDotEnv reads the SSO app keys and ignores comments', () => {
  const parsed = parseDotEnv(`
# comment
export AZURE_CLIENT_ID="app-id"
AZURE_CLIENT_SECRET='app-secret'
AZURE_TENANT_ID=tenant-id
`);
  assert.equal(parsed.AZURE_CLIENT_ID, 'app-id');
  assert.equal(parsed.AZURE_CLIENT_SECRET, 'app-secret');
  assert.equal(parsed.AZURE_TENANT_ID, 'tenant-id');
});

test('entra app comes from process env and does not take a second app from a file', () => {
  const app = entraAppFromSources(
    { AZURE_CLIENT_ID: 'sso-id', AZURE_CLIENT_SECRET: 'sso-secret', AZURE_TENANT_ID: 'sso-tenant' },
    ['AZURE_CLIENT_ID=other-id\nAZURE_CLIENT_SECRET=other-secret\nAZURE_TENANT_ID=other-tenant\n'],
  );
  assert.equal(app.clientId, 'sso-id');
  assert.equal(app.clientSecret, 'sso-secret');
  assert.equal(app.tenantId, 'sso-tenant');
});

test('empty process env falls back to the SSO env file', () => {
  const app = entraAppFromSources(
    {},
    ['AZURE_CLIENT_ID=file-id\nAZURE_CLIENT_SECRET=file-secret\nAZURE_TENANT_ID=file-tenant\n'],
  );
  assert.deepEqual(missingEntraFields(app), []);
  const rclone = sharePointRcloneEnv(app);
  assert.equal(rclone.RCLONE_CONFIG_SHAREPOINT_CLIENT_ID, 'file-id');
  assert.equal(rclone.RCLONE_CONFIG_SHAREPOINT_CLIENT_SECRET, 'file-secret');
  assert.equal(rclone.RCLONE_CONFIG_SHAREPOINT_TENANT, 'file-tenant');
  assert.equal(rclone.RCLONE_CONFIG_SHAREPOINT_CLIENT_CREDENTIALS, 'true');
  assert.equal(rclone.RCLONE_CONFIG_SHAREPOINT_DRIVE_TYPE, 'documentLibrary');
  assert.equal(rclone.RCLONE_CONFIG_SHAREPOINT_TYPE, 'onedrive');
});

test('missing SSO fields name the env vars and do not invent a client secret', () => {
  const missing = missingEntraFields({ clientId: 'only-id', clientSecret: '', tenantId: '' });
  assert.deepEqual(missing, ['AZURE_CLIENT_SECRET', 'AZURE_TENANT_ID']);
  assert.match(entraConfigError(missing), /AZURE_CLIENT_SECRET/);
  assert.throws(() => sharePointRcloneEnv({ clientId: '', clientSecret: '', tenantId: '' }), /AZURE_CLIENT_ID/);
});

test('rclone.conf drops a separate app secret and keeps drive_id', () => {
  const rendered = renderSharePointConf(`[other]
type = s3
secret = keep-me

[sharepoint]
type = onedrive
client_id = second-app
client_secret = second-secret-value
tenant = second-tenant
token = {"access_token":"nope"}
drive_id = library-1
drive_type = documentLibrary
`);
  assert.equal(rendered.includes('second-secret-value'), false);
  assert.equal(rendered.includes('second-app'), false);
  assert.equal(rendered.includes('second-tenant'), false);
  assert.equal(rendered.includes('access_token'), false);
  assert.match(rendered, /\[other\][\s\S]*secret = keep-me/);
  assert.match(rendered, /\[sharepoint\]\ntype = onedrive\ndrive_type = documentLibrary\nclient_credentials = true\ndrive_id = library-1\n/);
  assert.equal(sharePointDriveId(rendered), 'library-1');
});

test('a saved drive id is passed to rclone and fills an empty remote', () => {
  const app = { clientId: 'file-id', clientSecret: 'file-secret', tenantId: 'file-tenant' };
  const rclone = sharePointRcloneEnv(app, { driveId: 'library-9' });
  assert.equal(rclone.RCLONE_CONFIG_SHAREPOINT_DRIVE_ID, 'library-9');
  const rendered = renderSharePointConf('', { driveId: 'library-9' });
  assert.equal(sharePointDriveId(rendered), 'library-9');
  assert.equal(rendered.includes('file-secret'), false);
});
