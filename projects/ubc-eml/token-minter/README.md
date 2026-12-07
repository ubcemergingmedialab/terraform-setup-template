# token-minter (ubc-eml)

Token-minting Lambda, modelled on `projects/ubc-eml/moot-court/lambda/token-service`.

## Delegated deploy user

`iam-lambda-user-policy.json` is the custom policy for the IAM user who builds and deploys the Lambda.
Attach it together with the AWS managed `ReadOnlyAccess` policy (console browsing).

Before attaching:

1. Replace `<ACCOUNT_ID>` with the AWS account ID.
2. Create the permissions boundary policy `token-minter-boundary`. It should allow only the Lambda's
   runtime needs: logs on its log group, `secretsmanager:GetSecretValue` and DynamoDB
   `GetItem`/`PutItem`/`DeleteItem` on `token-minter-*` resources.
3. The user must set `token-minter-boundary` as the permissions boundary on every role it creates.

All resources the user creates must be named with the `token-minter-` prefix. Scope is `ca-central-1`.
API Gateway HTTP API ARNs use generated IDs, so that statement cannot be limited by name.
