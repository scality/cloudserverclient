# cloudserverclient

This repository contains the Smithy-based TypeScript/JavaScript client for
Cloudserver's custom internal APIs. The client is generated from the .smithy
model files that we defined in the /models folder.

If you need to work on it, install Smithy first :
https://smithy.io/2.0/guides/smithy-cli/cli_installation.html

## Architecture

Each .smithy file in /models defines one api, and we have the Cloudserver
service defined in service/cloudserver.smithy using these apis.
The client generation is performed this way :

```bash
# Generate TypeScript from .smithy model files, and compile TypeScript to JavaScript
yarn build
```

The generated clients are shipped inside this package and load their
dependencies from the root `package.json`, so any runtime dependency of a
generated client must be declared there as well (`yarn build` fails otherwise).
`yarn check:package` packs the build and verifies it installs and loads in a
clean consumer.

### Notification destinations

`NotificationDestinationsClient` (also
`CloudserverClient.notificationDestinations`) calls the bucket notification
destination API at the service root: create, update, get, delete and list, with
the destination name in the `name` query parameter and the destination as an XML
body. Update replaces the whole destination, so it takes the same input as
Create. Get and List return the type of the authentication but never its
secrets. List pages with `MaxItems` and `Marker`, and returns `NextMarker` while
`IsTruncated` is true.

Get fails with `DestinationApiUnavailable` when its answer has no `Name`, and
List fails with it when its answer has no `IsTruncated`. Every Get answer has
`Name`, and every List answer has `IsTruncated`, also on the last page. A server
without this API answers a GET at the service root with its bucket list, and
this error stops the client from reading that list as an empty destination or an
empty list.

`isValidDestinationName` checks a name against the server rules (1 to 128
characters matching `destinationNamePattern`), for callers that want to fail
before a request; the client itself sends any name as given. See
`examples/notificationDestinations.ts`.

`GetNotificationDestinationRecordCommand` is an operation of
`BackbeatRoutesClient`, not of this client. It reads the stored record of a
destination, secrets included, from the internal port of CloudServer, which
answers only the service user of its configuration. The client logs no part of
the record.

### Local testing

1. Install dependencies & build the smithy client: `yarn build`
2. Start CloudServer:
   `S3VAULT=mem S3METADATA=mem S3DATA=mem REMOTE_MANAGEMENT_DISABLE=true yarn start`
   Some tests require different cloudserver setup :
   For example : tests/testIndexesApis.test.ts : `S3METADATA=mongodb`
   You may change the credentials and endpoint in `tests.testSetup.ts` to
   target your Artesca lab.
   Others (Raft apis) need Metadata to run :
   In cloudserver, you can start metadata-standalone from
   .github/docker/docker-compose.sse.yaml :
   `docker compose -f docker-compose.sse.yaml up metadata-standalone`. In that
   case, Cloudserver should be run with `S3METADATA=scality`
3. Run :
    - All tests: `yarn test`
    - From a specific file `yarn test testLifecycleApis`
    - A specific test
      `yarn test testLifecycleApis -t "should test ListLifecycleCurrents"`

### Formatting

Prettier formatting of the whole repository is checked in CI. Run it before
pushing:

```bash
yarn run prettier --write .
```
