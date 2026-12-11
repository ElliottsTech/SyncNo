import { existsSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const backendRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const SECRET_KEYS = new Set(['client_id', 'client_secret', 'token', 'tenant']);
const MANAGED_KEYS = new Set([...SECRET_KEYS, 'type', 'drive_type', 'client_credentials', 'drive_id']);

export function parseDotEnv(text) {
  const out = {};
  for (const raw of String(text).split('\n')) {
    let line = raw.replace(/\r$/, '').trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();
    const i = line.indexOf('=');
    if (i === -1) continue;
    const key = line.slice(0, i).trim();
    let val = line.slice(i + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function pick(app, parsed, field, envKey) {
  if (!app[field] && parsed[envKey]) app[field] = String(parsed[envKey]).trim();
}

// SSO stores the Entra app as AZURE_CLIENT_ID / AZURE_CLIENT_SECRET / AZURE_TENANT_ID.
// Process env wins (docker-compose injects the same variables the frontend uses).
// Empty process env falls back to the env files NextAuth and the backend already read.
export function entraAppFromSources(env, fileTexts) {
  const app = {
    clientId: (env.AZURE_CLIENT_ID || '').trim(),
    clientSecret: (env.AZURE_CLIENT_SECRET || '').trim(),
    tenantId: (env.AZURE_TENANT_ID || '').trim(),
  };
  for (const text of fileTexts) {
    if (!text) continue;
    const parsed = parseDotEnv(text);
    pick(app, parsed, 'clientId', 'AZURE_CLIENT_ID');
    pick(app, parsed, 'clientSecret', 'AZURE_CLIENT_SECRET');
    pick(app, parsed, 'tenantId', 'AZURE_TENANT_ID');
  }
  return app;
}

export function entraEnvFiles(env = process.env) {
  const syncRoot = env.SYNCNO_ROOT || '/root/SyncNo';
  return [
    join(backendRoot, '.env'),
    join(syncRoot, '.env'),
    join(syncRoot, 'backend', '.env'),
    join(syncRoot, 'frontend', '.env.local'),
    join(syncRoot, 'frontend', '.env'),
  ];
}

export function loadEntraApp(env = process.env) {
  const texts = [];
  for (const file of entraEnvFiles(env)) {
    if (!existsSync(file)) continue;
    try {
      texts.push(readFileSync(file, 'utf8'));
    } catch {
      // Unreadable file: skip. Another path may hold the same SSO app.
    }
  }
  return entraAppFromSources(env, texts);
}

export function missingEntraFields(app) {
  const missing = [];
  if (!app.clientId) missing.push('AZURE_CLIENT_ID');
  if (!app.clientSecret) missing.push('AZURE_CLIENT_SECRET');
  if (!app.tenantId) missing.push('AZURE_TENANT_ID');
  return missing;
}

export function entraConfigError(missing) {
  return `SharePoint backup uses the SSO Entra app. Missing ${missing.join(', ')}. Set them under Settings → Config.`;
}

export function sharePointRcloneEnv(app, options = {}) {
  const missing = missingEntraFields(app);
  if (missing.length) {
    const err = new Error(entraConfigError(missing));
    err.missing = missing;
    throw err;
  }
  const env = {
    RCLONE_CONFIG_SHAREPOINT_TYPE: 'onedrive',
    RCLONE_CONFIG_SHAREPOINT_CLIENT_ID: app.clientId,
    RCLONE_CONFIG_SHAREPOINT_CLIENT_SECRET: app.clientSecret,
    RCLONE_CONFIG_SHAREPOINT_TENANT: app.tenantId,
    RCLONE_CONFIG_SHAREPOINT_DRIVE_TYPE: 'documentLibrary',
    RCLONE_CONFIG_SHAREPOINT_CLIENT_CREDENTIALS: 'true',
  };
  if (options.driveId) env.RCLONE_CONFIG_SHAREPOINT_DRIVE_ID = options.driveId;
  return env;
}

// Client-credentials remotes cannot discover a library interactively.
// rclone ignores a drive_id that lives only in rclone.conf once these env vars override the remote.
export function sharePointDriveId(confText) {
  let inShare = false;
  let driveId = '';
  for (const line of String(confText || '').split('\n')) {
    const sec = line.match(/^\[(.+)\]$/);
    if (sec) {
      if (inShare && driveId) return driveId;
      inShare = sec[1] === 'sharepoint';
      continue;
    }
    if (!inShare) continue;
    const m = line.match(/^drive_id\s*=\s*(.*)$/);
    if (m) driveId = m[1].trim();
  }
  return driveId;
}

export async function rootDocumentLibraryDriveId(app) {
  const missing = missingEntraFields(app);
  if (missing.length) {
    throw new Error(entraConfigError(missing));
  }
  const tokenRes = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(app.tenantId)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      scope: 'https://graph.microsoft.com/.default',
      grant_type: 'client_credentials',
    }),
  });
  if (!tokenRes.ok) {
    throw new Error(`Could not sign in to Microsoft Graph with the SSO app (${tokenRes.status}).`);
  }
  const tokenJson = await tokenRes.json();
  if (!tokenJson.access_token) {
    throw new Error('Microsoft Graph did not return an access token for the SSO app.');
  }
  const driveRes = await fetch('https://graph.microsoft.com/v1.0/sites/root/drive', {
    headers: { authorization: `Bearer ${tokenJson.access_token}` },
  });
  if (!driveRes.ok) {
    throw new Error(`Could not open the root SharePoint document library (${driveRes.status}). The SSO app needs Graph application permission Sites.ReadWrite.All.`);
  }
  const drive = await driveRes.json();
  if (!drive.id) throw new Error('The root SharePoint site has no default document library.');
  return drive.id;
}

// rclone.conf keeps non-secret remote shape (drive type, optional drive_id).
// Client id and secret are not written here — they come from the SSO app at runtime.
export function renderSharePointConf(existingText, options = {}) {
  const fallbackDriveId = options.driveId || '';
  const lines = String(existingText || '').split('\n');
  const out = [];
  let inShare = false;
  let seenShare = false;
  let driveId = '';
  const extras = [];

  const flushShare = () => {
    out.push('[sharepoint]');
    out.push('type = onedrive');
    out.push('drive_type = documentLibrary');
    out.push('client_credentials = true');
    const id = driveId || fallbackDriveId;
    if (id) out.push(`drive_id = ${id}`);
    for (const line of extras) out.push(line);
    extras.length = 0;
    driveId = '';
  };

  for (const line of lines) {
    const sec = line.match(/^\[(.+)\]$/);
    if (sec) {
      if (inShare) flushShare();
      inShare = sec[1] === 'sharepoint';
      if (inShare) {
        seenShare = true;
        continue;
      }
      out.push(line);
      continue;
    }
    if (!inShare) {
      out.push(line);
      continue;
    }
    const m = line.match(/^([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!m) {
      if (line.trim()) extras.push(line);
      continue;
    }
    const key = m[1];
    if (MANAGED_KEYS.has(key)) {
      if (key === 'drive_id') driveId = m[2].trim();
      continue;
    }
    extras.push(line);
  }
  if (inShare) flushShare();
  if (!seenShare) {
    if (out.length && out[out.length - 1] !== '') out.push('');
    out.push('[sharepoint]');
    out.push('type = onedrive');
    out.push('drive_type = documentLibrary');
    out.push('client_credentials = true');
    if (fallbackDriveId) out.push(`drive_id = ${fallbackDriveId}`);
  }
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s*$/, '')}\n`;
}
