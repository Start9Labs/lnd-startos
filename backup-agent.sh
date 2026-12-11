#!/bin/sh
# Continuously copies LND's current static channel backup off-box, and on a
# restore retrieves the copy every configured target holds.
#
#   (default)  watcher daemon
#   --once     copy now, within $ONCE_SECS (Back Up Channels Now)
#   --pull     download each target's channel.backup into $RESTORE_DIR and
#              print {"retrieved":[...],"unreachable":[...]}; exit 6 when a
#              target could not be consulted
#
# Every mode exits 7 until LND reports the node's identity, which names the
# node's folder on each target.
#
# VOLUME_DIR and VOLUME_PROBLEM apply only to the saved VOLUME_ID.
# shellcheck disable=SC2016
set -u
umask 077

LND_DIR=/root/.lnd
BACKUP="$LND_DIR/data/chain/bitcoin/mainnet/channel.backup"
CONFIG="$LND_DIR/channel-backup.json"
STATE="$LND_DIR/.channel-backup-state.json"
EMAIL_STATE="$LND_DIR/.channel-backup-email.json"
LOCK="$LND_DIR/.channel-backup.lock"
RESTORE_DIR="$LND_DIR/.channel-backup-restore"

WORK=/tmp/lnd-channel-backup
RCONF="$WORK/rclone.conf"
KNOWN_HOSTS="$WORK/known_hosts"
CONFIG_SNAP="$WORK/config.json"
REMOTES="$WORK/remotes"
FAILURES="$WORK/failures"
OBJECT=channel.backup
RCLONE_TARGETS='gdrive dropbox nextcloud sftp'
MAX_SCB_BYTES=$((16 * 1024 * 1024))
MAX_CONFIG_BYTES=$((256 * 1024))
POLL=10
RETRY_SECS=300
BACKSTOP_SECS=86400
WATCH_RUN_SECS=600
SCB_READ_SECS=30
ONCE_SECS=95
CLEANUP_SECS=5
KILL_GRACE_SECS=1
RCLONE_FLAGS="--contimeout=15s --timeout=120s --retries=2 --low-level-retries=2"
MANUAL=0
DEADLINE=0
OP_DEADLINE=0
SNAPSHOT=''
CONFIG_DIGEST=''
NODE_ID=''
REMOTE_TMP=''
REMOTE_NAME=''
REMOTE_PATH=''
REMOTE_EXTRA=''

log() { echo "[channel-backup] $*" >&2; }

reason() {
  tr -d '\000-\010\013\014\016-\037\177' \
    | grep -v '^[[:space:]]*$' | tail -n 1 \
    | sed -E 's|^[0-9/]* [0-9:]* [A-Z]*: ||; s|^Failed to create file system for destination "[^"]*": ||; s@(Get|Post|Put|Patch|Delete|Head|Options|Connect|Trace) "https?://[^"]*": @@g' \
    | cut -c1-160
}
reason_file() { tail -c 8192 "$1" 2>/dev/null | reason; }

publish_file() {
  sync -f "$1" || return 1
  mv -f "$1" "$2" || return 1
  sync -f "$(dirname "$2")"
}

write_atomic() {
  _write_tmp="$1.tmp.$$"
  printf '%s\n' "$2" > "$_write_tmp" || return 1
  publish_file "$_write_tmp" "$1" || {
    rm -f "$_write_tmp"
    return 1
  }
}

state_get() { jq -r "$1 // empty" "$STATE" 2>/dev/null || true; }
state_number() {
  _number=$(state_get "$1")
  case "$_number" in
    '' | *[!0-9]*) echo 0 ;;
    *)
      if [ ${#_number} -le 15 ]; then echo "$_number"; else echo 0; fi
      ;;
  esac
}
state_merge() {
  [ -d "$STATE" ] && return 1
  _state='{}'
  if [ -s "$STATE" ]; then
    _state=$(jq -ce 'if type == "object" then . else error("invalid state") end' "$STATE" 2>/dev/null) || _state='{}'
  fi
  _next=$(printf '%s' "$_state" | jq -c "$@" 2>/dev/null) || return 1
  [ -n "$_next" ] || return 1
  write_atomic "$STATE" "$_next"
}
record_outcome() {
  _outcome_attempt=$1
  _outcome_failures=$2
  _outcome_success=$3
  _outcome_no_scb=$4
  if [ "$_outcome_success" = 1 ]; then
    _completed=$(date +%s) || return 1
    state_merge --argjson a "$_outcome_attempt" --argjson f "$_outcome_failures" --argjson t "$_completed" \
      --arg c "$CONFIG_DIGEST" '{attempt: $a, failures: $f, lastSuccess: $t, lastSuccessConfigSha256: $c, lastAttemptConfigSha256: $c}'
  elif [ "$_outcome_no_scb" = 1 ]; then
    state_merge --argjson a "$_outcome_attempt" '{attempt: $a, failures: [], lastSuccess: null}'
  else
    # No digest when the run failed before reading the settings.
    state_merge --argjson a "$_outcome_attempt" --argjson f "$_outcome_failures" --arg c "$CONFIG_DIGEST" \
      '{attempt: $a, failures: $f, lastSuccess: (if (.lastSuccess | type) == "number" then .lastSuccess else null end), lastSuccessConfigSha256, lastAttemptConfigSha256: (if $c == "" then null else $c end)}'
  fi
}

record_preflight_failure() {
  _preflight=$(jq -nc --arg t agent --arg c local --arg d "$1" '[{target:$t,code:$c,detail:$d}]') || return 1
  record_outcome "$_attempt" "$_preflight" 0 0
}

# The caller holds the backup lock while using the snapshot.
snapshot_config() {
  if [ -e "$CONFIG" ]; then
    head -c $((MAX_CONFIG_BYTES + 1)) "$CONFIG" > "$CONFIG_SNAP" || return 1
  else
    printf '{}\n' > "$CONFIG_SNAP" || return 1
  fi
  _config_size=$(wc -c < "$CONFIG_SNAP") || return 1
  [ "$_config_size" -le "$MAX_CONFIG_BYTES" ] || return 1
  validate_config || return 1
  CONFIG_DIGEST=$(sha256sum < "$CONFIG_SNAP") || return 1
  CONFIG_DIGEST=${CONFIG_DIGEST%% *}
}

validate_config() {
  jq -se '
    def line($n):
      type == "string" and length <= $n and
      (test("[\\x00-\\x1f\\x7f]") | not);
    def maybe_line($n): . == null or line($n);
    def path:
      line(2048) and
      ((startswith("/") or startswith("\\")) | not) and
      ((split("/") + split("\\")) | index("..") == null);
    def oauth:
      . == null or (
        type == "object" and (.enabled | type == "boolean") and
        (.clientId | line(2048)) and
        (.clientSecret | line(16384)) and
        (.token | maybe_line(65536)) and
        (.token == null or (.token | try (fromjson | type == "object") catch false)) and
        (.path | path)
      );
    def nextcloud:
      . == null or (
        type == "object" and (.enabled | type == "boolean") and
        (.url | line(2048)) and
        (.url == "" or (.url | test("^https://"; "i"))) and
        (.user | line(2048)) and (.pass | maybe_line(16384)) and
        (.insecureTls | type == "boolean") and (.path | path)
      );
    def key_pem:
      . == null or (
        line(32768) and
        test("^-----BEGIN OPENSSH PRIVATE KEY-----\\\\n([A-Za-z0-9+/=]{1,70}\\\\n)+-----END OPENSSH PRIVATE KEY-----$")
      );
    def known_hosts:
      . == null or (
        type == "string" and length <= 65536 and
        (split("\n") | all(.[];
          test("^\\S+ (ssh-(rsa|ed25519|dss)|ecdsa-sha2-nistp(256|384|521)|sk-\\S+) [A-Za-z0-9+/]+={0,2}$")
        ))
      );
    def sftp:
      . == null or (
        type == "object" and (.enabled | type == "boolean") and
        (.host | line(2048)) and (.host | startswith("-") | not) and
        (.user | line(2048)) and
        (.port | type == "string" and test("^[0-9]{1,5}$") and
          (tonumber >= 1 and tonumber <= 65535)) and
        (.authType == "password" or .authType == "key") and
        (.pass | maybe_line(16384)) and (.keyPem | key_pem) and
        (.knownHosts | known_hosts) and
        (.hostKeyFingerprints | type == "string" and length <= 16384) and
        (.hostKeyVerified | type == "boolean") and (.path | path)
      );
    def email:
      . == null or (
        type == "object" and (.enabled | type == "boolean") and
        (.host | line(2048)) and (.host | startswith("-") | not) and
        (.port | type == "string" and test("^[0-9]{1,5}$") and
          (tonumber >= 1 and tonumber <= 65535)) and
        (.user | line(2048)) and (.pass | maybe_line(16384)) and
        (.from | line(2048)) and (.to | line(2048)) and
        (.subject | line(2048)) and
        (.body | type == "string" and length <= 4096 and
          (test("[\\x00-\\x08\\x0b-\\x1f\\x7f]") | not))
      );
    def volume:
      . == null or (
        type == "object" and (.enabled | type == "boolean") and
        (.volumeId | line(2048)) and (.path | path)
      );
    length == 1 and (.[0] |
      type == "object" and
      (.gdrive | oauth) and (.dropbox | oauth) and
      (.nextcloud | nextcloud) and (.sftp | sftp) and (.email | email) and
      (.volume | volume)
    )
  ' "$CONFIG_SNAP" >/dev/null 2>&1
}

cfg() { jq -r "$1" "$CONFIG_SNAP" 2>/dev/null; }

has_creds() {
  case "$1" in
    gdrive | dropbox)
      [ -n "$(cfg ".$1.clientId // empty")" ] &&
        [ -n "$(cfg ".$1.clientSecret // empty")" ] &&
        [ -n "$(cfg ".$1.token // empty")" ]
      ;;
    nextcloud)
      [ -n "$(cfg '.nextcloud.url // empty')" ] &&
        [ -n "$(cfg '.nextcloud.user // empty')" ] &&
        [ -n "$(cfg '.nextcloud.pass // empty')" ]
      ;;
    sftp)
      [ -n "$(cfg '.sftp.host // empty')" ] &&
        [ -n "$(cfg '.sftp.user // empty')" ] &&
        [ "$(cfg '.sftp.hostKeyVerified // false')" = true ] &&
        {
          if [ "$(cfg '.sftp.authType // "password"')" = key ]; then
            [ -n "$(cfg '.sftp.keyPem // empty')" ]
          else
            [ -n "$(cfg '.sftp.pass // empty')" ]
          fi
        }
      ;;
    email)
      [ -n "$(cfg '.email.host // empty')" ] &&
        [ -n "$(cfg '.email.from // empty')" ] &&
        [ -n "$(cfg '.email.to // empty')" ]
      ;;
    volume)
      [ -n "$(cfg '.volume.volumeId // empty')" ]
      ;;
    *)
      return 1
      ;;
  esac
}

target_folder() {
  _folder=$(cfg ".$1.path // empty")
  printf '%s\n' "${_folder:-lnd-channel-backups}"
}

generate_remotes() {
  : > "$REMOTES" || return 1
  for _provider in $RCLONE_TARGETS; do
    [ "$(cfg ".$_provider.enabled // false")" = true ] || continue
    printf '%s:%s\n' "$_provider" "$(target_folder "$_provider")" >> "$REMOTES" || return 1
  done
}

# A restored seed reproduces the node's identity and therefore its folder.
node_id() {
  [ -n "$NODE_ID" ] && return 0
  _pubkey=$(timeout 30 lncli --rpcserver=127.0.0.1:10009 getinfo 2>/dev/null | jq -r '.identity_pubkey // empty' 2>/dev/null) || return 1
  printf '%s' "$_pubkey" | grep -Eq '^0[23][0-9a-f]{64}$' || return 1
  _id=$(printf '%s' "$_pubkey" | sha256sum | cut -c1-64) || return 1
  printf '%s' "$_id" | grep -Eq '^[0-9a-f]{64}$' || return 1
  NODE_ID=$_id
}

target() {
  REMOTE_NAME=${1%%:*}
  REMOTE_PATH="${1#*:}/$NODE_ID"
  REMOTE_EXTRA=''
  [ "$(cfg ".$REMOTE_NAME.insecureTls // false")" = true ] && REMOTE_EXTRA='--no-check-certificate'
}

rc_with_deadline() {
  _rc_deadline=$1
  shift
  if [ "$_rc_deadline" -gt 0 ]; then
    _left=$((_rc_deadline - $(date +%s)))
    if [ "$_left" -le 0 ]; then
      echo "out of time" >&2
      return 124
    fi
    timeout -k "$KILL_GRACE_SECS" "$_left" rclone "$@"
    _rc=$?
    { [ "$_rc" -eq 124 ] || [ "$_rc" -eq 143 ]; } && echo "timed out" >&2
    return "$_rc"
  fi
  rclone "$@"
}
rc() { rc_with_deadline "$OP_DEADLINE" "$@"; }
rc_cleanup() {
  if [ "$DEADLINE" -gt 0 ]; then
    _cleanup_deadline=$((DEADLINE - KILL_GRACE_SECS))
  else
    _cleanup_deadline=$(($(date +%s) + CLEANUP_SECS))
  fi
  rc_with_deadline "$_cleanup_deadline" "$@"
}

build_conf() {
  : > "$RCONF" || return 1
  if has_creds gdrive; then
    printf '[gdrive]\ntype = drive\nscope = drive.file\nclient_id = %s\nclient_secret = %s\ntoken = %s\n\n' \
      "$(cfg '.gdrive.clientId // empty')" "$(cfg '.gdrive.clientSecret // empty')" "$(cfg '.gdrive.token // empty')" >> "$RCONF" || return 1
  fi
  if has_creds dropbox; then
    printf '[dropbox]\ntype = dropbox\nclient_id = %s\nclient_secret = %s\ntoken = %s\n\n' \
      "$(cfg '.dropbox.clientId // empty')" "$(cfg '.dropbox.clientSecret // empty')" "$(cfg '.dropbox.token // empty')" >> "$RCONF" || return 1
  fi
  if has_creds nextcloud; then
    _obscured=$(rc obscure -- "$(cfg '.nextcloud.pass // empty')") || return 1
    printf '[nextcloud]\ntype = webdav\nurl = %s\nvendor = nextcloud\nuser = %s\npass = %s\n\n' \
      "$(cfg '.nextcloud.url // empty')" "$(cfg '.nextcloud.user // empty')" "$_obscured" >> "$RCONF" || return 1
  fi
  if has_creds sftp; then
    cfg '.sftp.knownHosts // empty' > "$KNOWN_HOSTS" || return 1
    {
      printf '[sftp]\ntype = sftp\nhost = %s\nuser = %s\nkey_use_agent = false\nport = %s\nset_modtime = false\nknown_hosts_file = %s\n' \
        "$(cfg '.sftp.host // empty')" "$(cfg '.sftp.user // empty')" "$(cfg '.sftp.port // "22"')" "$KNOWN_HOSTS"
      if [ "$(cfg '.sftp.authType // "password"')" = key ]; then
        printf 'key_pem = %s\n' "$(cfg '.sftp.keyPem // empty')"
      else
        _password=$(cfg '.sftp.pass // empty')
        if [ -n "$_password" ]; then
          _obscured=$(rc obscure -- "$_password") || return 1
          printf 'pass = %s\n' "$_obscured" || return 1
        fi
      fi
      printf '\n'
    } >> "$RCONF" || return 1
  fi
}

random_suffix() {
  _suffix=$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n') || return 1
  case "$_suffix" in
    [0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]) printf '%s\n' "$_suffix" ;;
    *) return 1 ;;
  esac
}

cleanup_remote_tmp() {
  [ -n "$REMOTE_TMP" ] || return 0
  # shellcheck disable=SC2086
  rc_cleanup --config "$RCONF" deletefile "$REMOTE_NAME:$REMOTE_PATH/$REMOTE_TMP" $RCLONE_FLAGS $REMOTE_EXTRA >/dev/null 2>&1 || :
  REMOTE_TMP=''
}

# The SMTP password sits in one of these only while a send is running.
cleanup_scratch() {
  rm -f "$WORK"/email.curl.* "$WORK"/email.message.* 2>/dev/null || :
}

fail_target() {
  jq -nc --arg t "$1" --arg c "$2" --arg d "$3" '{target:$t,code:$c,detail:$d}' >> "$FAILURES" || return 1
}

# A refused sign-in: invalid_grant on a token refresh (past where reason() cuts), authError from Drive.
fail_remote() {
  if grep -Eq 'invalid_grant|Reason: authError' "$WORK/remote.out" 2>/dev/null; then
    fail_target "$1" signin ''
  else
    fail_target "$1" "$2" "$(reason_file "$WORK/remote.out")"
  fi
}

ship_target() {
  _remote=$1
  target "$_remote"
  if [ "$REMOTE_NAME" = sftp ]; then
    if [ "$(cfg '.sftp.hostKeyVerified // false')" != true ]; then
      fail_target sftp hostkey-unverified ''
      return 1
    fi
    if [ ! -s "$KNOWN_HOSTS" ]; then
      fail_target sftp hostkey ''
      return 1
    fi
  fi
  if ! has_creds "$REMOTE_NAME"; then
    fail_target "$REMOTE_NAME" nocreds ''
    return 1
  fi
  _suffix=$(random_suffix) || {
    fail_target "$REMOTE_NAME" local 'could not create a temporary name'
    return 1
  }
  REMOTE_TMP=".$OBJECT.tmp.$_suffix"
  # shellcheck disable=SC2086
  if ! rc --config "$RCONF" copyto "$SNAPSHOT" "$REMOTE_NAME:$REMOTE_PATH/$REMOTE_TMP" $RCLONE_FLAGS $REMOTE_EXTRA --log-level NOTICE > "$WORK/remote.out" 2>&1; then
    cleanup_remote_tmp
    fail_remote "$REMOTE_NAME" upload
    return 1
  fi
  # shellcheck disable=SC2086
  if ! rc --config "$RCONF" moveto "$REMOTE_NAME:$REMOTE_PATH/$REMOTE_TMP" "$REMOTE_NAME:$REMOTE_PATH/$OBJECT" $RCLONE_FLAGS $REMOTE_EXTRA --log-level NOTICE > "$WORK/remote.out" 2>&1; then
    cleanup_remote_tmp
    fail_remote "$REMOTE_NAME" publish
    return 1
  fi
  REMOTE_TMP=''
  return 0
}

# True when the current copy, to the same recipients, was already delivered.
email_delivered() {
  [ -s "$EMAIL_STATE" ] || return 1
  _dhash=$(sha256sum "$SNAPSHOT" | cut -d' ' -f1) || return 1
  _dto=$(cfg '.email.to // empty')
  [ -n "$_dto" ] || return 1
  jq -e --arg h "$_dhash" --arg t "$_dto" '.hash == $h and .to == $t' \
    "$EMAIL_STATE" >/dev/null 2>&1
}

# Records what was just delivered, so retries and the daily backstop send nothing.
record_email_delivery() {
  _mhash=$(sha256sum "$SNAPSHOT" | cut -d' ' -f1) || return 1
  _msent=$(date +%s) || return 1
  _mrecord=$(jq -nc --arg h "$_mhash" --arg t "$_mto" --argjson at "$_msent" \
    '{hash: $h, to: $t, at: $at}') || return 1
  write_atomic "$EMAIL_STATE" "$_mrecord"
}

# Sends the staged copy over SMTP; a restore reads copies back from other targets.
ship_email() {
  _mhost=$(cfg '.email.host // empty')
  _mport=$(cfg '(.email.port // "587") | tonumber | tostring')
  _muser=$(cfg '.email.user // empty')
  _mpass=$(cfg '.email.pass // empty')
  _mfrom=$(cfg '.email.from // empty')
  _mto=$(cfg '.email.to // empty')
  _msubject=$(cfg '.email.subject // empty')
  _mbody=$(cfg '.email.body // empty')
  _mconf="$WORK/email.curl.$$"
  _mmsg="$WORK/email.message.$$"
  _mout="$WORK/email.out"
  _mleft=0
  if [ "$OP_DEADLINE" -gt 0 ]; then
    _mleft=$((OP_DEADLINE - $(date +%s)))
    if [ "$_mleft" -le 0 ]; then
      fail_target email timeout ''
      return 1
    fi
  fi
  if [ -z "$_mhost" ] || [ -z "$_mfrom" ] || [ -z "$_mto" ]; then
    fail_target email local 'the email target is incomplete'
    return 1
  fi
  if ! command -v curl >/dev/null 2>&1 || ! command -v base64 >/dev/null 2>&1; then
    fail_target email local 'curl or base64 is unavailable'
    return 1
  fi
  # curl reads the login from here, so the password never reaches the command line.
  if [ -n "$_muser" ]; then
    printf 'user = "%s:%s"\n' \
      "$(printf '%s' "$_muser" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')" \
      "$(printf '%s' "$_mpass" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')" > "$_mconf" ||
      {
        cleanup_scratch
        fail_target email local 'the SMTP login could not be written'
        return 1
      }
  else
    : > "$_mconf" || {
      cleanup_scratch
      fail_target email local 'the SMTP login could not be written'
      return 1
    }
  fi
  _mboundary="=_lnd_$(random_suffix)" || {
    cleanup_scratch
    fail_target email local 'could not create a MIME boundary'
    return 1
  }
  _mmsgid=$(random_suffix) || {
    cleanup_scratch
    fail_target email local 'a Message-ID could not be created'
    return 1
  }
  _mdate=$(LC_ALL=C date -u '+%a, %d %b %Y %H:%M:%S +0000')
  # A blank subject or message is filled in, so one is never sent empty.
  [ -n "$_msubject" ] || _msubject="channel.backup copied $_mdate"
  [ -n "$_mbody" ] ||
    _mbody='StartOS sent this copy of channel.backup automatically. The attached file is the backup itself.'
  _mheader=$(jq -nr --arg subject "$_msubject" '
    $subject | explode |
    reduce .[] as $code ([""];
      ([$code] | implode) as $char |
      if ((.[-1] + $char) | utf8bytelength) > 45 then
        . + [$char]
      else
        .[-1] += $char
      end
    ) |
    map("=?UTF-8?B?" + (. | @base64) + "?=") | join("\r\n ")
  ') || {
    cleanup_scratch
    fail_target email local 'the subject could not be encoded'
    return 1
  }
  _mrcpts=$(printf '%s' "$_mto" | tr -s '[:space:],' '\n')
  {
    printf 'From: %s\r\n' "$_mfrom"
    printf 'To:'
    _mseparator=''
    while IFS= read -r _mrcpt; do
      [ -n "$_mrcpt" ] || continue
      printf '%s\r\n %s' "$_mseparator" "$_mrcpt"
      _mseparator=','
    done <<EOF
$_mrcpts
EOF
    printf '\r\n'
    printf 'Subject: %s\r\n' "$_mheader"
    printf 'Date: %s\r\n' "$_mdate"
    printf 'Message-ID: <%s@%s>\r\n' "$_mmsgid" "${_mfrom##*@}"
    printf 'MIME-Version: 1.0\r\n'
    printf 'Content-Type: multipart/mixed; boundary="%s"\r\n' "$_mboundary"
    printf '\r\n'
    printf '%s\r\n' "--$_mboundary"
    printf 'Content-Type: text/plain; charset="utf-8"\r\n'
    printf 'Content-Transfer-Encoding: base64\r\n\r\n'
    printf '%s\n' "$_mbody" | base64 | sed 's/$/\r/'
    printf '\r\n%s\r\n' "--$_mboundary"
    printf 'Content-Type: application/octet-stream; name="%s"\r\n' "$OBJECT"
    printf 'Content-Transfer-Encoding: base64\r\n'
    printf 'Content-Disposition: attachment; filename="%s"\r\n\r\n' "$OBJECT"
    base64 < "$SNAPSHOT" | sed 's/$/\r/'
    printf '\r\n%s--\r\n' "--$_mboundary"
  } > "$_mmsg" || {
    cleanup_scratch
    fail_target email local 'the message could not be written'
    return 1
  }
  _msnap=$(wc -c < "$SNAPSHOT") || _msnap=0
  _msize=$(wc -c < "$_mmsg") || _msize=0
  if [ "$_msize" -le 0 ] || [ "$_msize" -le "$_msnap" ]; then
    cleanup_scratch
    fail_target email local 'the message could not be assembled'
    return 1
  fi
  _murl="smtp://$_mhost:$_mport"
  [ "$_mport" = 465 ] && _murl="smtps://$_mhost:$_mport"
  # TLS is not optional: the login and the backup both travel inside it.
  set -- curl --silent --show-error --connect-timeout 15 --ssl-reqd \
    --config "$_mconf" --mail-from "$_mfrom" --upload-file "$_mmsg" "$_murl"
  while IFS= read -r _mrcpt; do
    [ -n "$_mrcpt" ] || continue
    set -- "$@" --mail-rcpt "$_mrcpt"
  done <<EOF
$_mrcpts
EOF
  if [ "$_mleft" -gt 0 ]; then
    timeout -k "$KILL_GRACE_SECS" "$_mleft" "$@" > "$_mout" 2>&1
    _mrc=$?
  else
    "$@" > "$_mout" 2>&1
    _mrc=$?
  fi
  cleanup_scratch
  if [ "$_mrc" -eq 124 ] || [ "$_mrc" -eq 143 ]; then
    fail_target email timeout ''
    return 1
  fi
  if [ "$_mrc" -ne 0 ]; then
    fail_target email upload "$(reason_file "$_mout")"
    return 1
  fi
  record_email_delivery || {
    fail_target email local 'the delivery record could not be written'
    return 1
  }
  return 0
}

volume_dir() { printf '%s/%s/%s' "$VOLUME_DIR" "$(target_folder volume)" "$NODE_ID"; }

volume_mount_problem() {
  if [ "${VOLUME_ID:-}" != "$(cfg '.volume.volumeId')" ]; then
    printf '%s\n' volume-changed
  elif [ -z "${VOLUME_DIR:-}" ]; then
    printf '%s\n' "${VOLUME_PROBLEM:-unavailable}"
  fi
}

ship_volume() {
  _problem=$(volume_mount_problem)
  if [ -n "$_problem" ]; then
    fail_target volume "$_problem" ''
    return 1
  fi
  _vdir=$(volume_dir)
  _vsuffix=$(random_suffix) || {
    fail_target volume local 'could not create a temporary name'
    return 1
  }
  _vtmp="$_vdir/.$OBJECT.tmp.$_vsuffix"
  set -- sh -ec '
    mkdir -p "$1"
    busybox dd if="$2" of="$3" bs=64K conv=fsync status=none
    mv -fT "$3" "$4"
    sync -f "$1"
  ' sh "$_vdir" "$SNAPSHOT" "$_vtmp" "$_vdir/$OBJECT"
  if [ "$OP_DEADLINE" -gt 0 ]; then
    _vleft=$((OP_DEADLINE - $(date +%s)))
    if [ "$_vleft" -le 0 ]; then
      fail_target volume timeout ''
      return 1
    fi
    timeout -k "$KILL_GRACE_SECS" "$_vleft" "$@" > "$WORK/volume.out" 2>&1
  else
    "$@" > "$WORK/volume.out" 2>&1
  fi
  _vrc=$?
  [ "$_vrc" -eq 0 ] && return 0
  timeout -k "$KILL_GRACE_SECS" "$CLEANUP_SECS" rm -f "$_vtmp" >/dev/null 2>&1 || :
  if [ "$_vrc" -eq 124 ] || [ "$_vrc" -eq 137 ] || [ "$_vrc" -eq 143 ]; then
    fail_target volume timeout ''
  else
    fail_target volume upload "$(reason_file "$WORK/volume.out")"
  fi
  return 1
}

# Reports read errors even after copying part of the file.
read_scb() {
  LC_ALL=C timeout -k "$KILL_GRACE_SECS" "$SCB_READ_SECS" busybox dd \
    if="$1" bs=64K iflag=count_bytes count=$((MAX_SCB_BYTES + 1)) status=none
}

stage_backup() {
  SNAPSHOT="$WORK/channel.backup.$$"
  rm -f "$SNAPSHOT"
  read_scb "$BACKUP" > "$SNAPSHOT" || {
    rm -f "$SNAPSHOT"
    return 1
  }
  _size=$(wc -c < "$SNAPSHOT") || {
    rm -f "$SNAPSHOT"
    return 1
  }
  if [ "$_size" -eq 0 ] || [ "$_size" -gt "$MAX_SCB_BYTES" ]; then
    rm -f "$SNAPSHOT"
    return 1
  fi
}

lock() {
  exec 9>> "$LOCK" || return 1
  if [ "$MANUAL" = 1 ]; then
    flock -n 9 || return 5
  else
    flock -x 9 || return 1
  fi
}
unlock() { flock -u 9; }

# Returns 0 only after every enabled target has the staged current copy.
do_backup() {
  _announce=$1
  mkdir -p "$WORK" || return 1
  lock
  _lock_result=$?
  [ "$_lock_result" -eq 0 ] || return "$_lock_result"
  # The watcher is long-lived: a digest left from its previous run must not label this one.
  CONFIG_DIGEST=''
  _attempt=$(($(state_number '.attempt') + 1))
  [ "$MANUAL" = 1 ] && printf '%s\n' "$_attempt"
  : > "$RCONF" || {
    record_preflight_failure 'temporary configuration could not be cleared' || :
    unlock
    return 1
  }
  if [ ! -s "$BACKUP" ]; then
    record_outcome "$_attempt" '[]' 0 1 || {
      unlock
      return 1
    }
    unlock
    [ "$_announce" = force ] && log "no channel.backup yet: LND writes it once it has caught up with the chain"
    return 3
  fi
  snapshot_config || {
    record_preflight_failure 'backup configuration could not be read' || :
    unlock
    return 6
  }
  generate_remotes || {
    record_preflight_failure 'backup targets could not be prepared' || :
    unlock
    return 1
  }
  # Email has no remote to list: it is sent, not uploaded.
  _email_on=0
  if [ "$(cfg '.email.enabled // false')" = true ] && has_creds email; then
    _email_on=1
  fi
  _volume_on=0
  if [ "$(cfg '.volume.enabled // false')" = true ] && has_creds volume; then
    _volume_on=1
  fi
  if [ ! -s "$REMOTES" ] && [ "$_email_on" -eq 0 ] && [ "$_volume_on" -eq 0 ]; then
    unlock
    [ "$_announce" = force ] && log "no backup target is enabled"
    return 4
  fi
  node_id || {
    unlock
    return 7
  }
  build_conf || {
    record_preflight_failure 'backup credentials could not be prepared' || :
    unlock
    return 1
  }
  stage_backup || {
    record_preflight_failure 'channel.backup could not be staged' || :
    unlock
    log "channel.backup could not be staged"
    return 1
  }
  : > "$FAILURES" || {
    record_preflight_failure 'backup results could not be prepared' || :
    rm -f "$SNAPSHOT"
    unlock
    return 1
  }
  _all_ok=1
  while IFS= read -r _remote; do
    if [ "$OP_DEADLINE" -gt 0 ] && [ "$(date +%s)" -ge "$OP_DEADLINE" ]; then
      target "$_remote"
      fail_target "$REMOTE_NAME" timeout '' || _all_ok=0
      _all_ok=0
      continue
    fi
    ship_target "$_remote" || _all_ok=0
  done < "$REMOTES"
  if [ "$_volume_on" -eq 1 ]; then
    ship_volume || _all_ok=0
  fi
  if [ "$_email_on" -eq 1 ]; then
    if [ "$_announce" = force ] || ! email_delivered; then
      if [ "$OP_DEADLINE" -gt 0 ] && [ "$(date +%s)" -ge "$OP_DEADLINE" ]; then
        fail_target email timeout '' || _all_ok=0
        _all_ok=0
      else
        ship_email || _all_ok=0
      fi
    fi
  fi
  _failures=$(jq -sc . "$FAILURES" 2>/dev/null) || _failures=''
  if [ -z "$_failures" ] || ! record_outcome "$_attempt" "$_failures" "$_all_ok" 0; then
    rm -f "$SNAPSHOT"
    unlock
    log "could not record the outcome"
    return 1
  fi
  rm -f "$SNAPSHOT"
  unlock
  if [ "$_all_ok" = 1 ]; then
    [ "$_announce" = force ] && log "channel.backup copied to every enabled target"
    return 0
  fi
  log "channel backup failing — $(jq -r '"\(.target): \(.code) \(.detail)"' "$FAILURES" 2>/dev/null | tr '\n' ';')"
  return 1
}

stage_retrieved() {
  _size=$(wc -c < "$2.tmp") || return 1
  if [ "$_size" -eq 0 ] || [ "$_size" -gt "$MAX_SCB_BYTES" ]; then
    log "[$1] the copy there is empty or oversized; skipped"
    rm -f "$2.tmp"
  else
    mv -fT "$2.tmp" "$2" || return 1
    log "[$1] channel.backup retrieved"
    _retrieved="$_retrieved $1"
  fi
}

# Only ENOENT from opening the source means no copy exists.
pull_volume() {
  _problem=$(volume_mount_problem)
  _detail=''
  if [ -z "$_problem" ]; then
    _src="$(volume_dir)/$OBJECT"
    read_scb "$_src" 2> "$WORK/volume.out" > "$1.tmp"
    case "$?" in
      0)
        stage_retrieved volume "$1"
        return $?
        ;;
      124 | 137 | 143) _problem=timeout ;;
      *)
        if grep -Fxq -- "dd: can't open '$_src': No such file or directory" "$WORK/volume.out"; then
          log '[volume] holds no channel.backup'
          rm -f "$1.tmp"
          return $?
        fi
        _problem=check
        _detail=$(reason_file "$WORK/volume.out")
        ;;
    esac
  fi
  rm -f "$1.tmp" || return 1
  _incomplete=1
  fail_target volume "$_problem" "$_detail"
}

# Every target with credentials, enabled or not: a restore reads them all.
do_pull() {
  mkdir -p "$WORK" || return 1
  lock || return 1
  rm -rf "$RESTORE_DIR" && mkdir -p "$RESTORE_DIR" || {
    unlock
    return 1
  }
  : > "$RCONF" || {
    unlock
    return 1
  }
  snapshot_config || {
    unlock
    log "backup configuration could not be read"
    return 6
  }
  build_conf || {
    unlock
    log "backup credentials could not be prepared"
    return 1
  }
  node_id || {
    unlock
    log "LND has not reported the node's identity yet"
    return 7
  }
  : > "$FAILURES" || {
    unlock
    return 1
  }
  _retrieved=''
  _incomplete=0
  for _provider in $RCLONE_TARGETS; do
    has_creds "$_provider" || continue
    target "$_provider:$(target_folder "$_provider")"
    _dest="$RESTORE_DIR/$_provider"
    # shellcheck disable=SC2086
    if rc --config "$RCONF" copyto "$REMOTE_NAME:$REMOTE_PATH/$OBJECT" "$_dest.tmp" $RCLONE_FLAGS $REMOTE_EXTRA --log-level NOTICE > "$WORK/remote.out" 2>&1; then
      stage_retrieved "$_provider" "$_dest" || {
        unlock
        return 1
      }
    else
      _rc=$?
      rm -f "$_dest.tmp"
      # 3 and 4: nothing at that path, which a target never written to is.
      if [ "$_rc" -eq 3 ] || [ "$_rc" -eq 4 ]; then
        log "[$_provider] holds no channel.backup"
      else
        _incomplete=1
        fail_remote "$_provider" check || {
          unlock
          return 1
        }
        log "[$_provider] could not be reached"
      fi
    fi
  done
  if has_creds volume; then
    pull_volume "$RESTORE_DIR/volume" || {
      unlock
      return 1
    }
  fi
  _unreachable=$(jq -sc . "$FAILURES" 2>/dev/null) || {
    unlock
    return 1
  }
  jq -nc --arg r "$_retrieved" --argjson u "$_unreachable" \
    '{retrieved: ($r | split(" ") | map(select(length > 0))), unreachable: $u}' || {
    unlock
    return 1
  }
  unlock
  [ "$_incomplete" -eq 0 ] || return 6
  return 0
}

fingerprint() {
  stat -c '%n:%i:%s:%Y' "$BACKUP" "$CONFIG" 2>/dev/null || :
}

watch_loop() {
  trap 'cleanup_remote_tmp; cleanup_scratch; exit 0' TERM INT
  mkdir -p "$WORK" || exit 1
  log "started"
  _last=none
  _retry_at=0
  _last_ok=$(state_number '.lastSuccess')
  _last_clock=$(date +%s)
  while :; do
    sleep "$POLL"
    _fp=$(fingerprint)
    _now=$(date +%s)
    if [ "$_now" -lt "$_last_clock" ]; then
      _retry_at=$_now
      [ "$_last_ok" -le "$_now" ] || _last_ok=$_now
    fi
    _last_clock=$_now
    if [ "$_fp" = "$_last" ]; then
      if [ "$_retry_at" -gt 0 ]; then
        [ "$_now" -ge "$_retry_at" ] || continue
      elif [ "$_last_ok" -gt 0 ] && [ $((_now - _last_ok)) -ge "$BACKSTOP_SECS" ]; then :
      else
        continue
      fi
    fi
    _last=$_fp
    OP_DEADLINE=$((_now + WATCH_RUN_SECS))
    do_backup normal
    _backup_result=$?
    OP_DEADLINE=0
    case $_backup_result in
      0)
        _retry_at=0
        _last_ok=$(state_number '.lastSuccess')
        ;;
      3 | 4) _retry_at=0 ;;
      6 | 7) _last=none ;;
      *) _retry_at=$((_now + RETRY_SECS)) ;;
    esac
  done
}

case "${1:-}" in
  --once)
    trap 'cleanup_remote_tmp; cleanup_scratch' EXIT
    trap 'cleanup_remote_tmp; cleanup_scratch; exit 1' TERM INT
    MANUAL=1
    _started=$(date +%s)
    DEADLINE=$((_started + ONCE_SECS))
    OP_DEADLINE=$((DEADLINE - CLEANUP_SECS - KILL_GRACE_SECS))
    RCLONE_FLAGS="--contimeout=8s --timeout=20s --retries=1 --low-level-retries=1"
    do_backup force
    ;;
  --pull) do_pull ;;
  '') watch_loop ;;
  *)
    log "unknown argument"
    exit 1
    ;;
esac
