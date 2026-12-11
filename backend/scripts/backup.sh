#!/usr/bin/env bash
# SyncNo daily DR backup.
# Snapshots live SQLite via online backup API, uploads to restic repo
# (SharePoint via rclone), applies 14-day retention, verifies repo.
#
# Safe to run while backend is online. Stages DB snapshot in tmpfs to
# avoid filling the host disk (root partition is near-full).
#
# Requires /root/SyncNo/.backup.env (see .backup.env.example).
# SharePoint auth is the SSO Entra app (AZURE_CLIENT_ID / AZURE_CLIENT_SECRET /
# AZURE_TENANT_ID). This script does not read a separate rclone client secret.

set -euo pipefail

read_env_key() {
  local file="$1" key="$2" line val
  if [[ ! -f "$file" ]]; then
    return 0
  fi
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    line="${line#"${line%%[![:space:]]*}"}"
    line="${line%"${line##*[![:space:]]}"}"
    if [[ -z "$line" || "$line" == \#* ]]; then
      continue
    fi
    line="${line#export }"
    case "$line" in
      "$key"=*) val="${line#"$key"=}" ;;
      *) continue ;;
    esac
    val="${val#"${val%%[![:space:]]*}"}"
    val="${val%"${val##*[![:space:]]}"}"
    if [[ "$val" == \"*\" ]]; then
      val="${val#\"}"
      val="${val%\"}"
    elif [[ "$val" == \'*\' ]]; then
      val="${val#\'}"
      val="${val%\'}"
    fi
    printf '%s' "$val"
    return 0
  done < "$file"
}

load_sso_app() {
  local f
  for f in "$ENV_ROOT/.env" "$ENV_ROOT/backend/.env" "$ENV_ROOT/frontend/.env.local" "$ENV_ROOT/frontend/.env"; do
    if [[ -z "${AZURE_CLIENT_ID:-}" ]]; then
      AZURE_CLIENT_ID="$(read_env_key "$f" AZURE_CLIENT_ID)"
    fi
    if [[ -z "${AZURE_CLIENT_SECRET:-}" ]]; then
      AZURE_CLIENT_SECRET="$(read_env_key "$f" AZURE_CLIENT_SECRET)"
    fi
    if [[ -z "${AZURE_TENANT_ID:-}" ]]; then
      AZURE_TENANT_ID="$(read_env_key "$f" AZURE_TENANT_ID)"
    fi
  done
}

# Drop any client id/secret stored on the sharepoint remote. Auth comes from the SSO app.
strip_sharepoint_secret() {
  local conf="$1" tmp in_share seen
  mkdir -p "$(dirname "$conf")"
  tmp="$(mktemp)"
  in_share=0
  seen=0
  if [[ -f "$conf" ]]; then
    while IFS= read -r line || [[ -n "$line" ]]; do
      if [[ "$line" =~ ^\[(.+)\]$ ]]; then
        if [[ "${BASH_REMATCH[1]}" == "sharepoint" ]]; then
          in_share=1
          seen=1
          printf '%s\n' '[sharepoint]' 'type = onedrive' 'drive_type = documentLibrary' 'client_credentials = true' >> "$tmp"
        else
          in_share=0
          printf '%s\n' "$line" >> "$tmp"
        fi
        continue
      fi
      if [[ "$in_share" -eq 1 ]]; then
        if [[ "$line" =~ ^(client_id|client_secret|token|tenant|type|drive_type|client_credentials)[[:space:]]*= ]]; then
          continue
        fi
      fi
      printf '%s\n' "$line" >> "$tmp"
    done < "$conf"
  fi
  if [[ "$seen" -eq 0 ]]; then
    printf '%s\n' '[sharepoint]' 'type = onedrive' 'drive_type = documentLibrary' 'client_credentials = true' '' >> "$tmp"
  fi
  chmod 600 "$tmp"
  mv "$tmp" "$conf"
}

ENV_FILE="${BACKUP_ENV_FILE:-/root/SyncNo/.backup.env}"
if [[ ! -f "$ENV_FILE" ]]; then
  echo "ERROR: $ENV_FILE missing. See .backup.env.example." >&2
  exit 2
fi
# shellcheck disable=SC1090
source "$ENV_FILE"

if [[ -z "${RESTIC_REPOSITORY:-}" ]]; then
  echo "ERROR: RESTIC_REPOSITORY not set in $ENV_FILE" >&2
  exit 2
fi
if [[ -z "${RESTIC_PASSWORD_FILE:-}" && -z "${RESTIC_PASSWORD:-}" ]]; then
  echo "ERROR: set RESTIC_PASSWORD or RESTIC_PASSWORD_FILE in $ENV_FILE" >&2
  exit 2
fi
if [[ -n "${RESTIC_PASSWORD_FILE:-}" && ! -f "$RESTIC_PASSWORD_FILE" && -z "${RESTIC_PASSWORD:-}" ]]; then
  echo "ERROR: password file $RESTIC_PASSWORD_FILE is missing. Save a restic password under Settings → Backup." >&2
  exit 2
fi

STAGE_DIR="${BACKUP_STAGE_DIR:-/mnt/backup-stage}"
DB_SRC="${SYNCNO_DB:-/root/SyncNo/backend/data/syncro.db}"
ATTACH_DIR="${SYNCNO_ATTACHMENTS:-/root/SyncNo/backend/data/attachments}"
ENV_ROOT="${SYNCNO_ROOT:-/root/SyncNo}"
KEEP_DAILY="${BACKUP_KEEP_DAILY:-14}"
RCLONE_CONFIG="${RCLONE_CONFIG:-/root/.config/rclone/rclone.conf}"

log() { printf '[%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

load_sso_app
missing=()
if [[ -z "${AZURE_CLIENT_ID:-}" ]]; then missing+=("AZURE_CLIENT_ID"); fi
if [[ -z "${AZURE_CLIENT_SECRET:-}" ]]; then missing+=("AZURE_CLIENT_SECRET"); fi
if [[ -z "${AZURE_TENANT_ID:-}" ]]; then missing+=("AZURE_TENANT_ID"); fi
if ((${#missing[@]})); then
  log "ERROR: SharePoint backup uses the SSO Entra app. Missing ${missing[*]}. Set them in $ENV_ROOT/.env (Settings → Config)."
  exit 2
fi
export AZURE_CLIENT_ID AZURE_CLIENT_SECRET AZURE_TENANT_ID
export RCLONE_CONFIG
export RCLONE_CONFIG_SHAREPOINT_TYPE=onedrive
export RCLONE_CONFIG_SHAREPOINT_CLIENT_ID="$AZURE_CLIENT_ID"
export RCLONE_CONFIG_SHAREPOINT_CLIENT_SECRET="$AZURE_CLIENT_SECRET"
export RCLONE_CONFIG_SHAREPOINT_TENANT="$AZURE_TENANT_ID"
export RCLONE_CONFIG_SHAREPOINT_DRIVE_TYPE=documentLibrary
export RCLONE_CONFIG_SHAREPOINT_CLIENT_CREDENTIALS=true
strip_sharepoint_secret "$RCLONE_CONFIG" || log "WARN: could not update $RCLONE_CONFIG; SSO env still supplies SharePoint auth"
# Env overrides replace the remote, so a drive_id that exists only in the file is ignored.
if [[ -f "$RCLONE_CONFIG" ]]; then
  sharepoint_drive_id="$(awk '
    /^\[/ { inshare = ($0 == "[sharepoint]"); next }
    inshare && $0 ~ /^drive_id[[:space:]]*=/ {
      sub(/^drive_id[[:space:]]*=[[:space:]]*/, "")
      print
      exit
    }
  ' "$RCLONE_CONFIG")"
  if [[ -n "$sharepoint_drive_id" ]]; then
    export RCLONE_CONFIG_SHAREPOINT_DRIVE_ID="$sharepoint_drive_id"
  fi
fi

if [[ ! -f "$DB_SRC" ]]; then
  log "ERROR: DB not found at $DB_SRC"
  exit 2
fi

mkdir -p "$STAGE_DIR"
if ! mountpoint -q "$STAGE_DIR"; then
  log "WARN: $STAGE_DIR not a mountpoint (expected tmpfs) — proceeding anyway"
fi

TS="$(date -u +%Y%m%dT%H%M%SZ)"
SNAP="$STAGE_DIR/syncro-${TS}.db"

log "snapshotting $DB_SRC -> $SNAP"
sqlite3 "$DB_SRC" ".backup '${SNAP}'"

log "verifying snapshot integrity"
INTEGRITY="$(sqlite3 "$SNAP" "PRAGMA integrity_check;" 2>&1)"
if [[ "$INTEGRITY" != "ok" ]]; then
  log "ERROR: snapshot integrity check failed: $INTEGRITY"
  rm -f "$SNAP"
  exit 3
fi
SNAP_SIZE="$(du -h "$SNAP" | cut -f1)"
log "snapshot ok ($SNAP_SIZE)"

ENV_FILES=()
for f in "$ENV_ROOT/.env" \
         "$ENV_ROOT/backend/.env" \
         "$ENV_ROOT/frontend/.env" \
         "$ENV_ROOT/frontend/.env.local"; do
  [[ -f "$f" ]] && ENV_FILES+=("$f")
done

BACKUP_TARGETS=("$SNAP")
if [[ -d "$ATTACH_DIR" ]]; then
  BACKUP_TARGETS+=("$ATTACH_DIR")
else
  log "WARN: attachments dir $ATTACH_DIR missing — snapshotting the database only"
fi
BACKUP_TARGETS+=("${ENV_FILES[@]}")

log "restic backup -> $RESTIC_REPOSITORY"
restic backup \
  --tag syncno \
  --tag "host=$(hostname -s)" \
  --tag "ts=$TS" \
  "${BACKUP_TARGETS[@]}"

log "forget: keep-daily=$KEEP_DAILY, prune"
restic forget --keep-daily "$KEEP_DAILY" --prune

log "check"
restic check

rm -f "$SNAP"
log "done"
