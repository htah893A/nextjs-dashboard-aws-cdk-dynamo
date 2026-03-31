# Cyclic Dependency Post-Mortem

## Summary

Commit `ab8fa11` ("All set") introduced three changes to the CDK infrastructure that collectively created **cyclic cross-stack references** between `NetworkStack`, `DatabaseStack`, and `ApiStack`. The stacks had deployed successfully the day before because none of these cross-stack patterns existed yet. The commit added them all at once.

CDK synthesis (`cdk synth`) failed with `«DependencyCycle»` errors, blocking all deployments.

---

## What Changed in Commit `ab8fa11`

The commit added RDS Proxy support, Lambda direct-invocation exports, and Amplify Hosting preparation. Three specific changes in the infra code created the cycles:

### Change 1 — RDS Proxy added to `DatabaseStack` with `NetworkStack`'s security group

```typescript
// DatabaseStack.ts (new code)
this.proxy = new rds.DatabaseProxy(this, 'RdsProxy', {
  proxyTarget: rds.ProxyTarget.fromCluster(this.cluster),
  secrets: [this.secret],
  vpc: props.vpc,
  securityGroups: [props.securityGroup],  // ← NetworkStack's database SG
  ...
});
```

The proxy was created in `DatabaseStack` but given `props.securityGroup` — the database security group owned by `NetworkStack`. This created a **cross-stack reference from `DatabaseStack` back to `NetworkStack`** for the SG's group ID.

### Change 2 — `proxy.connections.allowFrom()` in `DatabaseStack`

```typescript
// DatabaseStack.ts (new code)
this.proxy.connections.allowFrom(
  props.lambdaSecurityGroup,  // ← NetworkStack's lambda SG
  ec2.Port.tcp(5432),
  'Allow Lambda to connect via RDS Proxy',
);
```

CDK's `connections.allowFrom()` resolves the **default port** of the proxy's target (the Aurora cluster). Since the cluster lives in `DatabaseStack` but the lambda SG lives in `NetworkStack`, CDK tried to create an ingress rule in `NetworkStack` that references the cluster's port from `DatabaseStack`. This created a **reverse dependency: `NetworkStack` → `DatabaseStack`**.

Combined with the existing `DatabaseStack` → `NetworkStack` dependency (for VPC and subnets), this formed **Cycle 1: `DatabaseStack` ↔ `NetworkStack`**.

### Change 3 — `cluster` object passed from `DatabaseStack` to `ApiStack`

```typescript
// app.ts (new code)
const apiStack = new ApiStack(app, 'DashboardApiStack', {
  cluster: databaseStack.cluster,       // ← DatabaseStack's cluster
  proxyEndpoint: databaseStack.proxy.endpoint,  // ← DatabaseStack's proxy
  ...
});
```

```typescript
// lambdaNodeJsWrapper.ts (existing code, now triggered cross-stack)
cluster.connections.allowFrom(fn, ec2.Port.tcp(5432));
```

The `cluster` object was passed from `DatabaseStack` into `ApiStack`, where `lambdaNodeJsWrapper.ts` called `cluster.connections.allowFrom(fn, ...)` for every Lambda function. This made CDK add ingress rules to the cluster's security group (in `NetworkStack`) referencing each Lambda function (in `ApiStack`). Since `ApiStack` already depended on `DatabaseStack` (for the cluster), and `DatabaseStack` depended on `NetworkStack` (for VPC), this created **Cycle 2: `ApiStack` → `DatabaseStack` → `NetworkStack` → `ApiStack`**.

---

## Why It Worked Before

Before commit `ab8fa11`, the architecture was simple and acyclic:

```
NetworkStack ──► DatabaseStack ──► ApiStack
     │                                 ▲
     └─────────────────────────────────┘
```

- `NetworkStack` owned the VPC and all security groups (api, database, lambda)
- `DatabaseStack` consumed the VPC and database SG — **one-way dependency**
- `ApiStack` consumed the VPC, lambda SG, cluster, and user pool — **one-way dependency**
- `lambdaNodeJsWrapper.ts` called `cluster.connections.allowFrom(fn, ...)`, but since the database SG and the cluster were both consumed from upstream stacks, CDK resolved the ingress rules within `ApiStack`'s template without creating reverse references

There was **no RDS Proxy**, so no proxy SG or `connections.allowFrom()` calls that would create back-references. The `cluster` object was passed cross-stack, but the only cross-stack reference it created was the cluster endpoint (a string), which is a one-way dependency.

---

## The Underlying CDK Mechanism

CDK's `connections` API is the root cause. When you call:

```typescript
resourceA.connections.allowFrom(resourceB, port);
```

CDK creates a security group ingress rule. If `resourceA` and `resourceB` are in different stacks, CDK automatically:

1. Creates a **CloudFormation Export** in the source stack (for the SG group ID)
2. Creates an **`Fn::ImportValue`** in the target stack
3. Adds an **implicit dependency** from the target stack to the source stack

This is invisible in your TypeScript code — you just see a one-liner. But CDK generates cross-stack references behind the scenes. If both stacks already depend on each other through other paths, the new implicit dependency closes the loop into a cycle.

The `connections.allowFrom()` call is particularly dangerous because it also resolves the **default port** of the target resource. For an RDS cluster, the default port is `Fn::GetAtt [ClusterResource, Endpoint.Port]` — a reference to the cluster's CloudFormation resource. If the cluster is in a different stack than the security group, this creates yet another cross-stack reference.

---

## How It Was Fixed

The fix eliminates all cross-stack `connections` references by co-locating related resources and passing only primitive values (strings) between stacks.

### Fix 1 — Database SG moved into `DatabaseStack`

**Before:** `NetworkStack` owned the database SG, passed it to `DatabaseStack`.
**After:** `DatabaseStack` creates its own database SG internally.

```typescript
// DatabaseStack.ts — SG created locally, no cross-stack ownership
const dbSecurityGroup = new ec2.SecurityGroup(this, 'DatabaseSecurityGroup', {
  vpc: props.vpc,
  description: 'Security group for Aurora database',
  allowAllOutbound: false,
});

// Ingress from Lambda SG uses addIngressRule (not connections.allowFrom)
dbSecurityGroup.addIngressRule(
  props.lambdaSecurityGroup,
  ec2.Port.tcp(5432),
  'Allow Lambda to access Aurora database',
);

// Ingress from RDS Proxy uses VPC CIDR (avoids referencing proxy SG in another stack)
dbSecurityGroup.addIngressRule(
  ec2.Peer.ipv4(props.vpc.vpcCidrBlock),
  ec2.Port.tcp(5432),
  'Allow RDS Proxy to Aurora via VPC CIDR',
);
```

This eliminates the `NetworkStack` ↔ `DatabaseStack` cycle because the SG and the cluster are now in the same stack. No cross-stack SG references are created.

### Fix 2 — RDS Proxy moved into `DatabaseStack`

**Before:** The commit placed the proxy in `DatabaseStack` but with `NetworkStack`'s SG, and `ApiStack` consumed `databaseStack.proxy.endpoint` (a CDK token that creates a cross-stack `Fn::GetAtt`).
**After:** The proxy, its SG, and the cluster all live in `DatabaseStack`. Only the endpoint string is exported.

```typescript
// DatabaseStack.ts — proxy co-located with cluster
const proxySg = new ec2.SecurityGroup(this, 'ProxySecurityGroup', { ... });
const proxy = new rds.DatabaseProxy(this, 'RdsProxy', {
  proxyTarget: rds.ProxyTarget.fromCluster(this.cluster),  // same stack
  securityGroups: [proxySg],                                 // same stack
  ...
});
this.proxyEndpoint = proxy.endpoint;  // exported as a string
```

### Fix 3 — `cluster` object no longer passed to `ApiStack`

**Before:** `ApiStack` received `databaseStack.cluster` and called `cluster.connections.allowFrom()` on every Lambda.
**After:** `ApiStack` receives only `dbSecret: secretsmanager.ISecret` and `proxyEndpoint: string`. No CDK construct references cross the stack boundary.

```typescript
// app.ts
const apiStack = new ApiStack(app, 'DashboardApiStack', {
  dbSecret: databaseStack.secret,           // ISecret — resolved to ARN string
  proxyEndpoint: databaseStack.proxyEndpoint, // plain string
  ...
});
```

```typescript
// lambdaNodeJsWrapper.ts — uses dbSecretArn string, no cluster.connections
const environment = {
  DB_SECRET_ARN: dbSecretArn,
  DB_HOST: proxyEndpoint,
};
// cluster.connections.allowFrom(fn, ...) — REMOVED
// DB SG already allows Lambda SG via addIngressRule in DatabaseStack
```

### Fix 4 — `connections.allowFrom` → `addIngressRule` in `NetworkStack`

**Before:** `this.securityGroups.database.connections.allowFrom(this.securityGroups.lambda, ...)` — CDK's `connections` API resolves the default port of any associated resource (the Aurora cluster), creating a cross-stack reference.
**After:** `this.securityGroups.database.addIngressRule(this.securityGroups.lambda, ec2.Port.tcp(5432), ...)` — explicit port, no implicit resource resolution.

---

## Deployment Sequence

Because the fix changes cross-stack CloudFormation exports, it couldn't be deployed in a single `cdk deploy --all`. CloudFormation prevents removing an export that another stack still imports. The deployment required three phases:

1. **Deploy `NetworkStack`** — Add new exports (`VPC CIDR`, `Lambda SG ID`) while retaining the old `DatabaseSecurityGroup` export via a temporary `CfnOutput` with the same export name
2. **Deploy `DatabaseStack`** (with `--exclusively`) — Creates its own SG and proxy, stops importing the old SG export from `NetworkStack`
3. **Deploy all stacks** — `NetworkStack` can now safely remove the legacy export; `ApiStack` picks up the new `proxyEndpoint` and `dbSecret` props

---

## Final Stack Dependency Graph

```
SharedResourcesStack ──┐
                        ├──► DatabaseStack ──► ApiStack ──► (AmplifyStack)
NetworkStack ───────────┤                         ▲
                        └─────────────────────────┘
CognitoStack ─────────────────────────────────────┘
```

All arrows are one-directional. No stack depends on a stack that depends on it.

---

## Files Changed

| File | What Changed |
|---|---|
| `stacks/DatabaseStack.ts` | Owns its own DB SG + proxy SG + RDS Proxy. Exports `proxyEndpoint` as string. No longer accepts `securityGroup` from `NetworkStack`. |
| `stacks/ApiStack.ts` | Accepts `dbSecret` (ISecret) + `proxyEndpoint` (string) instead of `cluster` (DatabaseCluster). Removed RDS Proxy and proxy SG. |
| `stacks/NetworkStack.ts` | Keeps database SG (for backward compat) but `connections.allowFrom` → `addIngressRule`. |
| `app.ts` | Passes `lambdaSecurityGroup`, `dbSecret`, `proxyEndpoint` instead of `cluster` and `securityGroup`. |
| `helpers/IAppTypes.ts` | `IServiceProps.cluster` → `IServiceProps.dbSecretArn` (string). |
| `helpers/lambdaNodeJsWrapper.ts` | Uses `dbSecretArn` string. Removed `cluster.connections.allowFrom()`. |
| `constructs/SeedService.ts` | `cluster` → `dbSecretArn` (string). |

---

## Key Takeaway

**Never pass CDK construct objects (like `DatabaseCluster`, `SecurityGroup`) across stack boundaries if both stacks already have a dependency relationship.** CDK's `connections` API and property accessors silently create `Fn::ImportValue` / `Fn::GetAtt` cross-stack references that can close dependency loops. Instead, pass resolved primitive values (ARN strings, endpoint strings, SG group IDs) and use `addIngressRule` with explicit ports rather than `connections.allowFrom`.
