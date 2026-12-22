$version: "2.0"

namespace cloudserver.backbeatRoutes

/// Returns the stored record of a bucket notification destination, with
/// its secrets. The server answers it on its internal port only, and only
/// to the service user of its configuration.
@http(method: "GET", uri: "/_/bnaas/destination")
@readonly
operation GetNotificationDestinationRecord {
    input: GetNotificationDestinationRecordInput,
    output: GetNotificationDestinationRecordOutput
}

structure GetNotificationDestinationRecordInput {
    /// 12-digit ID of the account that owns the destination
    @required
    @httpQuery("accountId")
    AccountId: String,

    /// Name of the destination, as given at its creation. The client
    /// encodes it.
    @required
    @httpQuery("name")
    Name: String,

    @httpHeader("X-Scal-Request-Uids")
    RequestUids: String
}

structure GetNotificationDestinationRecordOutput {
    record: NotificationDestinationRecord
}

/// The record as the server stores it, with every field. It holds the
/// password and the TLS key of the destination, so the client never logs
/// any part of it.
@sensitive
document NotificationDestinationRecord
