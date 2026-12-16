# Design authorization (Contract A v1)

This is a server-side authorization library for the cloud API. The service
skeleton does not expose a login endpoint or install an identity provider.

Create an AMR authority once from trusted server configuration. For each
request, authenticate the actor first and bind the selected external workspace
to that actor. The actor's `allows` callback must check the original
credential's scopes and resource restrictions, including the destination of a
fork or move. A credential that cannot express these constraints must deny
the operation. Never use a request body, a client role or a local projection
ID as proof of membership.

The storage adapter expects the project and comment tables from the delivery
service. Pass the transaction's query interface for a check under a write
lock. Supply a trusted `memberRole` lookup for membership mutations. They are
denied if the target cannot be resolved. AMR performs the actual mutation.

The storage and delivery adapter can consume the authorizer as follows.

```ts
const check = createDesignAuthorize(principal, authority, createProjectAccess(db));
const authorize = adaptContractAAuthorizer(withAccessErrors(check, error =>
  new CloudError(error.code, error.message, { status: error.status, applied: false }),
));
```

The adapter and HTTP error class belong to the delivery service. The caller
selects the action from its route. Check every attached resource independently.
After a queue or retry, restore the authenticated actor from the original
session, pin its workspace and pass the original `expectedMemberId`. Do not
serialize a grant as a credential or substitute the current tab's account.

A successful billing preflight verifies the availability of the selected
workspace's billing summary. Zero balance alone does not determine whether
a model is covered. Forward the returned billing scope and stable request ID
to the metered operation. The upstream service decides funding and settlement.
