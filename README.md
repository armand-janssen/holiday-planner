# holiday-planner

<img src="web/public/logo.svg" alt="Holiday Planner" width="321">

## Behind a reverse proxy

Failed logins lock a username per visitor address (an IPv6 visitor per /64 network), which the API
reads from the `X-Forwarded-For` header. By default the web app drops that header, because a visitor can send any
value himself; all logins then count as one address, so the lock is per username. When a reverse
proxy in front of the web app sets the header (overwriting or appending to the visitor's own), set
`TRUST_PROXY=true` in `.env` so the lock counts per address again. Never set it without such a proxy.
On top of that a second lock counts a username's failed logins from all addresses together
(`LOGIN_MAX_USERNAME_ATTEMPTS`, by default 10 times `LOGIN_MAX_ATTEMPTS`, in the same window), so
someone with many addresses or /64s cannot keep guessing one password. The downside: whoever
knows a username can keep it locked, also for its owner with the right password, by trying it
from enough addresses every window; Caddy's access log shows such a run as logins answered `429`.
When that proxy sends no header, the web app fills in the address it sees itself; since the image
runs Next's standalone server (#125) that is `172.x.x.x` instead of `::ffff:172.x.x.x`, so failed
logins counted before the update stop counting once, for one window (`LOGIN_ATTEMPT_WINDOW_MINUTES`).
The app's answers under `/api` name its internal API address in the response header
`x-middleware-rewrite`: the Caddy of `scripts/setup-server.sh` masks it, and another proxy should mask
or drop it too (mask it, not drop it, when fail2ban reads that proxy's log; see Failed logins under Deploy).

## Place details

The description, website and opening hours of a place found by search come from OpenStreetMap's
Nominatim and from Wikidata. Wikimedia asks every app that calls Wikidata for a way to reach whoever
runs it, so set `PLACE_DETAILS_CONTACT` in `.env` to your e-mail address or a web page of yours; it is
sent in the User-Agent of the calls to these services only.

A place's picture comes from Wikimedia Commons, through its Wikidata item, with the author and
licence shown under it. The API downloads it (only from the hosts in `COMMONS_URL` and
`COMMONS_MEDIA_URLS`) and keeps it as a file in `PICTURES_DIR` (default `./pictures`, ignored by
git), mounted into the API; the browser gets it from the app, never from Wikimedia. A picture goes
when no stay or POI has its place any more. All pictures together take at most `PICTURES_MAX_MB`
megabytes (default 200); a picture that would go over it is not stored, the place shows none, and
the API's log says so. That bounds the folder, not the disk: every daily backup copies the folder
again and pictures do not compress, so keep about (`BACKUP_KEEP_DAYS` + 2) times `PICTURES_MAX_MB`
free on the disk. A place viewed while its picture could not be stored gets it on a refresh of its
details. On a Linux host the folder must be writable by the API's
user (uid 1000) before the first start: `mkdir -p pictures && sudo chown 1000:1000 pictures`.
Without that the app works, without pictures, and the API's log says why.

A stay or POI without a picture of its own can get an example photo from Pixabay, chosen on request
by someone who may edit the trip and labelled as an example. This is off until `PIXABAY_API_KEY` is
set in `.env` (a free key comes with a Pixabay account). Only the API calls Pixabay; it caches each
search for 24 hours, and stores the chosen photo with the place pictures (so it counts against
`PICTURES_MAX_MB` and is in the backup). A trip's own header photo is chosen the same way, in
Pixabay's large size: up to 2 MB each, also counted against `PICTURES_MAX_MB`.

## Backups

`docker compose up` also starts the `backup` service. It backs up the database and the place
pictures when it starts and then every 24 hours to `BACKUP_DIR` (default `./backups`), and after
each of these backups deletes the backups older than `BACKUP_KEEP_DAYS` days (default 7). Both are
set in `.env`. A backup is a pair with one name (UTC): the dump, gzipped SQL named
`holiday-planner-<date>T<time>Z.sql.gz`, and the pictures, `holiday-planner-<date>T<time>Z.pictures.tar.gz`.
Keep and copy them together. The dump is written last, only when both succeeded; a failed backup
leaves neither and deletes no old ones, and the pictures are deleted with their dump.
`docker compose logs backup` shows what happened.

**Backup watch.** Set `BACKUP_HEARTBEAT_URL` in `.env` to the ping address of a
[healthchecks.io](https://healthchecks.io) check (period one day, with some grace time), and the
service calls it after each backup it wrote, the daily ones and those by hand; when no call comes,
healthchecks.io warns you. A failed backup, a restore or a prune calls nothing. A call that fails or
gets no answer within 10 seconds is logged and changes nothing else. Only an `https` address is
accepted: anything else stops the service at its start, and its log names the setting. Left empty,
nothing is called. While a call runs (at most 10 seconds) the address is visible in the server's
process list, so keep other accounts off the server.

A dump holds everything in the database, password hashes included. The service makes the folder
and each backup readable by their owner only; keep it that way. The service runs as the API's user
(uid 1000), not as root, so on a Linux host a new, empty folder must be given to that user before
the first start: `mkdir -p backups && sudo chown 1000:1000 backups`. The host account with uid 1000
can then read every dump: check which account that is (`getent passwd 1000`) and keep it one that
only the server's admin uses. Listing or copying the backups needs that account or `sudo`. The
service also reads `scripts/backup.sh` from this checkout as uid 1000, so that file must stay
readable for every account (as git checks it out).

**An existing installation on Linux.** The database volume needs nothing: the database already
ran as its own user. Until the service stopped running as root, it made the
backup folder and the backups in it root's. Give the folder and everything in it to uid 1000 once:
`sudo chown -R 1000:1000 backups` (or your `BACKUP_DIR`). Until then each backup fails, and
`docker compose logs backup` says `may not write /backups as uid 1000`; a restore of an older backup
says `may not read`. Done before updating, the next `docker compose up -d` is all. Done after it, the
service is already running and waits a day after its failed backup: run
`docker compose restart backup`, which backs up at once.

**Backup by hand** (the app must be running). It deletes no old backups:

```sh
docker compose exec backup sh /backup.sh now
```

**Restore.** A restore only goes into an *empty* database: it refuses as soon as the database has
any table, and it never merges into existing data. It replaces everything with the backup: users,
passwords, trips, all of it, and the place pictures in `PICTURES_DIR`, as they were when the
backup was made. A dump from before pictures were backed up has no pictures file: it restores the
database only and leaves `PICTURES_DIR` as it is; check it in step 2 with the `gunzip -t` part
alone, as the `tar` part fails without the file. The admin from `.env` is not
created again: the admin and passwords of the dump apply. Do it in this order, before the API
has started on the new database (the API creates its tables and the first admin as soon as it
starts):

```sh
docker compose exec backup sh /backup.sh now   # first keep the current state, in case you want it back
docker compose run --rm --no-deps backup sh -c 'gunzip -t /backups/holiday-planner-2026-11-27T030000Z.sql.gz && tar -tzf /backups/holiday-planner-2026-11-27T030000Z.pictures.tar.gz >/dev/null'
docker compose down -v
docker compose run --rm backup sh /backup.sh restore holiday-planner-2026-11-27T030000Z.sql.gz
docker compose up -d
```

1. Takes a backup of the data you have now.
2. Checks that the dump and its pictures are complete: it prints nothing when they are, and an
   error when a file is damaged or cut off. Do not go on after an error.
3. **Deletes the current database**: it stops the app and removes the database volume, so all
   current data is gone. The backups in `BACKUP_DIR` and the pictures in `PICTURES_DIR` stay.
   (At its start and then daily the API removes old pictures that its database does not name, but
   never while the database names none of the old pictures in the folder: an API started on the
   empty database by mistake leaves them, until a picture stored on that database is an hour old.)
4. The restore: it starts the database (and not the API), unpacks the pictures next to the
   current ones, and loads the dump named, a file in `BACKUP_DIR`, in one transaction. Only when
   the database is in do the backup's pictures replace those in `PICTURES_DIR`. A restore that
   fails before or while loading the database leaves it empty and the pictures as they were; only
   the moving of the files into place comes after the database is in. It checks both files again
   first and restores nothing from a damaged one.
5. Starts the rest of the app on the restored data.

## Docker images

The images hold only what they need to run (NFR-27). `web` is built in one stage and runs Next.js's
standalone output in another, without the dev dependencies, the sources or the build cache; `api`
and `fake` run their TypeScript sources with Node. All three are on `node:26-alpine` and run as the
user `node`. Node's binary alone on plain `alpine`, without npm, corepack and yarn, was tried: 194 MB
against 238 MB for `node:24-alpine` by `docker images` (2026-12-05), 44 MB less per image. That is
under the 50 MB agreed as worth a base of our own, so the images stay on Node's own Alpine image.

On Node 26 (2026-12-28) the files take 214 MB in `web`, 196 MB in `api` and 190 MB in `fake` on arm64.

Sizes reached on Node 24 (2026-12-05), as the files in the image (`du` inside it, MB of 1,000,000 bytes), and
as `docker images` shows them on Docker Desktop, which also counts the compressed download:

| Image | linux/amd64 (CI) | arm64 (Mac) | `docker images` (Mac) |
|---|---:|---:|---:|
| `web` | 209 MB | 204 MB | 273 MB (was 1.55 GB) |
| `api` | 186 MB | 181 MB | 245 MB |
| `fake` | 181 MB | 176 MB | 238 MB |

Every CI run writes these sizes to the run's summary and fails when an image is above its limit;
the limits are in `scripts/image-size-limits.txt`. Check them locally, with the test stack built:
`sh scripts/image-sizes.sh` (its own check: `sh scripts/image-sizes.test.sh`).

## Images from GitHub

After every push to `main` whose lint and test suites all pass, GitHub Actions pushes the `web` and
`api` images to GitHub's Container Registry (NFR-28): `ghcr.io/armand-janssen/holiday-planner-web`
and `-api`, for Intel/AMD (`linux/amd64`), tagged with the full commit hash and with `main` (the
newest). They are the images the test suites ran against and whose sizes were checked above, not
a second build. Nothing is pushed from another branch. The same run cleans up
(`scripts/ghcr-cleanup.sh`): of each image it keeps the 5 newest tagged versions and those tagged
`main` and `production` (the deploy button's, see Deploy; also its `production-request`), and deletes the older ones and every untagged version older than the newest tagged one (a
version whose tags a re-run moved to a new one); an untagged version newer than that stays, as it
may be a push whose tags the listing does not show yet. Each image names the commit it was built from in its label
`org.opencontainers.image.revision`; the status page shows it to admins ("unknown" for an image
built on your own machine). Neither image holds a secret: `.env` stays out of the build context (`.dockerignore`),
and every setting is read when the container starts.

A server runs these images without the sources, from `docker-compose.yml`, `scripts/backup.sh` and
its `.env`. Once, log in to the registry with a read-only token: on GitHub, Settings → Developer
settings → Personal access tokens → Tokens (classic), a token with only the `read:packages` scope
(the registry takes no fine-grained token) and an expiry date. Such a token reads every private
package of the account, not only these two, so keep it on the server only and renew it before it
expires. Then, on the server:

```sh
echo "<the token>" | docker login ghcr.io -u <your GitHub username> --password-stdin
```

Docker keeps the login, readable, in `~/.docker/config.json` of that user. In the server's `.env`:

```sh
IMAGE_PREFIX=ghcr.io/armand-janssen/holiday-planner
IMAGE_TAG=<a full commit hash of main>
```

Use a commit hash rather than `main`: it names one tested pair, while `main` moves with every
merge (and for a moment names a new `web` with the previous `api`). Start that version with

```sh
docker compose pull --policy always web api && docker compose up -d --no-build
```

A plain `docker compose pull` skips these two, and a plain `up` never pulls them. A failed pull
(for example an expired token or an unknown hash) exits with an error, so the `&&` stops before
`up` (checked with Docker Compose 2.39.1). Always start with `--no-build` on a server: where the
sources are also present, a plain `up -d` with a hash it has not pulled builds those sources and
names the result as if it came from the registry. Going back a version is the same with an older
commit hash (when the newer version changed the database, restore the backup made before it too;
see Backups).

On a laptop nothing changes: without `IMAGE_PREFIX` the images are named after the compose project,
`holiday-planner-web` and `-api`, and built there by `docker compose up --build`, or by a plain
`docker compose up` when they are missing.

## Deploy

In production the app runs on one Ubuntu LTS server (Intel/AMD), behind Caddy, an HTTPS proxy
installed on the server itself (NFR-25). `scripts/setup-server.sh` builds that server from a fresh
install; with it and a backup a lost server is back within the hour. Below, `planner.example.nl`
stands for your name and 3710 for the web port. Tested with Ubuntu 24.04 LTS, Caddy 2.11 and
fail2ban 1.0.2, in a container only: after every server build, and after every update of the app
or of Caddy, check that five wrong logins get an address blocked (below), as the filter depends on
the exact lines Caddy writes and on a header the web app sends (an e2e test checks the header).

**What the script does** (as root; it takes the domain and the web port, and the size of the swap
file below): first, on a server without swap, a swap file `/swapfile` of 2 GB (root's only, in
`/etc/fstab`, with `vm.swappiness = 10` in `/etc/sysctl.d/60-swappiness.conf`, so it takes only
the peaks: the first image pull, a backup's database dump), so that on a small server (1 GB) the
kernel does not kill a container when memory runs out; another size with `SWAP_MB=1024 bash
setup-server.sh ...`, none with `SWAP_MB=0`. A server that already has a swap, of any kind or size,
keeps it as it is, and so does a rerun (a server whose own swap is a file `/swapfile` counts as
the script's: it gets the fstab line and swappiness if missing); with less free disk than the file and 1 GB more, the script
stops before it writes anything. To change the size later: `swapoff /swapfile && rm /swapfile`,
then run the script again with the new `SWAP_MB`. Then
automatic updates (Ubuntu's `unattended-upgrades`: Ubuntu's security updates and Caddy's releases;
Docker is updated by hand, with `apt-get upgrade` after a backup, as its update restarts every
container; a kernel update waits for a reboot by hand, `/var/run/reboot-required` says when); SSH with keys only, but only when the account that
logs in (root, or the one that ran `sudo`) has a key in `~/.ssh/authorized_keys`, otherwise it
leaves password logins on and ends with an error that says so; Docker, whose container logs are
kept at most 3 files of 10 MB; Caddy, with one file per site in `/etc/caddy/sites`, this one
forwarding `planner.example.nl` to `127.0.0.1:3710` and logging every request to
`/var/log/caddy/planner.example.nl.access.log`; fail2ban (below); the deploy button's timer, when
`deploy.sh` is next to the script (see The deploy button below; without it the script says it
skipped it); and Grafana Alloy when the Grafana Cloud keys are
on the server (see Monitoring below; without them it says it skipped Alloy). Docker, Caddy and
Alloy come from their own apt repositories, signed by their own keys as their install pages describe (the keys are trusted on
their first download over TLS; their fingerprints are not pinned). Running it again changes
nothing that is already right and finishes a run that stopped halfway: each file is written only
when it differs, the script lists what it wrote and what it left, and it reloads ssh and Caddy and
restarts fail2ban (and Alloy, when installed) every time. It never upgrades an installed Docker, and restarts Docker only in
the run that writes Docker's settings: if a run died between the two, `systemctl restart docker`
by hand. A server built with an older script gets a newer site block (such as the HSTS header) the same way:
run the newer script again (or copy the new lines into `/etc/caddy/sites/<domain>.caddy` by hand, then
`caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy`). It prints which account has uid 1000, the owner of the backups
(see Backups): keep that one for the server's admin only, or none.

**Firewall.** Open only 22 (SSH), 80 and 443 TCP and 443 UDP (HTTP/3) to the server, in the
provider's firewall (on Hetzner, a cloud firewall attached to the server). Docker's published
ports go around the server's own firewall rules (`ufw`) and around fail2ban's blocks, so the web
app must listen on the loopback address only: `WEB_PORT=127.0.0.1:3710`. Then only Caddy reaches it
from outside; an account on the server itself can still reach `127.0.0.1:3710` past Caddy (and
past fail2ban, with any `X-Forwarded-For`), so keep other accounts off the server.

**DNS.** An A record `planner.example.nl` pointing at the server, before the first start, and an
AAAA record for its IPv6 address if you want the site on IPv6 too. Caddy asks Let's Encrypt for the certificate as soon as the name points at
the server and ports 80 and 443 are open.

**Building the server.** Either as the server's cloud-init user data when you create it (choose
your SSH key there, so root has one), with the domain and port put in front of the script:

```sh
{ echo '#!/bin/bash'; echo 'set -- planner.example.nl 3710'; tail -n +2 scripts/setup-server.sh; } > user-data.sh
```

(for another swap size, `echo 'export SWAP_MB=1024'` after the `set --` one) and paste `user-data.sh` as the user data; `cloud-init status --wait` on the server waits for it,
and `/var/log/cloud-init-output.log` shows what it did. Or once over SSH:
`scp scripts/setup-server.sh root@<server>:` and `ssh root@<server> bash setup-server.sh planner.example.nl 3710`.

**The production `.env`.** Copy `.env.example` and change at least:

```sh
WEB_PORT=127.0.0.1:3710          # only Caddy reaches the web app
SESSION_COOKIE_SECURE=true       # the site is served over HTTPS
TRUST_PROXY=true                 # Caddy sets X-Forwarded-For and replaces one the visitor sends
POSTGRES_PASSWORD=<a long random password>
ADMIN_PASSWORD=<a long random password>
PLACE_DETAILS_CONTACT=<your e-mail address or web page>
ORS_API_KEY=<your OpenRouteService key>
IMAGE_PREFIX=ghcr.io/armand-janssen/holiday-planner
IMAGE_TAG=<a full commit hash of main>
BACKUP_HEARTBEAT_URL=<the healthchecks.io ping address>
DEPLOY_HEARTBEAT_URL=<the ping address of another check, for the deploy button>
```

Keep it readable for root only: `chmod 600 .env`. See Behind a reverse proxy for `TRUST_PROXY`.

**First start**, as root, in a folder of its own with the files a server needs (see Images from
GitHub), after the login to the registry described there:

```sh
mkdir -p /opt/holiday-planner/scripts && cd /opt/holiday-planner
# from your checkout: scp docker-compose.yml root@<server>:/opt/holiday-planner/
#                     scp scripts/backup.sh root@<server>:/opt/holiday-planner/scripts/
# write .env as above
mkdir -p backups pictures && chown 1000:1000 backups pictures
docker compose pull --policy always web api && docker compose up -d --no-build
```

`https://planner.example.nl/api/health` then answers `ok` (503 `unavailable` while the database
cannot be reached); after logging in as the admin, `/status` shows the details.

**The deploy button.** On GitHub: Actions > Deploy > Run workflow, on `main`, with the full commit
hash of a version, or empty for the newest published one. The workflow (`scripts/tag-production.sh`)
builds nothing: it gives the images CI tested and published the tag `production`. It refuses
anything that is not a full commit hash of `main`, a version whose `web` or `api` image is not on
ghcr.io (any but the last 5 is deleted) or does not name its commit (built before the button
existed), and one older than the version tagged `production`. The run's summary shows the version before
and after, and warns when `docker-compose.yml`, `.env.example` or one of the server's scripts
changed between the two: the button does not update those, so copy them to the server by hand. GitHub holds no key to
the server and does not know whether the update worked: the server reports that itself.

On the server a systemd timer runs `scripts/deploy.sh` (installed as
`/usr/local/sbin/holiday-planner-deploy`) every 5 minutes. When the button was used since the last
look, it pulls both images, makes a backup, sets `IMAGE_TAG` in `.env` to the commit hash, starts the
new version and waits at most 2 minutes until `/api/health` answers `ok`. When the pull or the
backup fails, the running app and `.env` stay as they were. When the new version is not healthy it
stays as it is: nothing goes back by itself, since the new version may have changed the database.
A failed update is not tried again until you use the button again, for the same version too. A
version you set by hand stays until you use the button again.

The button refuses every version while `production` is on a commit that is not in `main`'s history. Then put
the tag on a published version of `main` by hand, on your own machine and logged in to ghcr.io with a token that may
write packages (never the server's), and use the button after it; the tag alone does not start an update:

```sh
docker buildx imagetools create --prefer-index=false -t ghcr.io/armand-janssen/holiday-planner-web:production ghcr.io/armand-janssen/holiday-planner-web:<commit hash>
docker buildx imagetools create --prefer-index=false -t ghcr.io/armand-janssen/holiday-planner-api:production ghcr.io/armand-janssen/holiday-planner-api:<commit hash>
```

To set it up, also on an existing server, from your checkout and then on the server:

```sh
scp scripts/setup-server.sh scripts/setup-server.alloy scripts/deploy.sh root@<server>:
ssh root@<server> bash setup-server.sh planner.example.nl 3710
# once, on the server: is the timer there, and does a look succeed?
systemctl list-timers holiday-planner-deploy.timer
systemctl start holiday-planner-deploy && journalctl -u holiday-planner-deploy -n 20
```

It uses the server's own login to ghcr.io (root's, see Images from GitHub) and does nothing until the button is used
for the first time. A server built with an earlier version of the script has an account `deploy` that nothing uses any
more: `userdel -r deploy` removes it (look first with `ls -A /home/deploy/.ssh` that nobody put a key there). A newer `deploy.sh` gets there the same way. For an e-mail when something is wrong, make a check on
[healthchecks.io](https://healthchecks.io) (period 5 minutes, grace time 45 minutes, as an update can take a while) and
put its ping address in `.env` as `DEPLOY_HEARTBEAT_URL` (`https` only): it gets a ping after each
good look, and a failure ping when a look or an update fails, for example because the
registry login expired. After a failed update the next good look, 5 minutes later, turns the check
green again: that says the timer works, not that the update did.
`journalctl -u holiday-planner-deploy` shows each update with the version before and after, and why one failed;
Grafana Cloud shows the same lines (see Monitoring). Keep the check's address out of git.

**An update by hand**, with a backup right before it (it deletes no old ones):

```sh
cd /opt/holiday-planner
docker compose exec backup sh /backup.sh now
# set IMAGE_TAG in .env to the new commit hash (the CI run's summary on GitHub shows the line)
docker compose pull --policy always web api && docker compose up -d --no-build
```

This also finishes an update by the button that failed or was cut off by a restart of the server.

**Going back by hand.** The version before is in `journalctl -u holiday-planner-deploy`, and so is
the backup made right before the update. A version this server ran before is still on it (`docker
images`), also when ghcr.io no longer has it. When the newer version did not change the database,
set `IMAGE_TAG` in `.env` to the older commit hash and run the last line below. When it did, or when you are not
sure, restore that backup too; **what was changed in the app since the update is then gone**:

```sh
cd /opt/holiday-planner
docker compose exec backup sh /backup.sh now   # the current state, in case you want it back
# set IMAGE_TAG in .env to the older commit hash
docker image inspect ghcr.io/armand-janssen/holiday-planner-{web,api}:<the older hash> >/dev/null || docker compose pull --policy always web api
docker compose down -v                         # deletes the current database; see Restore in Backups
docker compose run --rm backup sh /backup.sh restore holiday-planner-<time>.sql.gz
docker compose up -d --no-build
```

The timer leaves that version alone until you use the button again.

**Failed logins (fail2ban).** fail2ban reads Caddy's access log of this site. An address that gets
5 answers `401` (wrong name or password) or `429` (locked, see `LOGIN_MAX_ATTEMPTS`) to the login
within 10 minutes cannot reach ports 80 and 443 for an hour; this jail leaves SSH open to it. A
login is a `POST` that the web app forwarded to the API's `/auth/login`, whatever path the visitor
typed (`/api/auth/./login` is the login too): Caddy logs that from the response header
`X-Middleware-Rewrite`, which the app sets and in which Caddy replaces the API's internal address
by `app://`, for the visitor and the log alike. Do not remove that header in Caddy: it is then gone
from the log too, and nobody is blocked any more. The filter matches the header with and without
the replacement, so a server built with an older script can get the newer site block (run the
script again, see above) before or after an update of the app, in any order, and keeps blocking.
The address is the one of the connection, not a
header; an IPv6 visitor is blocked per address, so one with a /64 of them gets past fail2ban, but
not past the app's own locks: per username and address (an IPv6 address by its /64), and per
username from all addresses together (`LOGIN_MAX_USERNAME_ATTEMPTS`, see Behind a reverse proxy). fail2ban's package also
switches on its own `sshd` jail, which blocks SSH for an address with repeated failed SSH logins. `fail2ban-client status holiday-planner-login` lists the
blocked addresses; `fail2ban-client set holiday-planner-login unbanip <address>` lets one in again.
The filter's self-check runs in CI: `bash scripts/setup-server.test.sh`; `bash
scripts/setup-server.container-test.sh` runs the whole script twice and more in a throw-away
container (a few minutes, not in CI; a container cannot turn swap on, so there a stand-in `swapon`
shows what the script turns on). Caddy's access log leaves out invitation tokens, which alone
let anyone join a trip: they are written as `REDACTED`, and the request headers `Referer`,
`Next-Url` and `Next-Router-State-Tree` are not logged. Cookies and authorization headers Caddy
redacts by itself. That covers the access log only: Caddy's
own log (`journalctl -u caddy`) can still show a full address when the app does not answer.

**Monitoring (Grafana Cloud).** Grafana Alloy sends the logs of the app's containers, Caddy's
access logs and the server's processor, memory and disk figures to Grafana Cloud's free plan (NFR-31). The script
installs it only when the keys are on the server, in `/etc/grafana-cloud.env`, readable by root
only (the script makes it so): systemd reads that file as the unit's environment file, so the
`alloy` user never reads it, and the keys are in no image, no log and not in this repository.
The five values are the stack's Prometheus and Loki push addresses and user numbers and an access
policy token that may write metrics and logs (Grafana Cloud's own Alloy install page for a Linux
server shows them all). Then, on the server (cloud-init alone never installs Alloy: the keys and
the configuration are not there yet):

```sh
install -m 600 /dev/null /etc/grafana-cloud.env
cat > /etc/grafana-cloud.env <<'KEYS'
GCLOUD_HOSTED_METRICS_URL=https://<prometheus host>/api/prom/push
GCLOUD_HOSTED_METRICS_ID=<the metrics user number>
GCLOUD_HOSTED_LOGS_URL=https://<logs host>/loki/api/v1/push
GCLOUD_HOSTED_LOGS_ID=<the logs user number>
GCLOUD_RW_API_KEY=<the token>
KEYS
# from your checkout: scp scripts/setup-server.sh scripts/setup-server.alloy root@<server>:
bash setup-server.sh planner.example.nl 3710
cd /opt/holiday-planner && docker compose up -d --no-build --force-recreate
```

On a server built with an older version of the script, the first run of this version writes
Docker's settings anew and so restarts Docker, and with it every container (take a backup first).
The last line is needed once on such a server: Docker now writes each container's compose project
and service into its log lines, which a container only gets when it is created. Every run with the
keys restarts Alloy, so a changed key in `/etc/grafana-cloud.env` takes effect with a rerun. The
configuration is `scripts/setup-server.alloy` (installed as `/etc/alloy/config.alloy`); CI checks
it with `bash scripts/setup-server.alloy-test.sh`: `alloy validate`, then its log pipeline over
sample lines, in the Alloy image pinned there. The whole chain with the real Caddy, fail2ban and
Alloy and a local Loki, log rotation included, is step 12 of `bash
scripts/setup-server.container-test.sh` (by hand).

What is sent: every log line of the containers of the compose project `holiday-planner` (web,
api, db, backup, and any service added later), labelled `service`, `project` and `stream`; and,
every minute, the `cpu`, `loadavg`, `meminfo`, `filesystem`, `diskstats`, `stat`, `time`, `uname`
and `os` figures of the server (job `integrations/unix`, instance the server's host name), which
also fill Grafana's Linux node dashboard (uptime, host name, kernel, OS); and of journald only the
log of the deploy button's updates (`holiday-planner-deploy.service`), labelled `service="deploy"`; and Caddy's access logs (below). Nothing else: not the
rest of journald (Caddy's own log there can hold an invitation token when the app does not answer),
not another app's containers. What the app logs: no password, session cookie
or API key; the database stores sessions and invitations as hashes only. The API masks an
invitation's token in its own error line, but the web app logs it when it cannot reach the API
(`Failed to proxy http://api:3001/invites/<token>/accept`): Alloy replaces such a token with
`REDACTED` in every line before sending (`/invite/<token>` and `/invites/<token>`). The API logs
a failed request's address with its query, so search words and coordinates can be in what is
sent.

*Caddy's access logs* are sent whole: every request to every site with a
`/var/log/caddy/<domain>.access.log`, a second app's too, with the visitor's IP address, user agent,
path and query, status and duration. Labels are only `service="caddy"` and `filename` (one per
site); the time is that of the request. Not in it: cookies, authorization headers (Caddy redacts
them) and passwords (they are in the request's body, which Caddy does not log); an invitation's
token is `REDACTED` in every field. A second app that puts secrets of its own in an address must
redact them in its site block, or stay out by another file name. The first start sends what the
current log holds of the last week; older lines Grafana Cloud refuses.

Grafana Cloud's free plan keeps logs 14 days. That is also its minimum, so it cannot be set shorter
(its documentation, December 2026: "the minimum retention period is 14 days for free accounts").
After those days the lines are gone there; on the server Caddy's
files stay longer (a new one at 100 MB; the last 10 are kept, up to 90 days). The plan takes 50 GB of logs a month. A line is 1 to 2 kB, so that is over 25 million requests a month;
a thousand page views a day of 50 requests each are about 3 GB. Someone who floods the site can use it up;
Grafana Labs' forum says it then discards new logs, the containers' too, until the next month, at no cost.

Alloy reads Docker's log files and Caddy's (the `caddy` user's, mode 0600, which stay so) from disk,
with read access to all files (`CAP_DAC_READ_SEARCH`, its one extra right; its package also puts it in the groups `adm` and `systemd-journal`)
but not the Docker socket, whose `docker` group would make the `alloy` user root. Homes, `/opt`
(the app's `.env` and backups) and Docker's volumes (the database) are hidden from it
(`/etc/systemd/system/alloy.service.d/holiday-planner.conf`). Its web page listens on
`127.0.0.1:12345` only.

Run with Alloy 1.22 on a test server with Ubuntu 24.04 built by this script: Alloy read the four
containers' logs and the server's figures and sent them, with every push answered `204` and no
sample or entry failed or dropped by Alloy's own counters. Whether they show up in Grafana Cloud
is checked there (the queries below). Alloy is updated by hand, like Docker: it is not in the
automatic updates, and a rerun of the script does not upgrade it. It only sends, so it faces the internet less than Caddy, and a new
release may change the configuration language. To update: `apt-get update && apt-get install
--only-upgrade alloy`, then `systemctl status alloy` and `journalctl -u alloy` show it running
without errors.

To check that it arrives, in Grafana Cloud's Explore: the logs data source with
`{service="api"}` (one line per container start at least: `api listening on 3001`), and the
Prometheus data source with `node_filesystem_avail_bytes{job="integrations/unix", mountpoint="/"}`.
On the server, `curl -s 127.0.0.1:12345/metrics | grep -E
'loki_write_(sent|dropped)_entries_total|prometheus_remote_storage_samples_(total|failed_total)'`
shows what Alloy sent and what failed.

The updates by the deploy button: `{service="deploy"}` shows every line of them, and
`{service="deploy"} |~ "is live|FAILED"` only which version went live when and why an update (or a
look) failed.

The requests, from Caddy's access logs (add `|= "planner.example.nl"` for one site):

- server errors (5xx): `{service="caddy"} | json status="status" | status >= 500`
- failed logins (what fail2ban counts):
  `{service="caddy"} |~ "\"X-Middleware-Rewrite\":\\[\"[a-z]+://[^\"]*/auth/login" | json status="status", method="request.method" | method="POST" | status=~"401|429"`
- slower than 2 seconds: `{service="caddy"} | json seconds="duration" | seconds > 2`

**The check from outside and the alerts**, in Grafana Cloud (steps from Grafana's documentation
of December 2026; the exact labels on screen may differ):

1. *The check on `/api/health`.* Testing & synthetics > Synthetics > Create new check > API
   Endpoint, request type HTTP. Job name `holiday-planner`, target
   `https://planner.example.nl/api/health`, a few probe locations in Europe, frequency 60 seconds.
   Valid status codes: 200 only. It answers `200` with `ok` while the app reaches its database
   and anything else (503 `unavailable`, or no answer) means down (NFR-30); optionally add a regex
   validation on the body, `^ok$`. The status page `/status` is for admins after login, so an
   outside check cannot use it.
2. *The alert "app down".* In the same check form, step Alerting (tab Per-check alerts): tick
   Failed Checks, for example 3 failures in 5 minutes, and choose where the notification goes
   (a contact point, for example your e-mail address, under Alerts & IRM > Contact points).
   Save.
3. *The alert "disk above 80%".* Alerts & IRM > Alert rules > + New alert rule. Name `Disk above
   80%`; the Prometheus data source of the stack, query
   `100 * (1 - node_filesystem_avail_bytes{job="integrations/unix", mountpoint="/"} / node_filesystem_size_bytes{job="integrations/unix", mountpoint="/"})`,
   condition: is above 80. A folder, an evaluation group of 1 minute, pending period 5 minutes; for
   No data choose Alerting (Alloy stopped sending is worth an e-mail too). Your contact point.
   Save rule.

4. *The alert "update failed".* As 3, with the logs data source and the query
   `sum(count_over_time({service="deploy"} |= "FAILED" [10m]))`, condition: is above 0, pending period 0; for No data choose
   Normal (no failure gives no data). healthchecks.io (`DEPLOY_HEARTBEAT_URL`) reports the same by
   e-mail, and also a timer that stopped, which this alert does not see.
5. *The alert "server errors".* As 4, with the query
   `sum(count_over_time({service="caddy"} | json status="status" | status >= 500 [5m]))`, condition:
   is above 0 (raise it when single errors are too much mail); for No data choose Normal.

Not verified in Grafana Cloud's screens: these steps are from its documentation only.

**A second app on the server** (recipes) gets a file of its own, which leaves this one alone. Its
log file is made for the user `caddy` first: `caddy validate` as root would otherwise create it as
root's, and the reload would fail on it:

```sh
install -o caddy -g caddy -m 0600 /dev/null /var/log/caddy/recipes.example.nl.access.log
cat > /etc/caddy/sites/recipes.example.nl.caddy <<'CADDY'
recipes.example.nl {
	reverse_proxy 127.0.0.1:3711
	log {
		output file /var/log/caddy/recipes.example.nl.access.log
		format json
	}
}
CADDY
caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
```

**Fetching the backups every night** from another machine (pull: the server holds no key to that
machine). On that machine make a key for it only, `ssh-keygen -t ed25519 -f ~/.ssh/holiday-planner-backups`,
and put its public key in root's `~/.ssh/authorized_keys` on the server, tied to a read-only copy
of the backup folder:

```sh
command="rrsync -ro -munge /opt/holiday-planner/backups/",restrict ssh-ed25519 AAAA... backups@home
```

That key can read that folder and do nothing else: no shell, no writing, and no following a link
out of it (`-munge`). The script installs `rsync`, which brings `rrsync` (`/usr/bin/rrsync`). Then, on the other
machine, run the `rsync` below once by hand to accept the server's host key, then make it a nightly
cron line (it keeps what the server has deleted; tidy that folder yourself):

```sh
30 4 * * * rsync -a -e "ssh -i ~/.ssh/holiday-planner-backups" root@planner.example.nl: ~/holiday-planner-backups/
```

The backups are a pair with one name and hold password hashes; keep the copy as private as the
server (see Backups).

**Restore on a new server.** Build the server, point the A record at it, and write `.env` as above
(new passwords are fine: the dump brings its own users and admin). Put a backup pair in the backup
folder, then do the Restore steps of Backups without the first and the third (there is nothing to
keep and no database yet), and start with `--no-build`. First the folders:

```sh
cd /opt/holiday-planner
mkdir -p backups pictures
```

Copy the pair into `backups/` (for example with `scp` from the machine that fetched it), then:

```sh
cd /opt/holiday-planner
chown -R 1000:1000 backups pictures && chmod 600 backups/*
docker compose pull --policy always web api
docker compose run --rm --no-deps backup sh -c 'gunzip -t /backups/holiday-planner-2026-11-27T030000Z.sql.gz && tar -tzf /backups/holiday-planner-2026-11-27T030000Z.pictures.tar.gz >/dev/null'
docker compose run --rm backup sh /backup.sh restore holiday-planner-2026-11-27T030000Z.sql.gz
docker compose up -d --no-build
```
