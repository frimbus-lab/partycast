# Coolify template

[`partycast.yaml`](partycast.yaml) runs a PartyCast server as a Coolify
service: the release image, a domain from Coolify's proxy, the data and the
backups on their own volumes, and a generated backup passphrase. The general
hosting guide is [`docs/hosting.md`](../../docs/hosting.md); what is specific
to containers, such as volumes and updating by image tag, is in
[`deploy/docker/README.md`](../docker/README.md).

`partycast-server setup` configures a whole host (an account, a firewall,
systemd, a certificate), and in Coolify all of that is Coolify's. So the
template is the container equivalent of an unattended `setup`: the same
choices, made with environment variables.

## Use it

1. In Coolify, **+ New → Docker Compose Empty**, and paste `partycast.yaml`.
   (Once the template is accepted into Coolify's service list, pick
   **PartyCast** there instead.)
2. In the service's settings, give the `partycast` application its domain,
   such as `https://chat.example.com`, and set `PARTYCAST_SERVER_NAME`.
   `PARTYCAST_ORIGIN` follows the domain. Change the image tag to the newest
   release.
3. Turn off Coolify's own health check; the image has no curl or wget, and its
   `HEALTHCHECK` is used instead (`deploy/docker/README.md#health`).
4. Deploy. Then open the terminal of the `partycast` container, or run on the
   host:

   ```sh
   docker exec <container> partycast-server invite create --role owner
   ```

   and open the link in the PartyCast app.
5. Copy `SERVICE_PASSWORD_64_PARTYCASTBACKUP` from the service's environment
   variables into a password manager. Backups in the `partycast-backups`
   volume are encrypted with it.

`docker exec <container> partycast-server doctor --offline` checks the
configuration, the data and the backups from inside.

## Voice

The image has no `livekit-server`, and LiveKit's media ports (UDP, and a
range of 10,001 relay ports) are not something Coolify's proxy can carry. To
offer voice, run LiveKit on the same host outside the proxy and set the
`PARTYCAST_LIVEKIT__*` variables of external mode, as
[`deploy/docker/README.md#media`](../docker/README.md#media) explains; or host
with `install.sh` instead, which runs LiveKit for you.

## What has been tested

The template follows Coolify v4's service-template conventions
(`SERVICE_URL_*`, `SERVICE_PASSWORD_64_*`). It has not yet been deployed on a
Coolify instance by the project; please report what does not work.
