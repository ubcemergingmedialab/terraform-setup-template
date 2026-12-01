# `ubc-eml-planetary`

Hosts a **Unity WebGL build** as a static site: private S3 bucket fronted by
CloudFront with Origin Access Control (OAC), HTTPS via the default CloudFront
certificate.

- **Client:** `ubc-eml`
- **Project:** `planetary`
- **Environment:** `prod`
- **Region:** `ca-central-1`
- **HCP workspace:** `ubc-eml-planetary`
- **HCP working directory:** `projects/ubc-eml/planetary`
- **Name prefix:** `ubc-eml-planetary-prod`

## What this stack provisions

| Resource | Purpose |
|----------|---------|
| S3 bucket (`ubc-eml-planetary-prod-site-<hex>`) | Private origin holding the Unity WebGL build |
| CloudFront distribution + OAC | Public HTTPS CDN in front of the bucket |
| Lambda + Function URL (`polly-tts-backend`) | Text-to-speech endpoint backed by Amazon Polly |
| IAM role, CloudWatch log group | Lambda execution role (Polly only) and logs |
| AWS Budget (`ubc-eml-planetary-prod-polly`) | Emails when Polly spend reaches 80% of the monthly limit (actual) or is forecast to exceed 100% |

The site itself needs no backend. The only dynamic piece is the Polly TTS endpoint.

## Polly TTS endpoint

Unity POSTs `{ "text": "Hello.", "voiceId": "Ruth", "engine": "neural", "outputFormat": "mp3" }`
(only `text` is required) to `tts_function_url` and gets back
`{ "audioBase64": "...", "contentType": "audio/mpeg" }`. Every request must carry
the shared secret in the `x-chat-secret` header. The contract matches
`projects/ubc-eml/planetary-voice-chat`.

- Set **`tts_shared_secret`** as a **Sensitive** variable in the HCP workspace. Do not commit it.
- Defaults (`polly_default_*`) are in `terraform.auto.tfvars`.
- The secret ships with the build. A budget alarm emails `budget_alert_emails` at 80% of `polly_budget_monthly_usd` (default 10 USD). It alerts but does not stop spend, and AWS cost data lags by hours.
- Set **`budget_alert_emails`** in the HCP workspace as an HCL list, e.g. `["you@example.com"]`.
- Lambda source is in `lambda/tts-backend/` and uses the runtime-provided AWS SDK.

### Why `spa_routing = false`

Unity WebGL is a single page with no client-side router. Routing 403/404 to
`index.html` (the module's SPA default) would mask broken `Build/` asset paths
and return HTML where a `.wasm`/`.data` file is expected. We want real 404s, so
`spa_routing` is set to `false` in `main.tf`.

## Cost

- CloudFront uses `PriceClass_100` (module default) — the cheapest edge set
  (US/CA/EU). Egress for a lab viewer sits inside the free tier.
- S3 holds a few MB–hundreds of MB of static files: pennies/month.
- Default `*.cloudfront.net` certificate, so no ACM / custom-domain cost.

## HCP setup (VCS-driven, no local CLI)

1. Merge this directory on a branch via PR (CI runs fmt/validate/tflint).
2. Create HCP workspace **`ubc-eml-planetary`** in org `EML`, VCS-connected,
   working directory `projects/ubc-eml/planetary`.
3. Wire dynamic credentials to the shared `HCPTerraform` OIDC role
   (`TFC_AWS_PROVIDER_AUTH=true`, `TFC_AWS_RUN_ROLE_ARN=...:role/HCPTerraform`).
4. Scoped IAM policy
   [`docs/iam/hcp-terraform-ubc-eml-planetary-policy.json`](../../../docs/iam/hcp-terraform-ubc-eml-planetary-policy.json)
   lives on the `HCPTerraform` role as the **customer managed policy**
   `HCPTerraform-ubc-eml-planetary`. The role's inline policy space is full, so
   do not add it inline. The policy already exists (v1: S3 and CloudFront).
   Publish the Lambda, Logs and IAM additions as a new default version. This
   keeps v1 for rollback and needs no new attachment:
   ```bash
   aws iam create-policy-version \
     --policy-arn arn:aws:iam::<ACCOUNT_ID>:policy/HCPTerraform-ubc-eml-planetary \
     --policy-document file://docs/iam/hcp-terraform-ubc-eml-planetary-policy.json \
     --set-as-default
   ```
   Rollback: `aws iam set-default-policy-version --policy-arn <arn> --version-id v1`.
   A managed policy keeps at most 5 versions. Delete an old non-default one first if needed.
5. Add the OIDC trust row for this workspace (see below).
6. Merge to `main` → HCP plan/apply.

### OIDC trust row to add on `HCPTerraform`

Add this value to the `app.terraform.io:sub` condition in the role's trust
policy (match the HCP project name and `run_phase` style used by the existing
`ubc-eml-virtual-soils` row):

```
organization:EML:project:<HCP_PROJECT>:workspace:ubc-eml-planetary:run_phase:*
```

## Deploying the build (not Terraform)

After the first apply, read the outputs and sync the build:

```bash
# Uncompressed Unity build (simplest — recommended for S3):
aws s3 sync <build_dir>/ s3://$(terraform output -raw site_bucket_name)/ --delete
aws cloudfront create-invalidation \
  --distribution-id $(terraform output -raw cloudfront_distribution_id) \
  --paths "/*"
```

If the Unity build has **gzip/brotli compression enabled**, the compressed
`Build/*.gz` (or `*.br`) objects must be uploaded with the matching
`Content-Encoding` metadata or the browser cannot decode them. Easiest path:
disable compression in Unity Player Settings. Otherwise upload the compressed
files in a second pass with `--content-encoding` and the correct
`--content-type` per extension (`application/wasm`, `application/javascript`,
`application/octet-stream` for `.data`).

Use a narrow GitHub Actions deploy role for the sync/invalidation — not
`HCPTerraform`. See `docs/iam/github-deploy-virtual-soils-policy.json` for the
pattern.
